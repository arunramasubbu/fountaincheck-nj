"""Step 1b: statewide link audit of every "results link" in the 2024-25 SOA spreadsheet.

For each entity (district / charter / special-ed school / childcare center) we request the
results link like a normal browser would and give it ONE label:

  working_pdf    link returns a PDF file
  working_page   link returns a web page (we also record whether the word "lead" appears)
  homepage_only  the submitted link is just a site's front page (domain with no path)
  redirect       link silently sends you to a site's front page instead of the page submitted
  google_drive   link is a Google Drive / Docs file (often needs sign-in or is fragile)
  broken_404     page not found (HTTP 404 / 410)
  broken_other   other server error (HTTP 4xx/5xx that isn't a block)
  blocked        server refused automated access (HTTP 401/403/429, bot wall)
  error          could not connect (timeout, DNS failure, bad security certificate)
  missing        no link was submitted
  no_submission  entity is listed but never submitted an SOA (childcare tab only)

Officials' names/emails in the SOA are deliberately NOT copied into our outputs.

Run:  python pipeline/02_audit_links.py        (about 10-20 minutes)
Out:  data/audit.csv, data/audit_summary.csv
"""
import json
import re
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import pandas as pd
import requests
import urllib3

urllib3.disable_warnings()

ROOT = Path(__file__).resolve().parent.parent
SOA = ROOT / "data" / "raw" / "soa_2024_25.xlsx"
OUT = ROOT / "data" / "audit.csv"
SUMMARY = ROOT / "data" / "audit_summary.csv"
CACHE = ROOT / "data" / "raw" / "link_checks_cache.json"  # raw web responses, so reruns are instant

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")
HEADERS = {"User-Agent": UA,
           "Accept": "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8",
           "Accept-Language": "en-US,en;q=0.9"}
TIMEOUT = (10, 25)  # (connect, read) seconds
WORKERS = 12

SHEETS = {  # sheet name -> short entity group
    "District": "district",
    "Charter or Renaissance": "charter",
    "APSSD and Receiving Schools": "special_ed",
    "ECC": "childcare",
}
# Only consulted when the server already returned an HTTP error (never on a page that loaded)
BLOCK_HINTS = ("cf-chl", "attention required", "are you a robot")
URL_RE = re.compile(r"(https?://[^\s,;\"']+|www\.[^\s,;\"']+|[a-z0-9.-]+\.(?:org|com|net|us|edu|gov)(?:/[^\s,;\"']*)?)", re.I)


def load_soa() -> pd.DataFrame:
    frames = []
    for sheet, group in SHEETS.items():
        df = pd.read_excel(SOA, sheet_name=sheet, header=1).dropna(how="all")
        df = df.rename(columns={df.columns[2]: "name", df.columns[10]: "link_raw"})
        df["group"] = group
        df["sheet"] = sheet
        frames.append(df)
    df = pd.concat(frames, ignore_index=True)
    df["entity_code"] = df["name"].astype(str).str.extract(r"\((\d{4})\)\s*$")[0]
    df["outlets_tested"] = pd.to_numeric(df["# of Outlets Tested"], errors="coerce")
    df["exceeded_count"] = pd.to_numeric(df["# Exceeded"], errors="coerce")
    df["exceeded_answer"] = df["Exceeded"].astype(str).str.strip().str.upper().replace({"NAN": ""})
    # The state's own yes/no answer disagrees with its own count
    df["soa_contradiction"] = (((df["exceeded_answer"] == "NO") & (df["exceeded_count"] > 0)) |
                               ((df["exceeded_answer"] == "YES") & (df["exceeded_count"] == 0)))
    # Values that can't be true (more failures than outlets tested, negative counts).
    # Kept exactly as written, but flagged and left out of totals.
    df["soa_impossible"] = ((df["exceeded_count"] > df["outlets_tested"]) |
                            (df["outlets_tested"] < 0) | (df["exceeded_count"] < 0))
    df["submitted"] = df["Submission Date"].notna()
    keep = {"group": "group", "Entity Type": "entity_type", "County": "county", "name": "name",
            "entity_code": "entity_code", "address": "address", "Submission Date": "submission_date",
            "Testing Complete": "testing_date", "outlets_tested": "outlets_tested",
            "exceeded_count": "exceeded_count", "exceeded_answer": "exceeded_answer",
            "soa_contradiction": "soa_contradiction", "soa_impossible": "soa_impossible", "Exempt": "exempt", "submitted": "submitted",
            "link_raw": "link_raw"}
    df = df[list(keep)].rename(columns=keep)
    df["county"] = df["county"].astype(str).str.strip().str.title()
    for c in ("submission_date", "testing_date"):
        df[c] = pd.to_datetime(df[c], errors="coerce").dt.date
    return df


EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")


def clean_url(raw):
    """Return (url, was_fixed). Adds https:// when the district omitted it."""
    if raw is None or (isinstance(raw, float) and pd.isna(raw)):
        return None, False
    s = str(raw).strip()
    if EMAIL_RE.search(s):  # an email address was typed where the link belongs
        return None, False
    m = URL_RE.search(s)
    if not m:
        return None, False
    url = m.group(1).rstrip(".)")
    fixed = url != s
    if not url.lower().startswith("http"):
        url, fixed = "https://" + url, True
    return url, fixed


def is_root(url) -> bool:
    p = urlparse(url)
    return p.path in ("", "/") and not p.query


def check(url: str) -> dict:
    res = {"final_url": "", "http_status": "", "content_type": "", "label": "", "detail": "",
           "mentions_lead": ""}
    host = urlparse(url).netloc.lower()
    is_drive = any(h in host for h in ("drive.google.com", "docs.google.com"))
    try:
        try:
            r = requests.get(url, headers=HEADERS, timeout=TIMEOUT, allow_redirects=True, stream=True)
        except requests.exceptions.SSLError:
            # A browser would show a security warning here; record that, then look past it.
            r = requests.get(url, headers=HEADERS, timeout=TIMEOUT, allow_redirects=True,
                             stream=True, verify=False)
            res["detail"] = "bad security certificate; "
        body = r.raw.read(400_000, decode_content=True) or b""
        r.close()
    except requests.exceptions.Timeout:
        res.update(label="error", detail="timeout")
        return res
    except requests.exceptions.ConnectionError as e:
        msg = str(e)
        res.update(label="error", detail="site not found (DNS)" if "getaddrinfo" in msg or
                   "Name or service" in msg else "connection failed")
        return res
    except Exception as e:  # noqa: BLE001 — record, never crash the whole audit
        res.update(label="error", detail=f"{type(e).__name__}")
        return res

    ctype = r.headers.get("Content-Type", "").split(";")[0].strip().lower()
    final = r.url
    text = body[:400_000].decode("utf-8", "ignore").lower()
    res.update(final_url=final, http_status=r.status_code, content_type=ctype)

    if is_drive:
        if "accounts.google.com" in final:
            res["detail"] += "requires Google sign-in"
        elif r.status_code >= 400:
            res["detail"] += f"HTTP {r.status_code}"
        res["label"] = "google_drive"
    elif r.status_code in (404, 410):
        res["label"] = "broken_404"
    elif r.status_code in (401, 403, 429) or (r.status_code >= 400 and any(h in text for h in BLOCK_HINTS)):
        res["label"] = "blocked"
    elif r.status_code >= 400:
        res["label"] = "broken_other"
    elif body[:5] == b"%PDF-" or ctype == "application/pdf":
        res["label"] = "working_pdf"
    elif is_root(url):
        res["label"] = "homepage_only"
    elif is_root(final) and len(r.history) > 0:
        res["label"] = "redirect"
        res["detail"] += "sent to site front page"
    else:
        res["label"] = "working_page"
    if res["label"] == "blocked":
        res["detail"] += "refused our automated check; may still open in a normal browser"
    if res["label"] in ("working_page", "homepage_only", "redirect"):
        res["mentions_lead"] = bool(re.search(r"\blead\b", text))
    res["detail"] = res["detail"].strip("; ")
    return res


