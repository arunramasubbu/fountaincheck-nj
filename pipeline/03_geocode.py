"""Step 1e: put every NJ K-12 school on the map and connect it to its SOA row.

How:
  * Districts & charters: match each SOA row to an NCES district (LEA) by county + name
    (exact normalized name first, then close spelling within the same county).
    Every NCES public school in that district becomes a map pin that shows the district's
    SOA summary (clearly labeled district-wide on the site).
  * Special-education schools (APSSDs) are private, so they aren't in NCES's public-school file:
    we geocode their SOA street address with the free US Census Geocoder.
  * Childcare centers are audited but not mapped (project decision).

Sources:
  NCES EDGE Public School Locations 2024-25 and Public LEA Locations 2024-25
  https://nces.ed.gov/programs/edge/Geographic/SchoolLocations
  US Census Geocoder: https://geocoding.geo.census.gov/

Run:  python pipeline/03_geocode.py
Out:  data/schools_geo.csv (one row per map pin), data/geocode_matches.csv (SOA->NCES match log)
"""
import io
import json
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent.parent
NCES = ROOT / "data" / "raw" / "nces"
AUDIT = ROOT / "data" / "audit.csv"
OUT = ROOT / "data" / "schools_geo.csv"
MATCHES = ROOT / "data" / "geocode_matches.csv"
CENSUS_CACHE = ROOT / "data" / "raw" / "census_geocode_cache_v2.json"

URLS = {"SCH": "https://nces.ed.gov/programs/edge/data/EDGE_GEOCODE_PUBLICSCH_2425.zip",
        "LEA": "https://nces.ed.gov/programs/edge/data/EDGE_GEOCODE_PUBLICLEA_2425.zip"}
SCH_COLS = ["NCESSCH", "LEAID", "NAME", "OPSTFIPS", "STREET", "CITY", "STATE", "ZIP", "STFIP",
            "CNTY", "NMCNTY", "LOCALE", "LAT", "LON"]
LEA_COLS = ["LEAID", "NAME", "OPSTFIPS", "STREET", "CITY", "STATE", "ZIP", "STFIP", "CNTY",
            "NMCNTY", "LAT", "LON"]
FUZZY_MIN = 0.86


def load_nces(kind: str, cols: list) -> pd.DataFrame:
    txt = NCES / f"EDGE_GEOCODE_PUBLIC{kind}_2425.TXT"
    if not txt.exists():
        NCES.mkdir(parents=True, exist_ok=True)
        print(f"Downloading NCES {kind} file...")
        z = zipfile.ZipFile(io.BytesIO(requests.get(URLS[kind], timeout=300).content))
        z.extract(txt.name, NCES)
    df = pd.read_csv(txt, sep="|", dtype=str, encoding="latin1", header=None).iloc[:, :len(cols)]
    df.columns = cols
    df = df[df.STATE == "NJ"].copy()
    df["county"] = df.NMCNTY.str.replace(" County", "", regex=False).str.strip()
    df["LAT"], df["LON"] = df.LAT.astype(float), df.LON.astype(float)
    return df


def norm(name: str) -> str:
    s = re.sub(r"\(\d{4}\)\s*$", "", str(name)).lower()
    s = s.replace("&", " and ").replace("twp", "township").replace("boro ", "borough ")
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    # Generic endings differ between the two files ("... School District" vs "... Distr")
    s = re.sub(r"( public)?( school| schools)?( district| distr)?$", "", s).strip()
    return s


# Matches checked by hand (the names differ too much for automatic matching)
MANUAL = {
    # SOA "Long Beach Island Consolidated School District" = NCES "Long Beach Island School District"
    "district-2760": "3408910",
}


def match_leas(soa: pd.DataFrame, lea: pd.DataFrame) -> pd.DataFrame:
    lea = lea.assign(n=lea.NAME.map(norm))
    # Pass 1: exact matches claim their NCES district first
    exact = {}
    for r in soa.itertuples():
        hit = lea[(lea.county == r.county) & (lea.n == norm(r.name))]
        if len(hit) == 1:
            exact[r.soa_id] = hit.iloc[0]
    claimed = {h.LEAID for h in exact.values()}
    free = lea[~lea.LEAID.isin(claimed)]
    # Pass 2: close-spelling matches may only use districts nobody claimed exactly
    rows = []
    for r in soa.itertuples():
        n = norm(r.name)
        method, score, leaid, lname = "", 0.0, None, None
        if r.soa_id in MANUAL:
            h = lea[lea.LEAID == MANUAL[r.soa_id]].iloc[0]
            method, score, leaid, lname = "manual_review", 1.0, h.LEAID, h.NAME
        elif r.soa_id in exact:
            h = exact[r.soa_id]
            method, score, leaid, lname = "exact_name_county", 1.0, h.LEAID, h.NAME
        else:
            pool = free[free.county == r.county]
            for cand_pool, tag in ((pool, "fuzzy_name_county"), (free, "fuzzy_name_statewide")):
                if not len(cand_pool):
                    continue
                scores = cand_pool.n.map(lambda x: SequenceMatcher(None, n, x).ratio())
                best = scores.idxmax()
                need = FUZZY_MIN if tag.endswith("county") else 0.93
                if scores[best] >= need:
                    method, score = tag, round(float(scores[best]), 3)
                    leaid, lname = cand_pool.LEAID[best], cand_pool.NAME[best]
                    break
        rows.append({"soa_id": r.soa_id, "soa_name": r.name, "county": r.county,
                     "nces_leaid": leaid, "nces_name": lname, "match_method": method or "unmatched",
                     "match_score": score})
    m = pd.DataFrame(rows)
    # One NCES district must not be claimed by two SOA rows
    dup = m.nces_leaid.notna() & m.duplicated("nces_leaid", keep=False)
    if dup.any():
        print("WARNING duplicate LEA matches:\n", m[dup].to_string(index=False))
    return m


