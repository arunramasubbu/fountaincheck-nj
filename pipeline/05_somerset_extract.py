"""Step 5: pull fountain-by-fountain lead results out of the Somerset PDFs.

Reads data/somerset_manifest.csv (from step 4), reads each downloaded PDF's
text with pdfplumber, and recognises the lab-report layout it uses. Each
layout has its own small reader below. Output: data/somerset_outlets.csv.

Rules (never broken):
  * A number is only stored if it is printed in the PDF. Nothing is guessed.
  * "ND", "<1", "<0.002 mg/L" etc. are stored as nondetect=True with the
    printed limit in `qualifier`; result_ppb is left BLANK, never 0.
  * mg/L results are converted to ppb (x 1000, the same as ug/L); the
    original printed text is kept in result_raw / units_raw.
  * Field blanks (lab quality checks) and flushed "after run" samples are kept
    but labelled in sample_type, so they don't count as outlets.
  * Files we can't read are listed in data/somerset_not_extracted.csv.
"""
import csv
import re
from pathlib import Path

import pandas as pd
import pdfplumber

ROOT = Path(__file__).resolve().parent.parent
MANIFEST = ROOT / "data" / "somerset_manifest.csv"
OUT = ROOT / "data" / "somerset_outlets.csv"
SKIPPED = ROOT / "data" / "somerset_not_extracted.csv"

COLS = ["soa_id", "district", "school", "outlet_location", "sample_id", "sample_type",
        "result_ppb", "nondetect", "qualifier", "result_raw", "units_raw",
        "sample_date", "round", "source_url", "source_page", "extraction_method",
        "human_verified", "ai_spot_checked", "note"]

NUM = r"\d*\.?\d+"


def pages(path):
    with pdfplumber.open(path) as pdf:
        return [(i + 1, p.dedupe_chars().extract_text() or "") for i, p in enumerate(pdf.pages)]


def to_ppb(raw, unit):
    """Printed value -> (result_ppb, nondetect, qualifier). Never invents a value."""
    raw = raw.strip()
    unit = (unit or "").lower().replace("µ", "u")
    mult = 1000.0 if unit.startswith("mg") else 1.0
    if raw.upper() == "ND":
        return None, True, "ND"
    if raw.startswith("<"):
        lim = float(raw[1:]) * mult
        return None, True, f"<{lim:g}"
    return round(float(raw) * mult, 4), False, ""


def is_blank(*texts):
    t = " ".join(texts).upper()
    return bool(re.search(r"FIELD BLANK|\bBLANK\b|\bQC\b|-FBA$|^FB/", t))


# ---------------------------------------------------------------- readers
def read_emsl(pg):
    """EMSL Analytical certificates (Montgomery)."""
    rows = []
    for no, text in pg:
        school = re.search(r"Project Name: (.+)", text)
        school = school.group(1).strip() if school else ""
        lines = text.splitlines()
        for i, ln in enumerate(lines):
            m = re.match(r"Sample: (.+?) Lims Reference ID: \S+ Matrix: .*?Sampled: (\S+)", ln)
            if not m:
                continue
            label, sdate = m.groups()
            sid, _, loc = label.partition("/") if "/" in label else (label, "", label)
            for nxt in lines[i + 1:i + 4]:
                r = re.match(rf"Lead (ND|{NUM})\s*(\S*)\s+\d+\s+({NUM})\s+(µg/L|ug/L|mg/L)", nxt)
                if r:
                    val, q, rl, unit = r.groups()
                    loc = loc.strip()
                    raw = val if val != "ND" else f"ND (RL {rl})"
                    res, nd, qual = to_ppb(val, unit)
                    if nd:
                        qual = f"<{float(rl):g}"
                    rows.append(dict(school=school, outlet_location=loc, sample_id=sid,
                                     sample_type="blank" if is_blank(loc, sid) else "first_draw",
                                     result_ppb=res, nondetect=nd, qualifier=qual or q,
                                     result_raw=raw, units_raw=unit, sample_date=sdate,
                                     source_page=no))
                    break
    return rows


MONTH = (r"(?:January|February|March|April|May|June|July|August|September|October|"
         r"November|December) \d{1,2}, \d{4}")


