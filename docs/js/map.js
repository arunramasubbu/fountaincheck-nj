/* Explore Map page: filters, list, Leaflet map, pin tooltips, school detail drawer.
   All data comes from data/site.json (built by pipeline/07_build_site_data.py). */
(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const { RM, fmt, esc } = window.FC;
  const TOUCH = matchMedia("(hover: none)").matches;
  const COLORS = { ex: "#c8102e", ok: "#1b4079", na: "#9aa0a9" };

  // Plain-English link status, grouped for filtering
  const LINK = {
    working_pdf:   { text: "Link opens a PDF", group: "opens" },
    working_page:  { text: "Link opens a web page", group: "opens" },
    google_drive:  { text: "Google Drive link", group: "opens" },
    homepage_only: { text: "Link is only the homepage", group: "home" },
    redirect:      { text: "Link sends you to the homepage", group: "home" },
    broken_404:    { text: "Broken link (page not found)", group: "broken" },
    broken_other:  { text: "Broken link (server error)", group: "broken" },
    error:         { text: "Site wouldn’t load (tried twice)", group: "broken" },
    missing:       { text: "No link given to the state", group: "missing" },
    blocked:       { text: "Couldn’t check automatically", group: "unchecked" },
    no_submission: { text: "No report filed", group: "missing" },
  };
  // Lead scale icons: shade + icon + text always travel together
  const ICON = {
    u1: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M4.6 8.3l2.2 2.2 4.6-4.8" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    l5: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="#f2b705"/><circle cx="8" cy="8" r="2.2" fill="#fff"/></svg>',
    l15: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor"/><path d="M8 4.2v4.6" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="8" cy="11.4" r="1.1" fill="#fff"/></svg>',
    o15: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.2l7 13H1z" fill="currentColor"/><path d="M8 5.6v4" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/><circle cx="8" cy="11.9" r="1" fill="#fff"/></svg>',
  };

  let DATA, SCHOOLS = [], limit = 15;
  const byDistrictCount = {}, fountainsBySchool = {};
  const soaOf = (s) => (s.soa ? DATA.soa[s.soa] : null);
  const dateStr = (d, long) => d ? new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: long ? "long" : "short", day: "numeric", year: "numeric" }) : "—";

  function leadClass(ppb, nd, qual) {
    if (nd) {
      const lim = parseFloat(String(qual || "").replace(/[^0-9.]/g, ""));
      if (!lim || lim <= 1) return { c: "u1", t: "under 1 ppb" };
      return { c: "l5", t: `below ${lim} ppb (lab limit)` };   // can't claim "under 1" if the lab limit was higher
    }
    if (ppb === null || ppb === undefined) return { c: "", t: "no reading" };
    if (ppb < 1) return { c: "u1", t: "under 1 ppb" };
    if (ppb <= 5) return { c: "l5", t: "1–5 ppb" };
    if (ppb <= 15) return { c: "l15", t: "5–15 ppb" };
    return { c: "o15", t: "over 15 ppb" };
  }
  // 'ex' over the chosen limit, 'ok' none over it, 'na' unknown
  function status(s) {
    const f = fountainsBySchool[s.id];
    if (limit === 1) {
      if (!f || !f.length) return "na";                // the state doesn't collect anything at 1 ppb
      return f.some((r) => r.result_ppb > 1) ? "ex" : "ok";
    }
    if (f && f.length) return f.some((r) => r.result_ppb > 15) ? "ex" : "ok";
    const r = soaOf(s);
    if (!r || r.exceeded_count === null || r.exceeded_count === undefined || r.soa_impossible) return "na";
    return r.exceeded_count > 0 ? "ex" : "ok";
  }
  const pinStyle = (st, r) => st === "na"
    ? { radius: r, color: COLORS.na, weight: 1.4, fillColor: "#fff", fillOpacity: 1 }
    : { radius: r, color: "#fff", weight: 1, fillColor: COLORS[st], fillOpacity: st === "ex" ? 0.95 : 0.85 };

  // ---------- load ----------
  fetch("data/site.json").then((r) => r.json()).then((d) => {
    DATA = d;
    d.stats.links_checked_et = FC.fmtET(d.stats.links_checked_utc);
    FC.fillStats(d.stats);
    (d.fountains || []).forEach((f) => { (fountainsBySchool[f.school_id] ||= []).push(f); });
    SCHOOLS = d.pins.map(([id, name, city, county, lat, lon, soa]) => {
      const r = soa ? d.soa[soa] : null;
      return { id, name, city, county, lat, lon, soa,
        district: r ? r.name.replace(/\s*\(\d{4}\)\s*$/, "") : "",
        hay: `${name} ${city} ${r ? r.name : ""} ${county}`.toLowerCase() };
    });
    SCHOOLS.forEach((s) => { if (s.soa) byDistrictCount[s.soa] = (byDistrictCount[s.soa] || 0) + 1; });
    const q = new URLSearchParams(location.search).get("q");
    if (q) $("#fText").value = q;
    initExplore();
    $("#loader").classList.add("done");
    openFromHash();
  }).catch((e) => {
    $("#loader").innerHTML = "Couldn’t load the school data. Refresh the page to try again.";
    $("#listHead").textContent = "No data loaded.";
    console.error(e);
  });

  // ---------- map + filters ----------
  let emap, layer, filtered = [], shown = 0, markers = {};
  function initExplore() {
    emap = L.map("exploreMap", { preferCanvas: true, scrollWheelZoom: false, tap: false }).setView([40.15, -74.6], 8);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(emap);
    emap.on("focus click", () => emap.scrollWheelZoom.enable());
    emap.on("blur mouseout", () => emap.scrollWheelZoom.disable());
    layer = L.layerGroup().addTo(emap);

    const counties = [...new Set(SCHOOLS.map((s) => s.county))].filter(Boolean).sort();
    $("#fCounty").insertAdjacentHTML("beforeend", counties.map((c) => `<option>${esc(c)}</option>`).join(""));
    ["#fText", "#fCounty", "#fLink", "#fEx"].forEach((id) => $(id).addEventListener("input", applyFilters));
    document.querySelectorAll("[data-limit]").forEach((b) => b.addEventListener("click", () => {
      limit = +b.dataset.limit;
      document.querySelectorAll("[data-limit]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      $("#lgEx").textContent = limit === 15 ? "District reported outlets over 15 ppb" : "A fountain we read is over 1 ppb";
      $("#lgOk").textContent = limit === 15 ? "None reported over 15 ppb" : "All fountains we read are at or under 1 ppb";
      $("#lgNa").textContent = limit === 15 ? "No state report found" : "Unknown at 1 ppb (no fountain-level data)";
      $("#limitNote").innerHTML = limit === 15
        ? "<b>District-level colors.</b> A red dot means the district reported at least one outlet over 15 ppb. The count covers the whole district, not one building."
        : "<b>Why most dots turn grey at 1 ppb:</b> the state only collects counts over 15 ppb, so state data can’t show which schools are above 1 ppb. Fountain readings we extract (Somerset County) fill that gap.";
      applyFilters();
    }));
    applyFilters();
  }

  // readings we extracted for THIS building (first draw, 2024-25 round, retests left out)
  function fountainSummary(s) {
    const f = (fountainsBySchool[s.id] || []).filter((o) => !String(o.round).includes("retest"));
    if (!f.length) return null;
    return { n: f.length, o15: f.filter((o) => o.result_ppb > 15).length, o1: f.filter((o) => o.result_ppb > 1).length };
  }
  function fountainLine(s) {
    const k = fountainSummary(s);
    return k ? `<br><span class="fl">Fountains we read: ${k.n}, over 15 ppb: ${k.o15}, over 1 ppb: ${k.o1}</span>` : "";
  }
  function tipHTML(s) {
    const r = soaOf(s);
    if (!r) return `<div class="fc-tipbody"><b>${esc(s.name)}</b><br>No state report found for this school.</div>`;
    return `<div class="fc-tipbody"><b>${esc(s.name)}</b><br>${esc(s.district)}<br>
      Last test: ${dateStr(r.testing_date)}<br>
      Outlets tested: ${fmt(r.outlets_tested)}, over 15 ppb: ${fmt(r.exceeded_count)}<br>
      ${esc((LINK[r.label] || {}).text || "")}
      ${r.group === "district" ? `<br><span class="dl">District-level report, not this building</span>` : ""}
      ${fountainLine(s)}</div>`;
  }

  let dropped = false;
  function dropIn(list) {
    if (dropped || RM) return;
    dropped = true;
    const t0 = performance.now(), dur = 650;
    const back = (p) => 1 + 2.2 * Math.pow(p - 1, 3) + 1.2 * Math.pow(p - 1, 2);
    const tick = (t) => {
      let busy = false;
      list.forEach(([m, r, i]) => {
        const p = Math.min(1, Math.max(0, (t - t0 - (i % 40) * 12) / dur));
        if (p < 1) busy = true;
        m.setRadius(Math.max(0.01, r * back(p)));
      });
      if (busy) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  function applyFilters() {
    const q = $("#fText").value.trim().toLowerCase();
    const county = $("#fCounty").value, link = $("#fLink").value, ex = $("#fEx").checked;
    filtered = SCHOOLS.filter((s) => {
      if (q && !s.hay.includes(q)) return false;
      if (county && s.county !== county) return false;
      const r = soaOf(s);
      if (link && (r ? (LINK[r.label] || {}).group : "missing") !== link) return false;
      if (ex && status(s) !== "ex") return false;
      return true;
    }).sort((a, b) => (status(b) === "ex") - (status(a) === "ex") || a.name.localeCompare(b.name));

    layer.clearLayers(); markers = {};
    filtered.forEach((s) => {
      if (s.lat === null) return;
      const st = status(s);
      const m = L.circleMarker([s.lat, s.lon], pinStyle(st, st === "ex" ? 6.5 : 5.5));
      if (TOUCH) {
        // tap shows a preview; its button opens the full detail
        m.bindPopup(() => tipHTML(s) + `<button class="btn" type="button" data-open="${esc(s.id)}">See full details</button>`,
          { className: "fc-pop", closeButton: true, maxWidth: 280 });
      } else {
        m.bindTooltip(() => tipHTML(s), { direction: "top", offset: [0, -6], className: "fc-tip", opacity: 1 });
        m.on("click", () => openSchool(s.id));
      }
      markers[s.id] = m; layer.addLayer(m);
    });
    dropIn(Object.values(markers).map((m, i) => [m, m.getRadius(), i]));
    const noGeo = filtered.filter((s) => s.lat === null).length;
    $("#listHead").textContent = `${fmt(filtered.length)} schools` + (noGeo ? ` (${noGeo} without a map location)` : "");
    $("#list").innerHTML = ""; shown = 0; renderMore();
    if ((q || county) && filtered.some((s) => s.lat !== null)) {
      const b = L.latLngBounds(filtered.filter((s) => s.lat !== null).map((s) => [s.lat, s.lon]));
      emap.fitBounds(b, { padding: [30, 30], maxZoom: 13 });
    }
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-open]"); if (!b) return;
    emap.closePopup(); openSchool(b.dataset.open);
  });

  function renderMore() {
    document.querySelector(".more")?.remove();
    const next = filtered.slice(shown, shown + 150);
    $("#list").insertAdjacentHTML("beforeend", next.map((s) => {
      const r = soaOf(s), st = status(s);
      const sub = r ? (LINK[r.label] || {}).text : "No state report found";
      return `<li><button type="button" data-id="${esc(s.id)}"><i class="dot ${st}" aria-hidden="true"></i>
        <span class="nm">${esc(s.name)}</span><span class="sb">${esc(s.city || s.county)}${s.district && s.district !== s.name ? ", " + esc(s.district) : ""}</span>
        <span class="sb">${esc(sub)}</span></button></li>`;
    }).join(""));
    shown += next.length;
    if (shown < filtered.length) {
      $(".list").insertAdjacentHTML("beforeend", `<button class="btn ghost more" type="button">Show more schools</button>`);
      $(".more").addEventListener("click", renderMore);
    }
  }
  $("#list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]"); if (!b) return;
    const s = SCHOOLS.find((x) => x.id === b.dataset.id);
    if (s && s.lat !== null) emap.setView([s.lat, s.lon], Math.max(emap.getZoom(), 13));
    openSchool(b.dataset.id);
  });

  // ---------- detail drawer ----------
  const drawer = $("#drawer"), backdrop = $("#backdrop");
  let lastFocus = null;
  function openSchool(id) {
    const s = SCHOOLS.find((x) => x.id === id); if (!s) return;
    const r = soaOf(s), f = fountainsBySchool[s.id] || [];
    lastFocus = document.activeElement;
    $("#dName").textContent = s.name;
    $("#dWhere").textContent = [s.city, `${s.county} County`].filter(Boolean).join(", ");
    $("#dBody").innerHTML = r ? detailHTML(s, r, f) : `
      <div class="callout info">We couldn’t find a 2024–25 state report for this school’s district. That can mean the district’s name differs between federal and state records, or that no report was filed. <a href="methods.html#stat-map">How we matched schools</a></div>`;
    backdrop.hidden = false; drawer.hidden = false;
    requestAnimationFrame(() => { drawer.classList.add("open"); backdrop.classList.add("open"); });
    FC.lenis?.stop();
    $("#dClose").focus();
    history.replaceState(null, "", `#school=${encodeURIComponent(id)}`);
  }
  function detailHTML(s, r, f) {
    const n = byDistrictCount[s.soa] || 1;
    const link = LINK[r.label] || { text: r.label, group: "" };
    const isPdf = r.label === "working_pdf";
    let h = "";
    if (r.group === "district") h += `<div class="callout info">These numbers come from <b>${esc(s.district)}</b>’s report to the state and cover all ${n} of its schools, not just this one.</div>`;
    h += `<div><span class="src-tag">Reported by the district to NJDOE</span></div>
    <div class="facts">
      <div class="fact"><b>${dateStr(r.testing_date, true)}</b><span>Testing completed (most recent posted)</span></div>
      <div class="fact"><b>${fmt(r.outlets_tested)}</b><span>Outlets tested</span></div>
      <div class="fact"><b style="color:${r.exceeded_count > 0 ? COLORS.ex : "inherit"}">${fmt(r.exceeded_count)}</b><span>Outlets over 15 ppb</span></div>
      <div class="fact"><b>${dateStr(r.submission_date, true)}</b><span>Report filed with the state</span></div>
    </div>`;
    if (r.soa_impossible)
      h += `<div class="callout warn">These numbers can’t both be right (for example, more outlets over the limit than outlets tested). We show them exactly as the state published them and leave them out of our totals.</div>`;
    if (r.soa_contradiction && r.exceeded_answer === "NO")
      h += `<div class="callout warn">This report answers <b>“No”</b> to “Any exceedances?” but also lists <b>${fmt(r.exceeded_count)}</b> outlet${r.exceeded_count === 1 ? "" : "s"} over 15 ppb.</div>`;
    else if (r.soa_contradiction)
      h += `<div class="callout warn">This report answers <b>“Yes”</b> to “Any exceedances?” but lists 0 outlets over 15 ppb.</div>`;
    h += `<div><h3>Results link</h3>
      <p class="status"><i class="dot ${link.group === "opens" ? "ok" : link.group === "unchecked" ? "na" : "ex"}" aria-hidden="true"></i>${esc(link.text)}</p>
      ${r.detail ? `<p class="small">${esc(r.detail)}</p>` : ""}
      ${r.link_url ? `<p><a class="btn" href="${esc(r.link_url)}" target="_blank" rel="noopener">${isPdf ? "View original PDF" : "Open the results link"}</a></p>
      <p class="small" style="word-break:break-all">${esc(r.link_url)}</p>` : ""}
    </div>`;
    h += `<div><h3>Fountain by fountain</h3>`;
    if (f.length) {
      const k = fountainSummary(s);
      h += `<p><span class="src-tag ours">Extracted by us from the district’s PDFs</span></p>
        ${k ? `<p>We read <b>${k.n}</b> first-draw samples for this building: <b>${k.o15}</b> over 15&nbsp;ppb and <b>${k.o1}</b> measured above 1&nbsp;ppb.</p>` : ""}
        <p class="small">Lab field blanks and flushed samples are left out. “&lt;” means below the lab’s detection limit, not zero. Each result links to the page of the PDF it came from.</p>
        <div class="lead-key" style="margin:8px 0">${["u1", "l5", "l15", "o15"].map((c, i) => `<span class="lead ${c}">${ICON[c]}${["under 1 ppb", "1–5", "5–15", "over 15 ppb"][i]}</span>`).join("")}</div>
        <div class="table-scroll"><table><thead><tr><th>Outlet</th><th>Result</th><th>Date</th><th>Source</th></tr></thead><tbody>` +
        f.map((o) => {
          const lc = leadClass(o.result_ppb, o.nondetect, o.qualifier);
          const val = o.nondetect ? (o.qualifier || "not detected") : (o.result_ppb === null ? "—" : `${o.result_ppb} ppb`);
          return `<tr><td>${esc(o.outlet_location)}</td><td><span class="lead ${lc.c}">${ICON[lc.c] || ""}${esc(val)}</span><br><span class="small">${esc(lc.t)}</span></td>
            <td>${esc(dateStr(o.sample_date))}${String(o.round).includes("retest") ? "<br><span class='small'>retest</span>" : ""}</td>
            <td><a href="${esc(o.source_url)}" target="_blank" rel="noopener">p. ${esc(o.source_page)}</a></td></tr>`;
        }).join("") + `</tbody></table></div>`;
    } else if (s.county === "Somerset") {
      const a = (DATA.accuracy || []).find((x) => x.soa_id === s.soa);
      const why = a && a.result === "not extracted" ? a.note : "the district’s files don’t list this building separately";
      h += `<p class="small">We couldn’t read fountain-level results for this school: ${esc(why || "no readable results file")}. See <a href="methods.html#stat-somerset">what we couldn’t extract</a>.</p>`;
    } else {
      h += `<p class="small">Fountain-level readings cover Somerset County only, for now. Use the results link above to see this district’s full results.</p>`;
    }
    h += `</div><p class="small">Results reflect the most recent posted test, not current water quality. Source: <a href="${esc(DATA.sources.soa)}">NJDOE 2024–25 Statement of Assurance data</a>. Link checked ${esc(DATA.stats.links_checked_et || "")}.</p>`;
    return h;
  }
  function closeDrawer() {
    drawer.classList.remove("open"); backdrop.classList.remove("open");
    setTimeout(() => { drawer.hidden = true; backdrop.hidden = true; }, RM ? 0 : 360);
    FC.lenis?.start();
    history.replaceState(null, "", location.pathname + location.search);
    lastFocus?.focus?.();
  }
  $("#dClose").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);
  addEventListener("keydown", (e) => {
    if (drawer.hidden) return;
    if (e.key === "Escape") closeDrawer();
    if (e.key === "Tab") { // keep focus inside the open panel
      const f = [...drawer.querySelectorAll("a[href],button")];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  function openFromHash() {
    const m = location.hash.match(/^#school=(.+)$/);
    if (!m) return;
    const id = decodeURIComponent(m[1]), s = SCHOOLS.find((x) => x.id === id);
    if (s && s.lat !== null) emap.setView([s.lat, s.lon], 14);
    openSchool(id);
  }
})();
