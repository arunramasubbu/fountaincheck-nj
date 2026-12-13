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
    if fpath.exists():
        fountains = pd.read_csv(fpath)
    if apath.exists():
        acc = pd.read_csv(apath)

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
        "somerset_fountains": num(len(fountains)) if fountains is not None else None,
        "somerset_over_15": num((fountains.result_ppb > 15).sum()) if fountains is not None else None,
        "somerset_over_1": num((fountains.result_ppb > 1).sum()) if fountains is not None else None,
        "links_checked_utc": audit.checked_utc.iloc[0],
        "built": date.today().isoformat(),
    }
    out = {"stats": stats, "soa": soa, "pins": pins,
           "label_counts": sub.label.value_counts().to_dict(),
           "sources": {"soa": SOA_URL}}
    if fountains is not None:
        out["fountains"] = json.loads(fountains.to_json(orient="records"))
    if acc is not None:
        out["accuracy"] = json.loads(acc.to_json(orient="records"))
    (SITE / "site.json").write_text(json.dumps(out, separators=(",", ":"), default=str), encoding="utf-8")
    # Tiny file for the homepage (loads fast; the full site.json loads only on the map/search)
    (SITE / "stats.json").write_text(json.dumps(stats, separators=(",", ":"), default=str), encoding="utf-8")

    # CSV downloads for the Methods page
    for f in ["audit.csv", "audit_summary.csv", "schools_geo.csv", "geocode_matches.csv",
              "somerset_outlets.csv", "accuracy_check.csv", "somerset_manifest.csv"]:
        if (DATA / f).exists():
            shutil.copy(DATA / f, SITE / f)
    print(json.dumps(stats, indent=1))
    print(f"site.json: {(SITE / 'site.json').stat().st_size/1024:.0f} KB")


if __name__ == "__main__":
    main()