def read_table_yesno(pg, unit_default="ppb"):
    """Consultant summary tables ending in a Yes/No 'above action level' column
    (New Wave: North Plainfield; Karl Environmental: Somerset Academy, SCVTS).
    The school/building comes from the table title, which can wrap onto 2 lines."""
    rows, school, date, title, pending = [], "", "", None, ""
    row_re = re.compile(rf"^(\S+(?: BLDG [A-Z])?)\s+(?:(.+?)\s+)?(<?{NUM}|ND)\s*(mg/l|ppb)?\s+(Yes|No)$", re.I)
    for no, text in pg:
        for ln in text.splitlines():
            if re.match(r"Table \d+:", ln):
                title = ln
                pending = ""
            elif title is not None and not row_re.match(ln):
                title += " " + ln
            if title is not None and (re.search(MONTH, title) or re.search(r"Building \S+", title)
                                      and not title.rstrip().endswith("Collected")):
                t = re.sub(r"^Table \d+:\s*(Analytical Lead Results for First Draw Water Samples Collected\s*(from)?)?\s*", "", title)
                d = re.search(MONTH, t)
                if d:
                    date = d.group(0)
                    t = t[:d.start()]
                school = re.split(r"\s+(?:Lead|Above|Type of|Sample I\.D\.)", t)[0].strip(" -")
                if re.search(MONTH, title) or "Building" in title:
                    title = None
            m = row_re.match(ln)
            if m:
                sid, loc, val, unit, _ = m.groups()
                if not loc:
                    loc, pending = pending, ""
                res, nd, qual = to_ppb(val, unit or unit_default)
                rows.append(dict(school=school, outlet_location=loc, sample_id=sid,
                                 sample_type="blank" if is_blank(loc, sid) else "first_draw",
                                 result_ppb=res, nondetect=nd, qualifier=qual,
                                 result_raw=val, units_raw=unit or unit_default,
                                 sample_date=date, source_page=no))
            elif title is None:
                pending = ln.strip() if len(ln) < 60 else ""
    # tables titled only "Building A" etc. carry no date: use the report's own sampling date
    whole = " ".join(text.replace(chr(10), " ") for _, text in pg)
    d = re.search(rf"sampling event on ({MONTH})", whole)
    for r in rows:
        if not r["sample_date"] and d:
            r["sample_date"] = d.group(1)
    return rows


def read_boundbrook_log(pg):
    """Water Sampling Log tables (Bound Brook). Results in mg/L; ND = below 0.0020 mg/L."""
    rows = []
    for no, text in pg:
        b = re.search(r"Name of Building (.+?) Date Collected (\S+)", text)
        school, date = (b.group(1), b.group(2)) if b else ("", "")
        rdl = re.search(r"Detection Limit \(RDL\) of ({NUM}) mg/L".replace("{NUM}", NUM), text)
        rdl = float(rdl.group(1)) * 1000 if rdl else None
        for ln in text.splitlines():
            m = re.match(rf"^(\d{{6}}-\d{{2,3}}) \d+ (1st|FL|2nd) (.+?) (\d\d:\d\d|--) (ND|{NUM}|--)\b", ln)
            if not m:
                continue
            sid, kind, desc, time, val = m.groups()
            if val == "--":
                continue  # outlet not sampled (out of service / removed): not a result
            if val == "ND":
                res, nd, qual = None, True, (f"<{rdl:g}" if rdl else "ND")
            else:
                res, nd, qual = to_ppb(val, "mg/L")
            rows.append(dict(school=school, outlet_location=desc, sample_id=sid,
                             sample_type="first_draw" if kind == "1st" else "flush",
                             result_ppb=res, nondetect=nd, qualifier=qual, result_raw=val,
                             units_raw="mg/L", sample_date=date, source_page=no))
    return rows


def read_york(pg):
    """York Analytical / ALS certificates (Branchburg). ND = below the MDL; J = estimated."""
    rows = []
    for no, text in pg:
        p = re.search(r"Project ID : (.+?) \(\d+\)", text)
        school = p.group(1).strip() if p else ""
        for ln in text.splitlines():
            m = re.match(rf"^P\d\d-\d+-\d+ (\S+) Lead (ND|{NUM})( J)? (ug/L|mg/L) \d+ ({NUM}) ({NUM}) .*? (\d+/\d+/\d+) \d\d:\d\d", ln)
            if not m:
                continue
            sid, val, j, unit, pql, mdl, date = m.groups()
            if val == "ND":
                res, nd, qual = None, True, f"<{float(mdl):g}"
            else:
                res, nd, qual = to_ppb(val, unit)
                if j:
                    qual = "J (estimated: above detection limit, below reporting limit)"
            rows.append(dict(school=school, outlet_location=sid, sample_id=sid,
                             sample_type="blank" if is_blank(sid) else "first_draw",
                             result_ppb=res, nondetect=nd, qualifier=qual,
                             result_raw=val + (j or ""), units_raw=unit, sample_date=date,
                             source_page=no, note="report gives outlet codes only, no room names"))
    return rows


