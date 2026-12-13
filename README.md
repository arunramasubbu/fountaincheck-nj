# FountainCheck NJ

**New Jersey tests every school fountain for lead. We make the results findable, comparable and checkable.**

Built for the Blind Spot hackathon ("After the headlines").

## The problem

- **1988:** Congress passed the Lead Contamination Control Act after reports of lead in school water coolers. It did not require schools to test. In **1996** a federal appeals court (*ACORN v. Edwards*, 81 F.3d 1387, 5th Cir.) struck down the part that required states to run school lead programs.
- **2016:** Newark shut off drinking water in 30 school buildings after high lead readings, and New Jersey began requiring schools to test.
- **2018:** GAO estimated that 41% of US school districts, serving 12 million students, had not tested for lead ([GAO-18-382](https://www.gao.gov/products/gao-18-382)).
- **Today:** NJ requires testing of every drinking outlet every 3 years (next cycle 2027–28) and posting results online. The state's Statement of Assurance (SOA) collects only a link and yes/no answers, not the readings themselves.

What we found in the state's own 2024–25 data (all numbers are computed by `pipeline/07_build_site_data.py`):

- **44%** of K-12 results links (362 of 819) don't lead straight to results: they're broken, missing, or just a homepage.
- **39** state records answer "No" to "Any exceedances?" while listing outlets over 15 ppb.
- **4** records contain impossible values, such as more failing outlets than outlets tested, or negative counts.
- **249 of 513** listed childcare centers filed no 2024–25 report.

## Data sources

| Source | Used for |
|---|---|
| [NJDOE 2024–25 Statement of Assurance spreadsheet](https://www.nj.gov/education/lead/soa.shtml.shtml) | Every district's testing summary and results link |
| District results links (as submitted to NJDOE) | Link check; Somerset outlet readings |
| [NCES EDGE Public School & LEA Locations 2024–25](https://nces.ed.gov/programs/edge/Geographic/SchoolLocations) | School map locations |
| [US Census Geocoder](https://geocoding.geo.census.gov/) | Locations of private special-education schools |
| US Census county boundaries (via [plotly/datasets](https://github.com/plotly/datasets)) | NJ outline on the hero map |

## Re-run everything

Requires Python 3.12+ and `curl`. From the project folder:

```bash
python -m venv .venv
.venv/Scripts/activate            # macOS/Linux: source .venv/bin/activate
pip install -r pipeline/requirements.txt

python pipeline/01_download_soa.py        # state spreadsheet -> data/raw/
python pipeline/02_audit_links.py --fresh # check every link (~10 min) -> data/audit.csv
python pipeline/03_geocode.py             # map locations -> data/schools_geo.csv
python pipeline/07_build_site_data.py     # website data -> docs/data/
```

To view the site locally, run `python -m http.server -d docs 8000` and open http://localhost:8000.

## Project layout

```
pipeline/   numbered Python scripts, run in order
data/       pipeline outputs (CSV); data/raw/ holds downloaded originals
docs/       the static website (served by GitHub Pages)
```

## How we used AI

We used **Claude** (Anthropic), an AI assistant, to help write the pipeline code and website, and to read PDF layouts that automatic extraction can't handle. Every extracted value records its extraction method and source page. Headline numbers are computed by code from the published CSVs, not written by AI.

## Limitations

- Results reflect the most recent posted test, not current water quality. Failing outlets must be shut off, so results may predate fixes.
- 15 ppb is New Jersey's action level, not a safe level. The American Academy of Pediatrics recommends no more than 1 ppb for school fountains.
- For most children, water is a smaller lead source than paint and dust.
- Fountain-level data covers Somerset County only.
- The SOA is self-reported. One report covers a whole district, so a district's count isn't specific to one building.
- Link checks are a snapshot in time. Sites that refuse automated visits are labeled "couldn't check", never broken.
- Officials' names and emails in the state spreadsheet are deliberately left out of our outputs.
