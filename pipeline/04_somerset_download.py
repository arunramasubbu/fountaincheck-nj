"""Step 4: download Somerset County lead-test documents.

For every Somerset district/charter in data/audit.csv whose results link works:
  * a direct PDF link  -> download it
  * a web page         -> read it, find links to lead/water test PDFs, download those
Every file (and every page we couldn't use) is logged in
data/somerset_manifest.csv. Files go to data/raw/somerset/<entity_code>/.

We never get around blocks or log-ins; anything blocked is simply logged.

    python pipeline/04_somerset_download.py           # list + download
    python pipeline/04_somerset_download.py --list    # only list what would be downloaded
"""
import csv
import hashlib
import re
import sys
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse, unquote

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw" / "somerset"
MANIFEST = ROOT / "data" / "somerset_manifest.csv"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")
S = requests.Session()
S.headers["User-Agent"] = UA

# words that suggest a link is a lead/water result document
WANT = re.compile(r"lead|water|pb\b|drinking|fountain|sampl|test", re.I)
DOC = re.compile(r"\.pdf($|\?)|/documents/.+/\d+$|resources\.finalsite\.net|drive\.google|/file/d/", re.I)


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links, self._href, self._text = [], None, []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            self._href = dict(attrs).get("href")
            self._text = []

    def handle_data(self, data):
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag):
        if tag == "a" and self._href:
            self.links.append((self._href, " ".join("".join(self._text).split())))
            self._href = None


MT = "https://www.mtsd.k12.nj.us/fs/resource-manager/view/"
# Result documents for the 2024-25 round, found by hand on each district's own
# results page (the page the state's SOA links to). Keyed by SOA entity code.
# Statements of Assurance, radon and water-access plans are left out on purpose.
HAND = {
    490: [("https://files.smartsites.parentsquare.com/9630/water_testing_report-241.pdf", "Water Testing Sampling Log Report"),
          ("https://files.smartsites.parentsquare.com/9630/water_testing_final_report-241_2.pdf", "Water Testing Final Report")],
    510: [("https://files.smartsites.parentsquare.com/8122/btsd_lead_testing_results_2025.pdf", "Water Testing Results - All Schools May 2025")],
    3320: [(MT + "0bd39c5f-1eb2-4af8-9cc4-929cdeaf940f", "February 2025: LMS"),
           (MT + "98872866-997a-4702-bb43-5acb315cb3e1", "February 2025: MHS"),
           (MT + "cc3b7694-e570-44c1-a311-d1fd201d798e", "March 2025: OHES"),
           (MT + "56e172f5-9a16-4ff4-a0bf-5b1e5a68d3df", "March 2025: VES"),
           (MT + "4c9ab654-e3ad-4a3d-ac85-2c5c894df01a", "March 2025: LMS - Steamer Retest"),
           (MT + "f6c2b0ab-b532-4717-b9b1-ba367e342df7", "March 2025: UMS"),
           (MT + "31504ff8-cdbd-4387-bb67-37bd7dd5d07d", "March 2025: BOE Office"),
           (MT + "916726d6-4c60-4920-9789-da667e48e06e", "April 2025: MHS - Sprayer Retest")],
    3670: [("https://www.nplainfield.org/fs/resource-manager/view/0438dc40-e84b-429b-ab99-afde43a2f9b8", "All results for each school (Oct 11, 2024)")],
    6081: [("https://drive.google.com/uc?export=download&id=1Cm7q5vWZ-MDTg2PAGmJYK3LsPvGb-m-W", "Lead Testing Report 2025")],
}
# Why some working-looking links gave us nothing to download
WHY = {
    350: "site shows an automated 'Client Challenge' bot check; we don't bypass it (opens in a normal browser)",
    555: "site shows an automated 'Client Challenge' bot check; we don't bypass it (opens in a normal browser)",
    1610: "site shows an automated 'Client Challenge' bot check; we don't bypass it (opens in a normal browser)",
    2170: "site shows an automated 'Client Challenge' bot check; we don't bypass it (opens in a normal browser)",
    4820: "site shows an automated 'Client Challenge' bot check; we don't bypass it (opens in a normal browser)",
    5470: "link opens a '404 Error' page (the server still answers 200 OK)",
}


