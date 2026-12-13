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
      const a = d.accuracy, pass = a.filter((x) => x.result === "pass").length;
      document.getElementById("somersetBlock").innerHTML =
        `<p>${fmt(st.somerset_fountains)} outlet readings extracted. Accuracy check: <b>${pass} of ${a.length}</b> comparisons pass.</p>
        <div class="table-scroll"><table><thead><tr>${Object.keys(a[0]).map((k) => `<th>${esc(k)}</th>`).join("")}</tr></thead><tbody>${a.map((x) => `<tr>${Object.values(x).map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      document.getElementById("downloads").insertAdjacentHTML("beforeend",
        `<li><a href="data/somerset_outlets.csv">somerset_outlets.csv</a>: every extracted Somerset outlet reading with its source page</li>
         <li><a href="data/accuracy_check.csv">accuracy_check.csv</a>: our counts versus the district’s own</li>
         <li><a href="data/somerset_manifest.csv">somerset_manifest.csv</a>: every Somerset document, including ones we couldn’t extract</li>`);
    }
  });
})();
