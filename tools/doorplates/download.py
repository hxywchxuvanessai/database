"""Download official door-number coordinate datasets from data.gov.tw.

Usage: python download.py [output_dir]   (default: ../doorplates next to the repository)
"""
import csv, re, ssl, sys, time, urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO.parent / "doorplates"
CATALOG_URL = "https://data.gov.tw/datasets/export/csv"
IDS = ["155472", "168887", "157689", "177460", "120044", "177859", "170727", "166201", "172873",
       "179401", "179397", "175221", "178083", "157547", "172380", "165619", "170852", "171571", "170847"]
# Datasets that publish many monthly copies of the same data: download only the newest one.
LATEST_ONLY = {"157689", "120044", "177859"}
csv.field_size_limit(10**9)
OUT.mkdir(parents=True, exist_ok=True)
log = open(OUT / "download.log", "a", encoding="utf-8")
# Chiayi County's server only offers an old Diffie-Hellman key.
WEAK = ssl.create_default_context(); WEAK.set_ciphers("DEFAULT:@SECLEVEL=1")


def say(*a):
    msg = " ".join(str(x) for x in a); print(msg, flush=True); log.write(msg + "\n"); log.flush()


def fetch(url, dest):
    if dest.exists() and dest.stat().st_size > 1024:
        say("  skip", dest.name); return
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            ctx = WEAK if "cyhg.gov.tw" in url else None
            with urllib.request.urlopen(req, timeout=600, context=ctx) as resp, open(str(dest) + ".part", "wb") as fh:
                while chunk := resp.read(1 << 20):
                    fh.write(chunk)
            Path(str(dest) + ".part").replace(dest)
            say("  ok", dest.name, dest.stat().st_size); return
        except Exception as e:
            say("  fail", dest.name, attempt, repr(e)[:200]); time.sleep(3)


catalog = OUT / "data-gov-tw-catalog.csv"
fetch(CATALOG_URL, catalog)
rows = {r["資料集識別碼"]: r for r in csv.DictReader(open(catalog, encoding="utf-8-sig"))}
for ds in IDS:
    r = rows.get(ds)
    if not r:
        say("missing", ds); continue
    pairs = list(zip([f.strip().upper() for f in r["檔案格式"].split(";")],
                     [u.strip() for u in r["資料下載網址"].split(";")]))
    pick = [p for p in pairs if p[0] == "CSV"] or [p for p in pairs if p[0] == "XLSX"] or pairs
    say("dataset", ds, r["資料集名稱"])
    if ds == "177460":  # Taichung lists monthly CSVs hosted on Google Drive
        fetch(pick[0][1], OUT / "177460_list.csv")
        listing = list(csv.DictReader(open(OUT / "177460_list.csv", encoding="utf-8-sig")))
        url = next(v for v in listing[-1].values() if v and "drive.google.com" in v)
        fid = re.search(r"/d/([^/]+)", url).group(1)
        fetch(f"https://drive.usercontent.google.com/download?id={fid}&export=download&confirm=t",
              OUT / "177460_latest.csv")
        continue
    if ds in LATEST_ONLY:
        fetch(pick[-1][1], OUT / f"{ds}_latest.{pick[-1][0].lower()}")
        continue
    for i, (fmt, url) in enumerate(pick):
        fetch(url, OUT / f"{ds}_{i:02d}.{fmt.lower()}")
say("ALL DONE")