def get(url, **kw):
    time.sleep(1.0)  # be polite
    return S.get(url, timeout=40, allow_redirects=True, **kw)


def candidates(page_url):
    r = get(page_url)
    p = Links()
    p.feed(r.text)
    seen, out = set(), []
    for href, text in p.links:
        if not href or href.startswith(("mailto:", "tel:", "#", "javascript:")):
            continue
        u = urljoin(r.url, href)
        if u in seen:
            continue
        hay = unquote(u) + " " + text
        if DOC.search(u) and WANT.search(hay):
            seen.add(u)
            out.append((u, text))
    return r, out


def fname(url, text):
    base = unquote(urlparse(url).path.rstrip("/").split("/")[-1]) or "doc"
    base = re.sub(r"[^\w.-]+", "_", base)[:80]
    if not base.lower().endswith(".pdf"):
        base += "_" + hashlib.md5(url.encode()).hexdigest()[:6] + ".pdf"
    return base


def main(list_only=False):
    a = pd.read_csv(ROOT / "data" / "audit.csv")
    s = a[a.county.str.contains("Somerset", case=False, na=False)
          & a.group.isin(["district", "charter"])]
    rows = []
    for _, e in s.iterrows():
        ec = int(e.entity_code)
        code = f"{e.group}-{ec:04d}"
        base = dict(soa_id=code, entity=e["name"], audit_label=e.label, page_url=e.final_url)
        if e.label == "working_pdf":
            docs = [(e.final_url, "direct link from SOA")]
        elif ec in HAND:
            docs = HAND[ec]
        elif ec in WHY:
            rows.append({**base, "status": "not_extracted", "note": WHY[ec]})
            continue
        elif e.label == "working_page":
            try:
                _, docs = candidates(e.final_url)
            except Exception as ex:  # noqa: BLE001
                rows.append({**base, "status": "page_error", "note": str(ex)[:120]})
                continue
            if not docs:
                rows.append({**base, "status": "no_pdf_links_found",
                             "note": "page has no lead/water document links we could read"})
                continue
        else:
            rows.append({**base, "status": "not_extracted",
                         "note": f"results link is '{e.label}', nothing to download"})
            continue
        for u, text in docs:
            row = {**base, "doc_url": u, "link_text": text}
            if list_only:
                rows.append({**row, "status": "listed"})
                continue
            d = OUT / str(ec)
            d.mkdir(parents=True, exist_ok=True)
            f = d / fname(u, text)
            try:
                if not f.exists():
                    r = get(u)
                    if r.status_code != 200:
                        rows.append({**row, "status": f"http_{r.status_code}"})
                        continue
                    if not r.content[:5].startswith(b"%PDF"):
                        rows.append({**row, "status": "not_a_pdf",
                                     "note": r.headers.get("content-type", "")[:60]})
                        continue
                    f.write_bytes(r.content)
                rows.append({**row, "status": "downloaded",
                             "file": str(f.relative_to(ROOT)).replace("\\", "/"),
                             "bytes": f.stat().st_size})
            except Exception as ex:  # noqa: BLE001
                rows.append({**row, "status": "download_error", "note": str(ex)[:120]})
        print(f"{code:16} {e.label:13} docs={len(docs)}")
    cols = ["soa_id", "entity", "audit_label", "page_url", "doc_url", "link_text",
            "status", "file", "bytes", "note"]
    path = MANIFEST.with_name("somerset_manifest_list.csv") if list_only else MANIFEST
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.DictWriter(fh, cols)
        w.writeheader()
        for r in rows:
            w.writerow({c: r.get(c, "") for c in cols})
    print(pd.DataFrame(rows).status.value_counts().to_string())
    print("wrote", path)


if __name__ == "__main__":
    main("--list" in sys.argv)
