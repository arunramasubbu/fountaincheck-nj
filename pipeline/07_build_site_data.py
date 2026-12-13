"""Step 7: build the website's data files from the pipeline outputs.

Every number the website shows is computed HERE from the CSVs (never typed by hand).
If a dataset doesn't exist yet (e.g. Somerset fountains), its stats are null and the site shows "—".

Run:  python pipeline/07_build_site_data.py
Out:  docs/data/site.json, docs/data/stats.json, docs/data/nj_counties.geojson, docs/data/*.csv (downloads)
"""
import json
import shutil
from datetime import date
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
SITE = ROOT / "docs" / "data"
COUNTIES_SRC = "https://raw.githubusercontent.com/plotly/datasets/master/geojson-counties-fips.json"
SOA_URL = "https://www.nj.gov/education/lead/docs/24-25SOA_SubmissionsLeadDW102825.xlsx"
NO_DIRECT = ["missing", "broken_404", "broken_other", "error", "homepage_only", "redirect"]

# Somerset: school name as printed in the lab PDF -> NCES map pin id(s). Matched by hand;
# buildings that aren't schools on the federal list (offices, field houses) get no pin.
SCHOOL_PINS = {
    ("district-0490", "Bound Brook High School"): ["340210005144"],
    ("district-0490", "Community School"): ["340210003340"],
    ("district-0490", "LaMonte Annex"): ["340210000790"],
    ("district-0490", "Lafayette School"): ["340210003360"],
    ("district-0490", "Smalley School"): ["340210003331"],
    ("district-0510", "Branchburg Central Middle School"): ["340216005154"],
    ("district-0510", "Branchburg Stony Brook Elementary School"): ["340216005158"],
    ("district-0510", "Branchburg Whiton Elementary School"): ["340216000199"],
    ("district-3320", "Montgomery High School"): ["341059005250"],
    ("district-3320", "Montgomery Lower Middle School"): ["341059006130"],
    ("district-3320", "Montgomery LMS Additional LDW"): ["341059006130"],
    ("district-3320", "Montgomery Upper Middle School"): ["341059006031"],
    ("district-3320", "Orchard Hill Elementary - East"): ["341059005254"],
    ("district-3320", "Orchard Hill West Elementary"): ["341059005254"],
    ("district-3320", "Village Elementary School"): ["341059000398"],
    ("district-3670", "East End School"): ["341164005260"],
    ("district-3670", "North Plainfield High School"): ["341164005258"],
    ("district-3670", "North Plainfield Middle School"): ["341164003337"],
    ("district-3670", "Somerset School"): ["341164005262"],
    ("district-3670", "Stony Brook School"): ["341164005264"],
    ("district-3670", "West End School"): ["341164005268"],
    ("district-4805", "Somerset Academy"): ["348028000070", "348028005918"],
    ("district-4810", "Somerset County Vocational & Technical School"): ["341506005278"],
    ("district-5540", "Bayberry Elementary School"): ["341719005316"],
    ("district-5540", "Valley View Middle School"): ["341719005318"],
    ("district-5550", "Watchung Hills Regional High School"): ["341722005320"],
    ("charter-6081", "Thomas Edison EnergySmart Charter School"): ["340074603143"],
}
PIN_NOTES = {
    ("district-0490", "LaMonte School"): "no separate federal listing; only 'LaMonte-Annex Elementary' exists, so not placed",
    ("district-0490", "Field House"): "athletic building, not a school on the federal list",
    ("district-3320", "Montgomery BOE Offices"): "district offices, not a school",
    ("district-3320", "Montgomery Early Childhood center"): "not on the federal school list",
    ("district-3320", "Montgomery LMS Additional LDW"): "retest at Lower Middle School",
    ("district-3320", "Orchard Hill Elementary - East"): "one federal listing (Orchard Hill Elementary) covers East and West",
    ("district-3320", "Orchard Hill West Elementary"): "one federal listing (Orchard Hill Elementary) covers East and West",
    ("district-3670", "Concession Stand"): "athletic field building, not a school",
    ("district-3670", "Harrison School"): "not on the federal school list",
    ("district-3670", "Watchung Board Office- 33 Mountain Avenue"): "district office, not a school",
    ("district-4805", "Somerset Academy"): "both federal listings share the tested building at 7 Finderne Ave",
}
K12 = ["district", "charter", "special_ed"]


