"""Match penalized employers' registered addresses to official door-number coordinates.

Usage:
  python3 match_doorplates.py scan <doorplates_dir> <candidates.json> <dataset_id> <work_dir>
  python3 match_doorplates.py finalize <candidates.json> <work_dir> <output company-locations.json>
"""
import csv, json, math, re, sys, unicodedata, io
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tm2 import tm2_to_wgs84

csv.field_size_limit(10**9)
DATASETS = {  # dataset id -> (county name, source label)
    "155472": ("台北市", "臺北市政府民政局｜臺北市門牌位置數值資料"),
    "168887": ("新北市", "新北市政府民政局｜新北市門牌位置數值資料"),
    "157689": ("桃園市", "桃園市政府民政局｜桃園市門牌位置坐標資料"),
    "177460": ("台中市", "臺中市政府｜臺中市GIS門牌資料"),
    "120044": ("台南市", "臺南市政府民政局｜臺南市門牌坐標資料"),
    "177859": ("高雄市", "高雄市政府民政局｜高雄市門牌坐標資料"),
    "170727": ("彰化縣", "彰化縣政府民政處｜彰化縣門牌點位資料"),
    "166201": ("雲林縣", "雲林縣政府｜雲林縣門牌座標資料"),
    "172873": ("嘉義縣", "嘉義縣政府｜嘉義縣門牌位置"),
    "179401": ("嘉義市", "嘉義市政府｜嘉義市門牌位置"),
    "179397": ("南投縣", "南投縣政府｜南投縣門牌座標資料"),
    "175221": ("花蓮縣", "花蓮縣政府｜花蓮縣門牌點位資料"),
    "178083": ("苗栗縣", "苗栗縣政府｜苗栗縣門牌座標資料"),
    "157547": ("新竹市", "新竹市政府｜新竹市門牌坐標資料"),
    "172380": ("新竹縣", "新竹縣政府｜新竹縣門牌位置"),
    "165619": ("台東縣", "臺東縣政府｜臺東縣門牌坐標資料"),
    "170852": ("澎湖縣", "澎湖縣政府｜澎湖縣門牌位置數值資料"),
    "171571": ("金門縣", "金門縣政府｜金門縣門牌位置數值資料"),
    "170847": ("屏東縣", "屏東縣政府｜屏東縣全縣門牌檔"),
}
LATEST_ONLY = {"157689", "177460", "120044", "177859"}  # only the newest monthly copy is read
OFFSHORE = {"澎湖縣", "金門縣", "連江縣"}
VERSIONED = set()  # datasets with several copies of the same data: read only the largest file
CN = {c: str(i) for i, c in enumerate("零一二三四五六七八九", 0)}
CN["十"] = "10"


def norm(text):
    text = unicodedata.normalize("NFKC", str(text or "")).replace("臺", "台")
    text = re.sub(r"\s+", "", text)
    # 一段 -> 1段, 十一段 -> 11段
    def seg(m):
        s = m.group(1)
        if s == "十":
            return "10段"
        if s.startswith("十"):
            return "1" + CN[s[1]] + "段"
        if s.endswith("十"):
            return CN[s[0]] + "0段"
        if len(s) == 3 and s[1] == "十":
            return CN[s[0]] + CN[s[2]] + "段"
        return "".join(CN.get(ch, ch) for ch in s) + "段"
    return re.sub(r"([一二三四五六七八九十]{1,3})段", seg, text)


def with_suffix(value, suffix):
    v = norm(value)
    if not v or v in ("0", "-", "nan", "None"):
        return ""
    return v if v.endswith(suffix) else v + suffix


DISTRICT_RE = re.compile(r"^(.{2}[縣市])(.{1,4}?區|.{1,3}?[鄉鎮]|.{1,3}?市)(.+)$")


def split_company(key):
    m = DISTRICT_RE.match(key)
    return (m.group(1), m.group(2), m.group(3)) if m else (None, None, None)


def pick(header, *needles, exclude=()):
    for i, h in enumerate(header):
        hn = h.lower()
        if any(n.lower() in hn for n in needles) and not any(e.lower() in hn for e in exclude):
            return i
    return None


