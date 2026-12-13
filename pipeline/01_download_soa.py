"""Step 1a: download NJDOE's 2024-25 lead-testing Statement of Assurance (SOA) spreadsheet.

Source page: https://www.nj.gov/education/lead/soa.shtml.shtml
Run:  python pipeline/01_download_soa.py
"""
from datetime import datetime, timezone
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
SOA_URL = "https://www.nj.gov/education/lead/docs/24-25SOA_SubmissionsLeadDW102825.xlsx"
OUT = RAW / "soa_2024_25.xlsx"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    r = requests.get(SOA_URL, headers={"User-Agent": UA}, timeout=60)
    r.raise_for_status()
    OUT.write_bytes(r.content)
    (RAW / "soa_2024_25.source.txt").write_text(
        f"url: {SOA_URL}\ndownloaded_utc: {datetime.now(timezone.utc).isoformat()}\n"
        f"bytes: {len(r.content)}\n", encoding="utf-8")
    print(f"Saved {OUT} ({len(r.content):,} bytes)")


if __name__ == "__main__":
    main()