def county_shapes() -> dict:
    """NJ county polygons (built by step 7; downloaded here too if missing)."""
    path = ROOT / "docs" / "data" / "nj_counties.geojson"
    if path.exists():
        gj = json.loads(path.read_text())
        feats = gj["features"]
    else:
        gj = requests.get("https://raw.githubusercontent.com/plotly/datasets/master/"
                          "geojson-counties-fips.json", timeout=120).json()
        feats = [f for f in gj["features"] if f["properties"]["STATE"] == "34"]
        for f in feats:
            f["properties"]["name"] = f["properties"]["NAME"]
    out = {}
    for f in feats:
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        out[f["properties"]["name"]] = [p[0] for p in polys]  # outer rings
    return out


def in_county(x, y, rings) -> bool:
    for ring in rings:  # ray casting
        inside, j = False, len(ring) - 1
        for i in range(len(ring)):
            xi, yi = ring[i]
            xj, yj = ring[j]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                inside = not inside
            j = i
        if inside:
            return True
    return False


def census_geocode(addr: str):
    q = addr if " nj" in addr.lower() else f"{addr}, NJ"  # many SOA addresses omit the state
    try:
        r = requests.get("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress",
                         params={"address": q, "benchmark": "Public_AR_Current", "format": "json"},
                         timeout=30)
        # Only accept matches inside New Jersey; a wrong dot is worse than no dot
        hits = [h for h in r.json()["result"]["addressMatches"]
                if h.get("addressComponents", {}).get("state") == "NJ"]
        if hits:
            c = hits[0]["coordinates"]
            return {"lat": c["y"], "lon": c["x"], "matched": hits[0]["matchedAddress"]}
    except Exception:  # noqa: BLE001
        pass
    return None


def main():
    audit = pd.read_csv(AUDIT, dtype={"entity_code": str})
    audit["soa_id"] = audit.group + "-" + audit.entity_code.fillna("x")
    k12 = audit[audit.group.isin(["district", "charter", "special_ed"])]
    assert k12.soa_id.is_unique, k12[k12.soa_id.duplicated(keep=False)][["soa_id", "name"]]
    sch, lea = load_nces("SCH", SCH_COLS), load_nces("LEA", LEA_COLS)
    print(f"NCES NJ: {len(sch)} public schools, {len(lea)} districts")

    # 1) districts + charters -> NCES LEA -> all their schools
    m = match_leas(k12[k12.group.isin(["district", "charter"])], lea)
    m.to_csv(MATCHES, index=False)
    print(m.match_method.value_counts().to_string())
    by_lea = m.dropna(subset=["nces_leaid"]).set_index("nces_leaid")
    pins = sch[sch.LEAID.isin(by_lea.index)].copy()
    pins["soa_id"] = pins.LEAID.map(by_lea.soa_id)
    pins = pins.rename(columns={"NCESSCH": "school_id", "NAME": "school_name", "STREET": "street",
                                "CITY": "city", "LAT": "lat", "LON": "lon"})
    pins["geo_source"] = "NCES EDGE 2024-25"
    pins = pins[["school_id", "school_name", "street", "city", "county", "lat", "lon", "soa_id",
                 "geo_source"]]

    # NCES schools whose district has no SOA row: still shown, honestly labeled
    orphan = sch[~sch.LEAID.isin(by_lea.index)].rename(
        columns={"NCESSCH": "school_id", "NAME": "school_name", "STREET": "street", "CITY": "city",
                 "LAT": "lat", "LON": "lon"})
    orphan = orphan.assign(soa_id="", geo_source="NCES EDGE 2024-25")[pins.columns]

    # 2) special-ed (private) schools -> Census geocoder on their SOA address
    cache = json.loads(CENSUS_CACHE.read_text()) if CENSUS_CACHE.exists() else {}
    sped = k12[k12.group == "special_ed"]
    todo = [a for a in sped.address.dropna().unique() if a not in cache]
    with ThreadPoolExecutor(4) as pool:
        for a, res in zip(todo, pool.map(census_geocode, todo)):
            cache[a] = res
    CENSUS_CACHE.write_text(json.dumps(cache, indent=1))
    counties = county_shapes()
    sp_rows = []
    for r in sped.itertuples():
        g = cache.get(r.address) if isinstance(r.address, str) else None
        # A street address without a town can match the wrong NJ town: keep the point only
        # if it falls inside the county the SOA lists for this school.
        if g and r.county in counties and not in_county(g["lon"], g["lat"], counties[r.county]):
            g = None
        sp_rows.append({"school_id": r.soa_id, "school_name": re.sub(r"\s*\(\d{4}\)\s*$", "", r.name),
                        "street": r.address, "city": "", "county": r.county,
                        "lat": g["lat"] if g else None, "lon": g["lon"] if g else None,
                        "soa_id": r.soa_id,
                        "geo_source": "US Census Geocoder (SOA address)" if g else "not geocoded"})
    sp = pd.DataFrame(sp_rows)

    out = pd.concat([pins, orphan, sp], ignore_index=True)
    out.to_csv(OUT, index=False)
    print(f"\nSaved {OUT}: {len(out)} pins")
    print(f"  schools linked to an SOA row: {(out.soa_id != '').sum()}")
    print(f"  NCES schools with no SOA match: {len(orphan)}")
    print(f"  special-ed geocoded: {sp.lat.notna().sum()}/{len(sp)}")
    print(f"  SOA districts/charters unmatched: {(m.match_method == 'unmatched').sum()}")


if __name__ == "__main__":
    main()
