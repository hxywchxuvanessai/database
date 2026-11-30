"""Build the map snapshot from PostgreSQL and licensed address coordinate files."""
import argparse
import csv
import json
import math
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

import psycopg2
from dotenv import dotenv_values
from pyproj import Transformer


BACKEND = Path(__file__).resolve().parent
sys.path.insert(0, str(BACKEND.parent / "ai-service"))
from risk_index import risk_index

TAIPEI_DISTRICTS = dict(zip(
    (f"63000{i:02d}0" for i in range(1, 13)),
    "松山 信義 大安 中山 中正 大同 萬華 文山 南港 內湖 士林 北投".split(),
))
TAICHUNG_DISTRICTS = dict(zip(
    (f"660{i:02d}00" for i in range(1, 30)),
    "中區 東區 南區 西區 北區 西屯區 南屯區 北屯區 豐原區 東勢區 大甲區 清水區 沙鹿區 梧棲區 后里區 神岡區 潭子區 大雅區 新社區 石岡區 外埔區 大安區 烏日區 大肚區 龍井區 霧峰區 太平區 大里區 和平區".split(),
))
PINGTUNG_DISTRICTS = dict(zip(
    (f"10013{i:02d}" for i in range(1, 34)),
    "屏東市 潮州鎮 東港鎮 恆春鎮 萬丹鄉 長治鄉 麟洛鄉 九如鄉 里港鄉 鹽埔鄉 高樹鄉 萬巒鄉 內埔鄉 竹田鄉 新埤鄉 枋寮鄉 新園鄉 崁頂鄉 林邊鄉 南州鄉 佳冬鄉 琉球鄉 車城鄉 滿州鄉 枋山鄉 三地門鄉 霧臺鄉 瑪家鄉 泰武鄉 來義鄉 春日鄉 獅子鄉 牡丹鄉".split(),
))
QUERY = """
WITH names AS (
    SELECT employer_key AS name,
           json_agg(json_build_array(category, decision_on, decision_number, violated_law, violation_content)) AS cases
    FROM public.penalties_raw
    WHERE employer_name IS NOT NULL
    GROUP BY 1
)
SELECT n.name, n.cases, CASE WHEN b.matches = 1 THEN b.address END
FROM names n
LEFT JOIN LATERAL (
    SELECT count(*) AS matches, max(nullif(btrim(business_address), '')) AS address
    FROM public.business_registrations
    WHERE business_name = n.name
) b ON TRUE
WHERE n.name <> ''
ORDER BY n.name
"""


def address_key(value):
    value = re.sub(r"\s+", "", unicodedata.normalize("NFKC", value).replace("臺", "台"))
    value = re.sub(r"^(.+?[縣市].+?[區鄉鎮市])[\u3400-\u9fff]{1,6}?[里村](?:\d+鄰)?(?=[\u3400-\u9fff]+(?:大道|路|街|巷|弄))", r"\1", value)
    return re.sub(r"(?<=號)(?:地下|\d|[一二三四五六七八九十]).*樓.*$", "", value)


def taipei_rows(path):
    transform = Transformer.from_crs(3826, 4326, always_xy=True)
    with path.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            district = TAIPEI_DISTRICTS.get(row["鄉鎮市區代碼"])
            if not district:
                continue
            address = f"台北市{district}區" + "".join(
                row[column] or "" for column in ("街路段", "地區", "巷", "弄", "號")
            )
            yield address, row["橫座標"], row["縱座標"], transform


def wgs84_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            yield row["address"], row["longitude"], row["latitude"], None


def county_rows(path, city, districts, encoding, taichung=False):
    transform = None if taichung else Transformer.from_crs(3826, 4326, always_xy=True)
    with path.open(encoding=encoding, newline="") as source:
        rows = csv.reader(source)
        next(rows)
        for row in rows:
            if len(row) < (13 if taichung else 11) or row[1].strip() not in districts:
                continue
            address = city + districts[row[1].strip()] + "".join(row[4:9])
            x, y = row[11:13] if taichung else row[9:11]
            yield address, x, y, transform


def match_points(rows, wanted, points):
    for address, x, y, transform in rows:
        if not address:
            continue
        key = address_key(address)
        if key not in wanted:
            continue
        try:
            lon, lat = float(x), float(y)
        except (TypeError, ValueError):
            continue
        if transform:
            lon, lat = transform.transform(lon, lat)
        if math.isfinite(lat) and math.isfinite(lon) and 20 <= lat <= 27 and 116 <= lon <= 124:
            if key not in points:
                points[key] = (lat, lon)
            elif points[key] and math.dist(points[key], (lat, lon)) > 0.00015:
                points[key] = None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--taipei", type=Path, help="Official Taipei address-point CSV")
    parser.add_argument("--taichung", type=Path, help="Official Taichung address-point CSV")
    parser.add_argument("--pingtung", type=Path, help="Official Pingtung address-point CSV")
    parser.add_argument("--wgs84", type=Path, action="append", default=[],
                        help="Additional UTF-8 CSV with address,longitude,latitude columns")
    args = parser.parse_args()
    if not (args.taipei or args.taichung or args.pingtung or args.wgs84):
        parser.error("provide at least one address-point CSV")
    env = dotenv_values(BACKEND.parent / "ai-service" / ".env")
    with psycopg2.connect(
        host=env.get("DB_HOST"), port=env.get("DB_PORT"), dbname=env.get("DB_NAME"),
        user=env.get("DB_USER"), password=env.get("DB_PASSWORD"), connect_timeout=5,
    ) as connection, connection.cursor() as cursor:
        cursor.execute(QUERY)
        records = cursor.fetchall()
    connection.close()

    today = date.today()
    candidates = [(name, address, address_key(address), risk_index(cases, today))
                  for name, cases, address in records if address]
    wanted = {key for _, _, key, _ in candidates}
    points = {}
    sources = []
    if args.taipei:
        match_points(taipei_rows(args.taipei), wanted, points)
        sources.append("臺北市政府民政局｜臺北市門牌位置數值資料")
    if args.taichung:
        match_points(county_rows(args.taichung, "台中市", TAICHUNG_DISTRICTS, "utf-8-sig", True), wanted, points)
        sources.append("臺中市政府數位發展局｜臺中市GIS門牌資料")
    if args.pingtung:
        match_points(county_rows(args.pingtung, "屏東縣", PINGTUNG_DISTRICTS, "cp950"), wanted, points)
        sources.append("屏東縣政府｜屏東縣全縣門牌檔")
    for path in args.wgs84:
        match_points(wgs84_rows(path), wanted, points)
        sources.append(path.stem)

    grouped = defaultdict(list)
    county_totals = Counter()
    county_mapped = Counter()
    for name, address, key, (count, score) in candidates:
        county = re.match(r"^(.{2}[縣市])", key)
        if county:
            county_totals[county[1]] += 1
        if points.get(key):
            grouped[points[key]].append([name, address, count, score])
            if county:
                county_mapped[county[1]] += 1
    snapshot = {
        "employers": len(records),
        "matchedAddresses": len(candidates),
        "mappedEmployers": sum(map(len, grouped.values())),
        "sources": sources,
        "regions": {county: [total, county_mapped[county]] for county, total in county_totals.items()},
        "locations": [[lat, lon, employers] for (lat, lon), employers in grouped.items()],
    }
    target = BACKEND / "static" / "company-locations.json"
    temporary = target.with_suffix(".tmp")
    temporary.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temporary.replace(target)
    print(f"employers={len(records)} candidates={len(candidates)} mapped={snapshot['mappedEmployers']} points={len(grouped)}")


if __name__ == "__main__":
    main()