def read_table(path):
    """Yield header then rows (lists of str) from csv/xlsx/json."""
    suffix = path.suffix.lower()
    with open(path, "rb") as fh:
        if fh.read(2) == b"PK":  # an Excel file saved with a .csv name
            suffix = ".xlsx"
    if suffix == ".csv":
        raw = path.read_bytes()
        for enc in ("utf-8-sig", "cp950", "big5hkscs"):
            try:
                text = raw.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        else:
            text = raw.decode("utf-8", "replace")
        del raw
        yield from csv.reader(io.StringIO(text))
    elif suffix == ".xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(io.BytesIO(path.read_bytes()), read_only=True)
        for ws in wb.worksheets:
            for row in ws.iter_rows(values_only=True):
                yield ["" if v is None else str(v) for v in row]
    elif suffix == ".json":
        data = json.loads(path.read_text(encoding="utf-8-sig"))
        if isinstance(data, dict):
            data = next((v for v in data.values() if isinstance(v, list)), [])
        if data:
            keys = list(data[0].keys())
            yield keys
            for item in data:
                yield [str(item.get(k, "") or "") for k in keys]


def door_rows(path):
    """Yield (district_code_or_name, street_key_variants, x, y, is_wgs84)."""
    rows = read_table(path)
    header = [norm(h) for h in next(rows)]
    full = pick(header, "地址", exclude=("代碼",))
    dcode = pick(header, "鄉鎮", "areacode", "districtcode", "towncode", "行政區域代碼", "行政區")
    street_cols = [i for i, h in enumerate(header)
                   if (("街" in h or "路段" in h or "street" in h.lower() or h.lower() == "road")
                       and "代碼" not in h)]
    area = pick(header, "地區", "area", exclude=("code", "代碼"))
    lane = pick(header, "巷", "lane")
    alley = pick(header, "弄", "alley")
    num = pick(header, "號", "number", "housenumber", exclude=("代碼",))
    lon_i = pick(header, "wgs84經度", "經度", "longitude")
    lat_i = pick(header, "wgs84緯度", "緯度", "latitude")
    x_i = pick(header, "橫", "x_3826", "coordinatex", "xcoordinate", "twd97x", exclude=("wgs",))
    y_i = pick(header, "縱", "y_3826", "coordinatey", "ycoordinate", "twd97y", exclude=("wgs",))
    wgs = lon_i is not None and lat_i is not None
    if wgs:
        x_i, y_i = lon_i, lat_i
    print(f"  {path.name}: header={header[:14]} dcode={dcode} street={street_cols} area={area} lane={lane} "
          f"alley={alley} num={num} x={x_i} y={y_i} full={full} wgs={wgs}", flush=True)
    if x_i is None or y_i is None or (num is None and full is None):
        print("  !! cannot understand columns, skipped", flush=True)
        return
    for row in rows:
        if len(row) <= max(x_i, y_i):
            continue
        if full is not None and num is None:
            addr = norm(row[full])
            addr = re.sub(r"(?<=號)(?:之\d+)?(?:地下|\d|[一二三四五六七八九十]).*樓.*$", "", addr)
            variants = [addr]
            code = row[dcode] if dcode is not None else ""
        else:
            street = "".join(norm(row[i]) for i in street_cols)
            number = re.sub(r"I-.*$", "", norm(row[num]))  # Hsinchu County writes 號 as "I-" (+ floor)
            parts = [with_suffix(row[lane], "巷") if lane is not None else "",
                     with_suffix(row[alley], "弄") if alley is not None else "",
                     with_suffix(number, "號")]
            tail = "".join(parts)
            if not parts[-1]:
                continue
            ar = norm(row[area]) if area is not None else ""
            variants = []
            if street:
                variants.append(street + tail)
                if ar:
                    variants.append(ar + street + tail)
            elif ar:
                variants.append(ar + tail)
            code = norm(row[dcode]) if dcode is not None else ""
        yield code, variants, row[x_i], row[y_i], wgs


def load_candidates(candidates_path):
    data = json.loads(Path(candidates_path).read_text(encoding="utf-8"))
    candidates = data["candidates"]
    wanted = {}
    comp_info = []
    for idx, (name, address, key, count, score) in enumerate(candidates):
        county, district, rest = split_company(norm(key))
        comp_info.append((county, district, rest))
        if county:
            wanted.setdefault((county, rest), []).append(idx)
    return data, candidates, wanted, comp_info