def clean(v):
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return None
    if hasattr(v, "item"):
        v = v.item()
    if isinstance(v, float) and v.is_integer():
        return int(v)
    return v


def build_counties():
    out = SITE / "nj_counties.geojson"
    if out.exists():
        return
    gj = requests.get(COUNTIES_SRC, timeout=120).json()

    def rnd(c):
        return [rnd(x) for x in c] if isinstance(c[0], list) else [round(c[0], 4), round(c[1], 4)]
    feats = [{"type": "Feature", "properties": {"name": f["properties"]["NAME"]},
              "geometry": {"type": f["geometry"]["type"], "coordinates": rnd(f["geometry"]["coordinates"])}}
             for f in gj["features"] if f["properties"]["STATE"] == "34"]
    out.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
    print(f"Wrote {out} ({len(feats)} counties)")


def main():
    SITE.mkdir(parents=True, exist_ok=True)
    build_counties()
    audit = pd.read_csv(DATA / "audit.csv", dtype={"entity_code": str})
    audit["soa_id"] = audit.group + "-" + audit.entity_code.fillna("x")
    geo = pd.read_csv(DATA / "schools_geo.csv", dtype={"school_id": str, "soa_id": str})
    geo["soa_id"] = geo.soa_id.fillna("")

    k12 = audit[audit.group.isin(K12)]
    soa = {}
    for r in k12.itertuples():
        soa[r.soa_id] = {k: clean(getattr(r, k)) for k in [
            "name", "group", "county", "testing_date", "submission_date", "outlets_tested",
            "exceeded_count", "exceeded_answer", "soa_contradiction", "soa_impossible", "link_url", "final_url",
            "label", "detail", "http_status"]}

    # Map pins as compact arrays: [id, name, city, county, lat, lon, soa_id]
    city = lambda c: "" if pd.isna(c) else str(c).title()  # NCES towns are ALL CAPS  # noqa: E731
    pins = [[r.school_id, r.school_name, city(r.city), r.county,
             None if pd.isna(r.lat) else round(r.lat, 5), None if pd.isna(r.lon) else round(r.lon, 5),
             r.soa_id] for r in geo.itertuples()]

    # Somerset fountain data (exists after steps 4-6)
    fountains, acc = None, None
    fpath, apath = DATA / "somerset_outlets.csv", DATA / "accuracy_check.csv"
    site_f, matches = None, None
    if fpath.exists():
        fountains = pd.read_csv(fpath)
        # outlets only: lab field blanks, flushed samples and unclear rows stay in the CSV, off the map
        fountains = fountains[fountains.sample_type == "first_draw"].copy()
        # PDF school name -> map pin(s), matched by hand (data/somerset_school_matches.csv)
        rows = []
        for (sid, school), n in fountains.groupby(["soa_id", "school"]).size().items():
            pins_ = SCHOOL_PINS.get((sid, school), [])
            names = geo.set_index("school_id").school_name.to_dict()
            rows.append(dict(soa_id=sid, pdf_school=school, samples=n,
                             map_pins="; ".join(pins_), map_names="; ".join(names.get(p, "?") for p in pins_),
                             note=PIN_NOTES.get((sid, school), "")))
        matches = pd.DataFrame(rows)
        matches.to_csv(DATA / "somerset_school_matches.csv", index=False)
        recs = []
        for r in fountains.itertuples():
            for pin in SCHOOL_PINS.get((r.soa_id, r.school), []):
                recs.append(dict(school_id=pin, school=r.school, outlet_location=r.outlet_location,
                                 result_ppb=None if pd.isna(r.result_ppb) else r.result_ppb,
                                 nondetect=bool(r.nondetect), qualifier=clean(r.qualifier),
                                 sample_date=clean(r.sample_date), round=r.round,
                                 source_url=r.source_url, source_page=int(r.source_page)))
        site_f = recs
    if apath.exists():
        acc = pd.read_csv(apath)
    main_round = fountains[fountains["round"] == "2024-25"] if fountains is not None else None

    sub = k12[k12.label != "no_submission"]
    kids = audit[audit.group == "childcare"]
    contra_no = audit[(audit.exceeded_answer == "NO") & (audit.exceeded_count > 0)]
    num = lambda s: None if s is None else int(s)  # noqa: E731
    stats = {
        "k12_entities_checked": len(sub),
        "k12_no_direct_results": int(sub.label.isin(NO_DIRECT).sum()),
        "k12_pct_no_direct_results": round(100 * sub.label.isin(NO_DIRECT).mean(), 1),
        "k12_broken_or_down": int(sub.label.isin(["broken_404", "broken_other", "error"]).sum()),
        "k12_missing": int((sub.label == "missing").sum()),
        "k12_homepage_only": int(sub.label.isin(["homepage_only", "redirect"]).sum()),
        # Totals leave out records with impossible values (listed on the Methods page)
        "k12_outlets_tested": int(sub[~sub.soa_impossible].outlets_tested.sum()),
        "k12_outlets_over_15": int(sub[~sub.soa_impossible].exceeded_count.sum()),
        "soa_impossible": int(sub.soa_impossible.sum()),
        "soa_said_no_but_counted": len(contra_no),
        "soa_rows_total": len(audit),
        "schools_mapped": int(((geo.soa_id != "") & geo.lat.notna()).sum()),
        "pins_total": len(geo),
        "nces_public_schools": int(geo.geo_source.str.startswith("NCES").sum()),
        "special_ed_mapped": int((geo.geo_source.str.startswith("US Census")).sum()),
        "special_ed_listed": int((k12.group == "special_ed").sum()),
        "childcare_listed": len(kids),
        "childcare_no_submission": int((kids.label == "no_submission").sum()),
        # first-draw outlet samples from the 2024-25 round (retests left out of the counts)
        "somerset_fountains": num(len(main_round)) if fountains is not None else None,
        "somerset_over_15": num((main_round.result_ppb > 15).sum()) if fountains is not None else None,
        "somerset_over_1": num((main_round.result_ppb > 1).sum()) if fountains is not None else None,
        "somerset_districts_extracted": num(main_round.soa_id.nunique()) if fountains is not None else None,
        "somerset_districts_total": num(len(acc)) if acc is not None else None,
        "somerset_over15_match": num(acc.result.str.startswith(("matches", "over-15 count matches")).sum()) if acc is not None else None,
        "somerset_schools_with_data": num(len({f["school_id"] for f in site_f})) if site_f else None,
        "links_checked_utc": audit.checked_utc.iloc[0],
        "built": date.today().isoformat(),
    }
    out = {"stats": stats, "soa": soa, "pins": pins,
           "label_counts": sub.label.value_counts().to_dict(),
           "sources": {"soa": SOA_URL}}
    if site_f is not None:
        out["fountains"] = site_f
        out["school_matches"] = json.loads(matches.to_json(orient="records"))
    if acc is not None:
        out["accuracy"] = json.loads(acc.to_json(orient="records"))
    (SITE / "site.json").write_text(json.dumps(out, separators=(",", ":"), default=str), encoding="utf-8")
    # Tiny file for the homepage (loads fast; the full site.json loads only on the map/search)
    (SITE / "stats.json").write_text(json.dumps(stats, separators=(",", ":"), default=str), encoding="utf-8")

    # CSV downloads for the Methods page
    for f in ["audit.csv", "audit_summary.csv", "schools_geo.csv", "geocode_matches.csv",
              "somerset_outlets.csv", "accuracy_check.csv", "somerset_manifest.csv",
              "somerset_school_matches.csv", "somerset_spot_checks.csv", "somerset_not_extracted.csv"]:
        if (DATA / f).exists():
            shutil.copy(DATA / f, SITE / f)
    print(json.dumps(stats, indent=1))
    # write the same numbers into the HTML so pages are right without JavaScript
    import runpy
    runpy.run_path(str(ROOT / "tools" / "bake_stats.py"), run_name="__main__")
    print(f"site.json: {(SITE / 'site.json').stat().st_size/1024:.0f} KB")


if __name__ == "__main__":
    main()