def summarize(df: pd.DataFrame) -> pd.DataFrame:
    rows = []
    sub = df[df["label"] != "no_submission"]
    for scope, g in [("Statewide (all groups)", sub)] + \
                    [(f"Group: {k}", v) for k, v in sub.groupby("group")] + \
                    [(f"County: {k}", v) for k, v in sub[sub.group != "childcare"].groupby("county")]:
        counts = g["label"].value_counts()
        row = {"scope": scope, "entities": len(g)}
        for lab in ["working_pdf", "working_page", "homepage_only", "redirect", "google_drive",
                    "broken_404", "broken_other", "blocked", "error", "missing"]:
            row[lab] = int(counts.get(lab, 0))
        # "No direct results": nothing a parent can open that is clearly results
        bad = row["missing"] + row["broken_404"] + row["broken_other"] + row["error"] + \
            row["homepage_only"] + row["redirect"]
        row["no_direct_results"] = bad
        row["pct_no_direct_results"] = round(100 * bad / len(g), 1) if len(g) else None
        row["soa_contradictions"] = int(g["soa_contradiction"].sum())
        rows.append(row)
    nos = df[df["label"] == "no_submission"]
    rows.append({"scope": "Childcare centers listed with no SOA submission", "entities": len(nos)})
    return pd.DataFrame(rows)


def main():
    df = load_soa()
    print(f"Loaded {len(df)} SOA rows")
    df[["link_url", "url_fixed"]] = df["link_raw"].apply(lambda v: pd.Series(clean_url(v)))

    to_check = sorted(df.loc[df.submitted & df.link_url.notna(), "link_url"].unique())
    if CACHE.exists() and "--fresh" not in sys.argv:
        cache = json.loads(CACHE.read_text(encoding="utf-8"))
        results, checked = cache["results"], cache["checked_utc"]
        print(f"Using cached checks from {checked} (run with --fresh to re-check the web)")
    else:
        print(f"Checking {len(to_check)} unique links with {WORKERS} parallel workers...")
        results = {}
        with ThreadPoolExecutor(WORKERS) as pool:
            futs = {pool.submit(check, u): u for u in to_check}
            for i, f in enumerate(as_completed(futs), 1):
                results[futs[f]] = f.result()
                if i % 50 == 0:
                    print(f"  {i}/{len(to_check)}")
        checked = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
        results["__retried__"] = False
    if not results.get("__retried__"):
        # Connection failures are sometimes temporary. Retry each ONCE, slowly (4 at a time),
        # with the same polite request. A link is only "error" if it fails twice.
        global TIMEOUT
        TIMEOUT = (20, 40)
        retry = [u for u, r in results.items() if isinstance(r, dict) and r["label"] == "error"]
        print(f"Retrying {len(retry)} failed connections once, slowly...")
        with ThreadPoolExecutor(4) as pool:
            for u, again in zip(retry, pool.map(check, retry)):
                if again["label"] != "error":
                    again["detail"] = (again["detail"] + "; worked on 2nd try").strip("; ")
                else:
                    again["detail"] += " (failed twice)"
                results[u] = again
        results["__retried__"] = True
        CACHE.write_text(json.dumps({"checked_utc": checked, "results": results}, indent=1),
                         encoding="utf-8")

    blank = {"final_url": "", "http_status": "", "content_type": "", "label": "", "detail": "",
             "mentions_lead": ""}
    merged = []
    for row in df.itertuples():
        if not row.submitted:
            merged.append({**blank, "label": "no_submission"})
        elif not isinstance(row.link_url, str):
            raw = "" if pd.isna(row.link_raw) else str(row.link_raw).strip()
            note = ("gives an email address instead of a link" if EMAIL_RE.search(raw)
                    else f"cell has no web address: {raw[:80]}" if raw else "")
            merged.append({**blank, "label": "missing", "detail": note})
        else:
            merged.append(results[row.link_url])
    df = pd.concat([df.reset_index(drop=True), pd.DataFrame(merged)], axis=1)
    df["checked_utc"] = checked
    # Never republish personal contact details that schools typed into the link cell
    df["link_raw"] = df["link_raw"].astype("string").str.replace(EMAIL_RE, "[email removed]", regex=True)
    df.to_csv(OUT, index=False)
    summ = summarize(df)
    summ.to_csv(SUMMARY, index=False)
    print(f"\nSaved {OUT} ({len(df)} rows) and {SUMMARY}")
    print(df["label"].value_counts().to_string())
    print(summ.head(5).to_string(index=False))


if __name__ == "__main__":
    main()
