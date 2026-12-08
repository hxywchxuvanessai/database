"""Export penalized employers that have one unique registered address, with their risk index.

Usage: python export_candidates.py [candidates.json]   (reads the database settings from ai-service/.env)
"""
import json, sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "ai-service"))
sys.path.insert(0, str(REPO / "backend"))
import psycopg2
from dotenv import dotenv_values
from risk_index import risk_index
from build_company_locations import QUERY, address_key

out = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name("candidates.json")
env = dotenv_values(REPO / "ai-service" / ".env")
with psycopg2.connect(host=env.get("DB_HOST"), port=env.get("DB_PORT"), dbname=env.get("DB_NAME"),
                      user=env.get("DB_USER"), password=env.get("DB_PASSWORD"), connect_timeout=5) as con:
    with con.cursor() as cur:
        cur.execute(QUERY)
        records = cur.fetchall()
today = date.today()
candidates = []
for name, cases, address in records:
    if address:
        count, score = risk_index(cases, today)
        candidates.append([name, address, address_key(address), count, score])
out.write_text(json.dumps({"employers": len(records), "candidates": candidates}, ensure_ascii=False), encoding="utf-8")
print(f"employers={len(records)} candidates={len(candidates)} -> {out}")