def read_ehs(pg, school_default=""):
    """Environmental Hazards Services 'Lead in Drinking Water Analysis Report'
    (Watchung via IRIS; Watchung Hills lab pages). Locations can wrap onto the next line."""
    rows = []
    for no, text in pg:
        p = re.search(r"Project/Test Address: [^;]*;[^;]*; ([^;]+);", text)
        school = p.group(1).strip() if p else school_default
        last = None
        if not p:
            js = re.search(r"Project/Test Address: (?:[^;]*;)*\s*([^;]*School[^;]*)", text.replace("\n", " "))
            school = js.group(1).strip() if js else school_default
        for ln in text.splitlines():
            m = re.match(rf"^(\d\d-\d\d-\d{{5}}-\d{{3}}) (\S+) (\d\d/\d\d/\d{{4}}) (.+?) (<?{NUM}) (\d\d/\d\d/\d{{4}})", ln)
            if m:
                lab, sid, date, loc, val, _ = m.groups()
                res, nd, qual = to_ppb(val, "ug/L")
                last = dict(school=school, outlet_location=loc, sample_id=sid,
                            sample_type="blank" if is_blank(loc) else "first_draw",
                            result_ppb=res, nondetect=nd, qualifier=qual, result_raw=val,
                            units_raw="ug/L", sample_date=date, source_page=no)
                rows.append(last)
            elif last and re.fullmatch(r"[A-Z0-9 #/&'.-]{2,40}", ln.strip()) and not ln.startswith(("Page", "NJ")):
                last["outlet_location"] += " " + ln.strip()
                last["sample_type"] = "blank" if is_blank(last["outlet_location"]) else last["sample_type"]
            else:
                last = None
    return rows


def read_lew_appendix(pg):
    """LEW Environmental 'Appendix C All Results' (Watchung Hills). Only the
    appendix pages are read, so lab pages that repeat the same samples aren't double counted."""
    rows, joined = [], []
    in_c = False
    for no, text in pg:
        if "Appendix C All Results" in text:
            in_c = True
            continue
        if "Appendix D" in text:
            in_c = False
        if in_c:
            joined += [(no, ln) for ln in text.splitlines()]
    # a row can break across pages: glue a dangling row to the next line
    fixed, i = [], 0
    while i < len(joined):
        no, ln = joined[i]
        if ln.startswith("High School") and not re.search(rf"<?{NUM}$", ln) and i + 1 < len(joined):
            nxt = joined[i + 1][1]
            if nxt.startswith("Building"):
                nxt = joined[i + 2][1] if i + 2 < len(joined) else ""
                i += 1
            if re.fullmatch(rf".*?<?{NUM}", nxt) and not nxt.startswith("High School"):
                ln = ln + " " + nxt
                i += 1
        fixed.append((no, ln))
        i += 1
    for no, ln in fixed:
        m = re.match(rf"^High School (\d\d/\d\d/\d{{4}}) \d\d/\d\d/\d{{4}} (\S+) (.+?) (<?{NUM})$", ln)
        if m:
            date, sid, loc, val = m.groups()
            res, nd, qual = to_ppb(val, "ppb")
            rows.append(dict(school="Watchung Hills Regional High School", outlet_location=loc,
                             sample_id=sid, sample_type="blank" if is_blank(loc, sid) else "first_draw",
                             result_ppb=res, nondetect=nd, qualifier=qual, result_raw=val,
                             units_raw="ppb", sample_date=date, source_page=no))
    return rows


def read_aat(pg):
    """AAT Laboratories certificates (Thomas Edison EnergySmart). 'IMMEDIATE' = first draw,
    'AFTER RUN' = flushed sample. Copper pages are ignored."""
    rows = []
    for no, text in pg:
        if "Copper In Drinking Water" in text or "Copper Cu" in text:
            continue
        last = None
        for ln in text.splitlines():
            m = re.match(rf"^(\d{{8}}) (\d+) (.+?) NA (<?{NUM}|ND) ({NUM}) (Below|Above)", ln)
            if m:
                lab, code, desc, val, rl, _ = m.groups()
                res, nd, qual = to_ppb(val, "mg/L")
                last = dict(school="Thomas Edison EnergySmart Charter School", outlet_location=desc,
                            sample_id=code, sample_type="", result_ppb=res, nondetect=nd,
                            qualifier=qual, result_raw=val, units_raw="mg/L",
                            sample_date="05/06/2025", source_page=no)
                rows.append(last)
            elif last and re.fullmatch(r"(IMMEDIATE|AFTER RUN|AFTER|RUN)", ln.strip()):
                last["outlet_location"] += " " + ln.strip()
        for r in rows:
            if r["source_page"] == no:
                loc = r["outlet_location"]
                r["sample_type"] = "flush" if "AFTER" in loc or loc.endswith(" RUN") else \
                    ("first_draw" if "IMMEDIATE" in loc else "unclear")
    return rows


