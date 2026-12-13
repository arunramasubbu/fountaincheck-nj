# FountainCheck NJ

**Live site:** https://arunramasubbu.github.io/fountaincheck-nj/
Built by Arun, Athreya and Connor for the Blind Spot hackathon (theme: *After the headlines*).

## The problem

- **1988:** Congress passed the Lead Contamination Control Act to get lead out of school drinking water.
- **1996:** A federal appeals court struck down the part that required states to act (*ACORN v. Edwards*, 5th Cir.). Testing became voluntary.
- **2016:** Lead was found in the water at 30 Newark school buildings. New Jersey then required schools to test every drinking outlet for lead, shut off any outlet over 15 ppb, and post the results online.
- **2018:** A federal audit (GAO-18-382) found 41% of US school districts hadn't tested for lead.
- **Today:** New Jersey's Department of Education (NJDOE) collects only a link and a few yes/no answers from each school district, in a form called the Statement of Assurance (SOA). The actual readings sit in PDFs scattered across hundreds of district websites. We found no public check of them.

## What we built

1. **A statewide link check.** We opened every results link in the 2024–25 SOA spreadsheet and labeled what each one leads to: a PDF, a page, only a homepage, a broken link, a site that blocks automated visits, and so on.
2. **A map of every NJ public school** (2,605 schools with a state report). Each one is colored by its district's report to the state.
3. **Fountain-by-fountain readings for Somerset County.** We pulled every outlet's result out of the district lab PDFs and checked our counts against what each district told the state.
4. **A Methods page** where every number links to its source, with CSV downloads.

## Results

**Statewide (from the SOA, links checked Dec 12, 2026, 8:12 PM ET)**
- 362 of 819 K-12 results links (44.2%) don't lead straight to results:
  - 201 lead only to a homepage
  - 100 are broken or down
  - 61 are missing
- 39 reports answer "No" to "any outlets over 15 ppb?" but list a number above zero.
- Districts reported 1,703 of 71,052 tested outlets over 15 ppb. This leaves out 4 records with impossible values, such as more outlets over the limit than outlets tested.
- 249 of 513 listed childcare centers have no 2024–25 submission.

**Somerset County (extracted by us from district PDFs)**
- We got readable results for 9 of 21 districts and charter schools.
- That gave 771 first-draw readings from the 2024–25 round. A first draw is the first water out of the tap after it has sat overnight.
- 13 readings are over 15 ppb, and 195 were measured above 1 ppb. The highest is 428 ppb, at a kitchen sink in Montgomery Lower Middle School.
- 26 schools on the map show each outlet's reading, linked to the exact PDF page.

**Accuracy check: our count vs. the district's report to the state**
- In 8 of the 9 districts, our count of outlets over 15 ppb matches the district's report exactly.
- **Montgomery doesn't match.** Its posted lab reports show 267 samples and 4 over 15 ppb. Its state report says 212 and 3. We show both and don't guess the reason.
- Small gaps in outlet counts elsewhere come from whether lab blanks or flushed samples were counted.

**Not extracted (12 of 21), and why**
- **5 sites show an automated "Client Challenge" bot check** (Bernards, Bridgewater-Raritan, Franklin, Hillsborough, Somerville). We don't get around those checks. The pages do open in a normal browser.
- **Warren's link** opens a "404 Error" page.
- **The other 6** have broken or timed-out links, or links that go only to a homepage.

The full list is in `data/accuracy_check.csv` and on the Methods page.

## Limitations

- **The results are a snapshot.** They are the most recent posted test, not current water quality. Outlets over 15 ppb must be shut off (N.J.A.C. 6A:26-12.4), so some results may predate repairs.
- **15 ppb is New Jersey's action level, not a safe level.** The American Academy of Pediatrics recommends that school fountains stay at or below 1 ppb (*Pediatrics*, 2016, doi:10.1542/peds.2016-1493).
- **Water is one source of lead among several.** The NJ Department of Health (March 2016) says: "Drinking water alone is not typically associated with elevated blood lead levels."
- **Fountain-level data covers Somerset County only.** Everywhere else, map colors use the district's self-reported numbers, which cover the whole district rather than one building.
- **Nondetects are never zero.** "ND" and "<1" are stored as "below the lab's limit." Where a lab's limit was 2 ppb, we don't claim the outlet is under 1 ppb.
- **Link checks are from one moment.** Some sites block automated visitors.

## How we used AI

- **Code:** Claude (Anthropic's AI) wrote the code (pipeline, website) with us, step by step.
- **PDF reading:** Claude also helped read the PDF layouts and write one reader for each lab's report format.
- **The spot check was done by AI.** Claude compared 22 extracted readings with images of the PDF pages: all 13 over 15 ppb, plus one random reading per district. All 22 matched (`data/somerset_spot_checks.csv`).
- **No row has been checked by a person yet.** The `human_verified` column stays `False` until one of us checks it.
- **No numbers were made up.** Every number on the site comes from the data files.

## How to re-run

```bash
python -m venv .venv && .venv/Scripts/pip install -r pipeline/requirements.txt   # Windows; use .venv/bin on Mac/Linux
python pipeline/01_download_soa.py        # state spreadsheet
python pipeline/02_audit_links.py         # statewide link check (~20 min; --fresh ignores the cache)
python pipeline/03_geocode.py             # map locations (NCES + Census geocoder)
python pipeline/04_somerset_download.py   # Somerset result PDFs
python pipeline/05_somerset_extract.py    # outlet readings -> data/somerset_outlets.csv
python pipeline/06_accuracy_check.py      # our counts vs the state report
python pipeline/07_build_site_data.py     # website data in docs/data/
python tools/nav.py                       # check every page's menu links
```

The site is static (in `docs/`, served by GitHub Pages). To preview it, run `python -m http.server` inside `docs/`.

## Data sources

- **NJDOE 2024–25 Statement of Assurance spreadsheet:** https://www.nj.gov/education/lead/soa.shtml.shtml
- **NJDOE, Lead testing in school drinking water:** https://www.nj.gov/education/lead/
- **District results pages and lab PDFs:** linked row by row in `data/audit.csv` and `data/somerset_outlets.csv`
- **NCES EDGE Public School Locations 2024–25:** https://nces.ed.gov/programs/edge/Geographic/SchoolLocations
- **US Census Geocoder:** https://geocoding.geo.census.gov/
- **County boundaries:** plotly/datasets
- **Map tiles:** © OpenStreetMap contributors
- **ACORN v. Edwards, 81 F.3d 1387 (5th Cir. 1996):** https://law.justia.com/cases/federal/appellate-courts/F3/81/1387/530274/
- **NJ Department of Health, March 9, 2016:** https://www.nj.gov/health/news/2016/approved/20160309b.shtml
- **GAO-18-382 (2018):** https://www.gao.gov/products/gao-18-382
- **American Academy of Pediatrics, *Prevention of Childhood Lead Toxicity* (2016):** https://doi.org/10.1542/peds.2016-1493
- **Libraries:** Leaflet, Lenis, pdfplumber, pandas

Officials' names and email addresses in the state spreadsheet are never published. The spreadsheet itself is kept out of this repository.
