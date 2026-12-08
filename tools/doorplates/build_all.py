"""Scan every downloaded dataset and write backend/static/company-locations.json.

Usage: python build_all.py [doorplates_dir]
"""
import subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
door_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO.parent / "doorplates"
candidates = HERE / "candidates.json"
subprocess.run([sys.executable, str(HERE / "export_candidates.py"), str(candidates)], check=True)
sys.path.insert(0, str(HERE))
from match_doorplates import DATASETS
with tempfile.TemporaryDirectory() as work:
    for ds in DATASETS:
        subprocess.run([sys.executable, str(HERE / "match_doorplates.py"), "scan", str(door_dir), str(candidates), ds, work], check=True)
    subprocess.run([sys.executable, str(HERE / "match_doorplates.py"), "finalize", str(candidates), work,
                    str(REPO / "backend" / "static" / "company-locations.json")], check=True)
