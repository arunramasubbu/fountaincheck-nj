/* Methods page: every table is built from data/site.json (same data as the homepage). */
(() => {
  "use strict";
  const fmt = (n) => (n === null || n === undefined) ? "—" : Number(n).toLocaleString("en-US");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const LABELS = [
    ["working_pdf", "Link opens a PDF", false], ["working_page", "Link opens a web page", false],
    ["google_drive", "Google Drive link", false], ["homepage_only", "Link is only a homepage", true],
    ["redirect", "Link sends you to the homepage", true], ["broken_404", "Broken link (page not found)", true],
    ["broken_other", "Broken link (server error)", true], ["error", "Site wouldn’t load (tried twice)", true],
    ["missing", "No link given to the state", true], ["blocked", "Couldn’t check automatically", false],
  ];
  const NO_DIRECT = new Set(LABELS.filter((l) => l[2]).map((l) => l[0]));

  fetch("data/site.json").then((r) => r.json()).then((d) => {
    const st = d.stats;
    document.querySelectorAll("[data-stat]").forEach((el) => {
      const v = st[el.dataset.stat];
      el.textContent = typeof v === "number" ? fmt(v) : (v ?? "—");
    });
    const rows = Object.values(d.soa).filter((r) => r.label !== "no_submission");

    document.querySelector("#labelTable tbody").innerHTML = LABELS.map(([k, t, bad]) =>
      `<tr><td>${t}</td><td>${fmt(d.label_counts[k] || 0)}</td><td>${bad ? "Yes" : "No"}</td></tr>`).join("") +
      `<tr><th>Total</th><th>${fmt(rows.length)}</th><th>${fmt(st.k12_no_direct_results)} (${st.k12_pct_no_direct_results}%)</th></tr>`;

    const by = {};
    rows.forEach((r) => {
      const c = (by[r.county] ||= { n: 0, bad: 0, con: 0 });
      c.n++; if (NO_DIRECT.has(r.label)) c.bad++; if (r.soa_contradiction) c.con++;
    });
    document.querySelector("#countyTable tbody").innerHTML = Object.keys(by).sort().map((k) => {
      const c = by[k];
      return `<tr><td>${esc(k)}</td><td>${c.n}</td><td>${c.bad}</td><td>${(100 * c.bad / c.n).toFixed(0)}%</td><td>${c.con}</td></tr>`;
    }).join("");

    const contra = rows.filter((r) => r.exceeded_answer === "NO" && r.exceeded_count > 0)
      .sort((a, b) => b.exceeded_count - a.exceeded_count);
    document.querySelector("#contraTable tbody").innerHTML = contra.map((r) =>
      `<tr><td>${esc(r.name)}</td><td>${esc(r.county)}</td><td>${fmt(r.outlets_tested)}</td><td>${fmt(r.exceeded_count)}</td><td>No</td></tr>`).join("") +
      `<tr><td colspan="5" class="small">${contra.length} K-12 records shown. Childcare records with the same problem are in audit.csv (column soa_contradiction). Total across all groups: ${fmt(st.soa_said_no_but_counted)}.</td></tr>`;

    document.querySelector("#impossibleTable tbody").innerHTML = rows.filter((r) => r.soa_impossible).map((r) =>
      `<tr><td>${esc(r.name)}</td><td>${fmt(r.outlets_tested)}</td><td>${fmt(r.exceeded_count)}</td></tr>`).join("");
    if (d.accuracy) {
      const a = d.accuracy, done = a.filter((x) => x.result !== "not extracted");
      const n = (v) => (v === null || v === undefined || Number.isNaN(v) ? "—" : fmt(v));
      const short = (x) => x.district.replace(/\s*\(\d{4}\)\s*$/, "");
      document.getElementById("somersetBlock").innerHTML = `
        <p id="som-readings">We downloaded every results document we could reach for Somerset County&rsquo;s ${a.length} school districts and charter schools, and read the lead result for each outlet with a script (pdfplumber). We got readable results for <b>${done.length} of ${a.length}</b>. Those ${done.length} give <b>${n(st.somerset_fountains)}</b> first-draw outlet readings from the 2024&ndash;25 round: <b>${n(st.somerset_over_15)}</b> over 15&nbsp;ppb and <b>${n(st.somerset_over_1)}</b> measured above 1&nbsp;ppb.</p>
        <ul id="som-limits">
          <li>&ldquo;ND&rdquo; and &ldquo;&lt;1&rdquo; are stored as &ldquo;below the lab&rsquo;s limit&rdquo;, never as zero. Where a lab&rsquo;s limit was 2&nbsp;ppb, we don&rsquo;t claim the outlet is under 1&nbsp;ppb.</li>
          <li>Results printed in mg/L are converted to ppb (&times;1000); the original text is kept in the data file.</li>
          <li>Lab field blanks (quality checks) and flushed &ldquo;after run&rdquo; samples are kept in the file but not counted as outlets.</li>
          <li>We compared all ${n(st.somerset_over_15)} readings over 15&nbsp;ppb, plus one random reading per district, with an image of the PDF page: all 22 matched. This check was done by AI (Claude), not a person; <a href="data/somerset_spot_checks.csv">see the list</a>. No row has been checked by a person yet.</li>
        </ul>
        <h3 id="som-accuracy">Accuracy check: our count vs. the district&rsquo;s report to the state</h3>
        <p>For ${n(st.somerset_over15_match)} of ${done.length} districts, our count of outlets over 15&nbsp;ppb matches the state report exactly. Small outlet-count gaps usually come from whether lab blanks or flushed samples were counted.</p>
        <div class="table-scroll"><table><thead><tr><th>District</th><th>Outlets: state report</th><th>Outlets: our count</th><th>Over 15&nbsp;ppb: state report</th><th>Over 15&nbsp;ppb: our count</th><th>Result</th></tr></thead><tbody>${
          done.map((x) => `<tr><td>${esc(short(x))}</td><td>${n(x.soa_outlets_tested)}</td><td>${n(x.our_outlets)}</td><td>${n(x.soa_over_15)}</td><td>${n(x.our_over_15)}</td><td>${esc(x.result)}</td></tr>`).join("")
        }</tbody></table></div>
        <p class="small">Montgomery: the posted lab reports list 267 first-draw samples and 4 over 15&nbsp;ppb (one is 15.3&nbsp;ppb); its state report lists 212 and 3. We show both and don&rsquo;t guess the reason. Thomas Edison EnergySmart reported 38, which equals its 19 outlets each sampled twice (first draw and after running the water).</p>
        <h3>What we couldn&rsquo;t extract (${a.length - done.length})</h3>
        <div class="table-scroll"><table><thead><tr><th>District</th><th>Why</th></tr></thead><tbody>${
          a.filter((x) => x.result === "not extracted").map((x) => `<tr><td>${esc(short(x))}</td><td>${esc(x.note || "")}</td></tr>`).join("")
        }</tbody></table></div>
        <p class="small">&ldquo;Client Challenge&rdquo; sites run an automated bot check. The page opens normally in a browser, but we don&rsquo;t get around such checks, so those districts are counted as not extracted.</p>
        ${d.school_matches ? `<h3>Which map pin each building&rsquo;s readings go to</h3>
        <div class="table-scroll"><table><thead><tr><th>Building in the PDF</th><th>Readings</th><th>Map school</th><th>Note</th></tr></thead><tbody>${
          d.school_matches.map((m) => `<tr><td>${esc(m.pdf_school)}</td><td>${n(m.samples)}</td><td>${esc(m.map_names || "not placed on the map")}</td><td>${esc(m.note || "")}</td></tr>`).join("")
        }</tbody></table></div>` : ""}`;
      document.getElementById("downloads").insertAdjacentHTML("beforeend",
        `<li><a href="data/somerset_outlets.csv">somerset_outlets.csv</a>: every extracted Somerset reading with its source PDF and page</li>
         <li><a href="data/accuracy_check.csv">accuracy_check.csv</a>: our counts versus each district&rsquo;s report to the state</li>
         <li><a href="data/somerset_manifest.csv">somerset_manifest.csv</a>: every Somerset document we tried, including ones we couldn&rsquo;t get</li>
         <li><a href="data/somerset_school_matches.csv">somerset_school_matches.csv</a>: which map pin each building&rsquo;s readings are attached to</li>
         <li><a href="data/somerset_spot_checks.csv">somerset_spot_checks.csv</a>: the 22 readings compared with the PDF page image</li>`);
      const h = location.hash && document.querySelector(location.hash);
      if (h && location.hash.startsWith("#som-")) setTimeout(() => h.scrollIntoView(), 50);
    }
  });
})();