def scan(door_dir, candidates_path, ds, work_dir):
    """Read one dataset's files and save the coordinates of addresses we need."""
    data, candidates, wanted, comp_info = load_candidates(candidates_path)
    county, label = DATASETS[ds]
    files = sorted(Path(door_dir).iterdir())
    mine = [f for f in files if f.name.startswith(ds + "_") and f.suffix.lower() in (".csv", ".xlsx", ".json")
            and f.stat().st_size > 1024]
    if ds in LATEST_ONLY:
        mine = [f for f in mine if "_latest" in f.name]
    elif ds in VERSIONED and mine:
        mine = [max(mine, key=lambda f: f.stat().st_size)]
    points = defaultdict(lambda: defaultdict(list))
    for f in mine:
        try:
            for code, variants, x, y, wgs in door_rows(f):
                hits = [v for v in variants if (county, v) in wanted]
                if not hits:
                    if variants and variants[0].startswith(county):
                        c2, d2, r2 = split_company(variants[0])
                        if c2 and (county, r2) in wanted:
                            hits, code = [r2], d2
                    if not hits:
                        continue
                try:
                    x, y = float(x), float(y)
                except ValueError:
                    continue
                # Penghu, Kinmen and Matsu use the TM2 zone centred on 119E.
                lon, lat = (x, y) if wgs else tm2_to_wgs84(x, y, 119 if county in OFFSHORE else 121)
                if not (20 <= lat <= 27 and 116 <= lon <= 124):
                    continue
                for h in hits:
                    points[h][code].append((round(lon, 7), round(lat, 7)))
        except Exception as e:
            print("  !! error reading", f.name, repr(e)[:200], flush=True)
    out = Path(work_dir) / f"points_{ds}.json"
    out.write_text(json.dumps({"county": county, "label": label, "points": points}, ensure_ascii=False), encoding="utf-8")
    print(f"{county}: files {len(mine)}, matched address keys {len(points)}", flush=True)


def finalize(candidates_path, work_dir, out_path):
    data, candidates, wanted, comp_info = load_candidates(candidates_path)
    points = {}
    sources = []
    for f in sorted(Path(work_dir).glob("points_*.json")):
        part = json.loads(f.read_text(encoding="utf-8"))
        if part["points"]:
            sources.append(part["label"])
        for rest, codes in part["points"].items():
            slot = points.setdefault((part["county"], rest), {})
            for code, pts in codes.items():
                slot.setdefault(code, []).extend(tuple(p) for p in pts)

    votes = defaultdict(Counter)
    for (county, rest), idxs in wanted.items():
        codes = points.get((county, rest))
        if codes and len(codes) == 1:
            code = next(iter(codes))
            for i in idxs:
                votes[(county, comp_info[i][1])][code] += 1
    dist_code = {k: c.most_common(1)[0][0] for k, c in votes.items()}

    def centre(pts):
        lon = sum(p[0] for p in pts) / len(pts); lat = sum(p[1] for p in pts) / len(pts)
        if max(math.dist((lon, lat), p) for p in pts) > 0.0003:  # > ~30 m apart: ambiguous
            return None
        return lat, lon

    grouped = defaultdict(list)
    county_totals, county_mapped = Counter(), Counter()
    for idx, (name, address, key, count, score) in enumerate(candidates):
        county, district, rest = comp_info[idx]
        if county:
            county_totals[county] += 1
        codes = points.get((county, rest)) if county else None
        if not codes:
            continue
        want = dist_code.get((county, district))
        if want is not None and want in codes:
            chosen = codes[want]
        elif len(codes) == 1 and (want is None or next(iter(codes)) == district):
            chosen = next(iter(codes.values()))
        elif district in codes:
            chosen = codes[district]
        else:
            continue
        c = centre(chosen)
        if not c:
            continue
        grouped[(round(c[0], 6), round(c[1], 6))].append([name, address, count, score])
        county_mapped[county] += 1

    snapshot = {
        "employers": data["employers"],
        "matchedAddresses": len(candidates),
        "mappedEmployers": sum(map(len, grouped.values())),
        "sources": sources,
        "regions": {c: [t, county_mapped[c]] for c, t in county_totals.most_common()},
        "locations": [[lat, lon, emps] for (lat, lon), emps in grouped.items()],
    }
    Path(out_path).write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print("mapped", snapshot["mappedEmployers"], "of", len(candidates), "points", len(grouped), flush=True)
    for c, (t, mp) in snapshot["regions"].items():
        print(f"  {c}: {mp}/{t}")


if __name__ == "__main__":
    if sys.argv[1] == "scan":
        scan(*sys.argv[2:6])
    else:
        finalize(*sys.argv[2:5])