# file name pattern -> reader
READERS = [
    (r"/3320/", read_emsl, "pdfplumber_text:emsl"),
    (r"/3670/|/4805/|/4810/", read_table_yesno, "pdfplumber_text:summary_table"),
    (r"/490/water_testing_report", read_boundbrook_log, "pdfplumber_text:sampling_log"),
    (r"/510/", read_york, "pdfplumber_text:york_als"),
    (r"/5540/", read_ehs, "pdfplumber_text:ehs"),
    (r"/5550/", read_lew_appendix, "pdfplumber_text:lew_appendix"),
    (r"/6081/", read_aat, "pdfplumber_text:aat"),
]


def main():
    man = pd.read_csv(MANIFEST, dtype=str).fillna("")
    out, skipped = [], []
    for _, d in man.iterrows():
        if d.status != "downloaded":
            skipped.append(dict(soa_id=d.soa_id, district=d.entity, document=d.doc_url or d.page_url,
                                reason=d.note or d.status))
            continue
        f = "/" + d.file.replace("\\", "/")
        reader = next(((fn, how) for pat, fn, how in READERS if re.search(pat, f)), None)
        if not reader:
            skipped.append(dict(soa_id=d.soa_id, district=d.entity, document=d.doc_url,
                                reason="summary report only (no per-outlet table); used for the accuracy check"))
            continue
        fn, how = reader
        pg = pages(ROOT / d.file)
        rows = fn(pg)
        # Watchung Hills: the November re-sampling is a separate lab report at the end
        if "/5550/" in f:
            nov = [r for r in read_ehs([p for p in pg if "24-11-04551" in p[1]])]
            for r in nov:
                r["school"] = "Watchung Hills Regional High School"
                r["sample_type"] = "unclear"
                r["note"] = "Nov 2024 re-sampling: report says 1 outlet + 1 QA blank but not which is which"
            rows += nov
        if not rows:
            skipped.append(dict(soa_id=d.soa_id, district=d.entity, document=d.doc_url,
                                reason="no result rows could be read from this file"))
        if "/4810/" in f:  # one campus, several buildings: keep the building with the outlet
            fix = {"Building E &": "Building E & Admin", "Building F &": "Building F & Building G"}
            for r in rows:
                b = fix.get(r["school"], r["school"])
                r["outlet_location"] = f"{b}: {r['outlet_location']} ({r['sample_id']})"
                r["school"] = "Somerset County Vocational & Technical School"
        if "/4805/" in f:  # the table gives only the outlet type; the ID holds the room
            for r in rows:
                r["outlet_location"] = f"{r['outlet_location']} ({r['sample_id']})"
        rnd = "2024-25 retest" if "Retest" in d.link_text else "2024-25"
        for r in rows:
            r.update(soa_id=d.soa_id, district=d.entity, round=rnd, source_url=d.doc_url,
                     extraction_method=how, human_verified=False, ai_spot_checked=False)
            r.setdefault("note", "")
        print(f"{d.soa_id:15} {len(rows):4} rows  {d.link_text[:50]}")
        out += rows
    df = pd.DataFrame(out)
    # drop exact duplicates (same sample printed twice in one district)
    df = df.drop_duplicates(subset=["soa_id", "sample_id", "outlet_location", "result_raw"])
    # dates -> YYYY-MM-DD (the printed text is still in the PDF at source_page)
    df["sample_date"] = pd.to_datetime(df.sample_date, format="mixed", errors="coerce").dt.strftime("%Y-%m-%d")
    # link people to Google Drive's viewer, not the raw download
    drive = "https://drive.google.com/uc?export=download&id="
    df["source_url"] = [u.replace(drive, "https://drive.google.com/file/d/") + "/view" if u.startswith(drive) else u
                        for u in df.source_url]
    # rows we compared by eye with the rendered PDF page (see data/somerset_spot_checks.csv)
    chk = ROOT / "data" / "somerset_spot_checks.csv"
    if chk.exists():
        c = pd.read_csv(chk, dtype=str)
        keys = set(zip(c.source_url, c.source_page, c.outlet_location, c.result_raw))
        df["ai_spot_checked"] = [(u, str(p), l, str(r)) in keys for u, p, l, r in
                                 zip(df.source_url, df.source_page, df.outlet_location, df.result_raw)]
    df = df.reindex(columns=COLS)
    df.to_csv(OUT, index=False, quoting=csv.QUOTE_MINIMAL)
    pd.DataFrame(skipped).to_csv(SKIPPED, index=False)
    fd = df[df.sample_type == "first_draw"]
    print(f"\n{len(df)} rows ({len(fd)} first-draw outlet samples) -> {OUT}")
    print(df.sample_type.value_counts().to_string())
    print(f"over 15 ppb: {(fd.result_ppb > 15).sum()}   nondetect: {fd.nondetect.sum()}")


if __name__ == "__main__":
    main()
