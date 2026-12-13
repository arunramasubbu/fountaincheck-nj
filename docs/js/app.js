/* FountainCheck NJ — homepage app (plain JS + Leaflet). All data comes from data/site.json. */
(() => {
  "use strict";
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const COLORS = { ex: "#cc1f2f", ok: "#1b1320", na: "#9a93a1", u1: "#138a48", l5: "#d9a400", l15: "#c9500c" };
  const fmt = (n, d = 0) => (n === null || n === undefined || Number.isNaN(n)) ? "—"
    : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const $ = (s, el = document) => el.querySelector(s);
  const fmtET = (iso) => iso ? new Date(iso.replace("Z", ":00Z")).toLocaleString("en-US", { timeZone: "America/New_York",
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " ET" : "—";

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

  let DATA, SCHOOLS = [], limit = 15, byDistrictCount = {};
  const fountainsBySchool = {};

  // ---------- helpers on records ----------
  function soaOf(s) { return s.soa ? DATA.soa[s.soa] : null; }
  function leadClass(ppb, nd) {
    if (nd || ppb === null || ppb === undefined) return { c: "u1", t: "under 1 ppb" };
    if (ppb < 1) return { c: "u1", t: "under 1 ppb" };
    if (ppb <= 5) return { c: "l5", t: "1–5 ppb" };
    if (ppb <= 15) return { c: "l15", t: "5–15 ppb" };
    return { c: "o15", t: "over 15 ppb" };
  }
  // Status used for pins/list: 'ex' over limit, 'ok' none over limit, 'na' unknown
  function status(s) {
    const f = fountainsBySchool[s.id];
    if (limit === 1) {
      if (!f || !f.length) return "na"; // the state doesn't collect anything at 1 ppb
      return f.some((r) => r.result_ppb > 1) ? "ex" : "ok";
    }
    if (f && f.length) return f.some((r) => r.result_ppb > 15) ? "ex" : "ok";
    const r = soaOf(s);
    if (!r || r.exceeded_count === null || r.exceeded_count === undefined) return "na";
    return r.exceeded_count > 0 ? "ex" : "ok";
  }
  const pinStyle = (st, r) => st === "na"
    ? { radius: r, color: COLORS.na, weight: 1.2, fillColor: "#fff", fillOpacity: 1 }
    : { radius: r, stroke: false, fillColor: COLORS[st], fillOpacity: st === "ex" ? 0.95 : 0.8 };

  // ---------- load ----------
  fetch("data/site.json").then((r) => r.json()).then((d) => {
    DATA = d;
    d.stats.links_checked_et = fmtET(d.stats.links_checked_utc);
    (d.fountains || []).forEach((f) => { (fountainsBySchool[f.school_id] ||= []).push(f); });
    SCHOOLS = d.pins.map(([id, name, city, county, lat, lon, soa]) => {
      const r = soa ? d.soa[soa] : null;
      return { id, name, city, county, lat, lon, soa,
        district: r ? r.name.replace(/\s*\(\d{4}\)\s*$/, "") : "",
        hay: `${name} ${city} ${r ? r.name : ""} ${county}`.toLowerCase() };
    });
    SCHOOLS.forEach((s) => { if (s.soa) byDistrictCount[s.soa] = (byDistrictCount[s.soa] || 0) + 1; });
    fillStats(d.stats);
    initHero();
    initExplore();
    initSearch($("[data-search=hero]"));
    openFromHash();
  }).catch((e) => {
    $("#listHead").textContent = "Couldn’t load the school data. Refresh the page to try again.";
    console.error(e);
  });

  // ---------- stats ----------
  function fillStats(st) {
    document.querySelectorAll("[data-stat]").forEach((el) => {
      const v = st[el.dataset.stat];
      el.textContent = typeof v === "number" ? fmt(v) : (v ?? "—");
    });
    // Tiles without a computed number are hidden, never shown as a dash
    document.querySelectorAll(".tile").forEach((t) => {
      const k = t.querySelector("[data-count]")?.dataset.count;
      if (k && (st[k] === null || st[k] === undefined)) t.hidden = true;
    });
    if (st.somerset_fountains !== null) {
      const m = document.querySelector("[data-somerset-status]");
      if (m) m.textContent = `${fmt(st.somerset_fountains)} Somerset fountains extracted`;
    }
    document.querySelectorAll("[data-pending]").forEach((el) => {
      if (st[el.dataset.pending] === null) el.classList.add("pending");
    });
    const els = [...document.querySelectorAll("[data-count]")];
    const run = (el) => {
      const v = st[el.dataset.count], dec = +(el.dataset.decimals || 0);
      if (v === null || v === undefined) { el.textContent = "—"; return; }
      if (REDUCED) { el.textContent = fmt(v, dec); return; }
      const t0 = performance.now(), dur = 1300;
      const step = (t) => {
        const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
        el.textContent = fmt(v * e, dec);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    if (!("IntersectionObserver" in window)) return els.forEach(run);
    const io = new IntersectionObserver((ents) => ents.forEach((en) => {
      if (en.isIntersecting) { run(en.target); io.unobserve(en.target); }
    }), { threshold: 0.4 });
    els.forEach((el) => io.observe(el));
  }

  // ---------- hero map: flat NJ, pins pop in south→north ----------
  function initHero() {
    const el = $("#heroMap");
    const map = L.map(el, { zoomControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false,
      boxZoom: false, keyboard: false, touchZoom: false, attributionControl: false, zoomSnap: 0.1,
      renderer: L.svg({ padding: 0.2 }) });
    fetch("data/nj_counties.geojson").then((r) => r.json()).then((gj) => {
      const layer = L.geoJSON(gj, { interactive: false,
        style: { color: "#ffdf4f", weight: 1.6, fillColor: "#f2c62a", fillOpacity: 1 } }).addTo(map);
      const fit = () => map.fitBounds(layer.getBounds(), { padding: [10, 10] });
      fit(); addEventListener("resize", fit);
      el.classList.add("pins-animate");
      const pts = SCHOOLS.filter((s) => s.lat !== null).sort((a, b) => a.lat - b.lat);
      const total = REDUCED ? 0 : 2.4;
      pts.forEach((s, i) => {
        const st = status(s);
        const m = L.circleMarker([s.lat, s.lon], { ...pinStyle(st, st === "ex" ? 3.6 : 2.8), className: "pin" }).addTo(map);
        m.on("click", () => openSchool(s.id));
        if (m._path) m._path.style.setProperty("--d", `${(i / pts.length) * total + Math.random() * 0.15}s`);
      });
    });
  }

  // ---------- explore: filters + list + map ----------
  let emap, layer, filtered = [], shown = 0, markers = {};
  function initExplore() {
    emap = L.map("exploreMap", { preferCanvas: true, scrollWheelZoom: false }).setView([40.15, -74.6], 8);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(emap);
    emap.on("focus", () => emap.scrollWheelZoom.enable());
    emap.on("blur", () => emap.scrollWheelZoom.disable());
    layer = L.layerGroup().addTo(emap);

    const counties = [...new Set(SCHOOLS.map((s) => s.county))].filter(Boolean).sort();
    $("#fCounty").insertAdjacentHTML("beforeend", counties.map((c) => `<option>${esc(c)}</option>`).join(""));
    ["#fText", "#fCounty", "#fLink", "#fEx"].forEach((id) => $(id).addEventListener("input", applyFilters));
    document.querySelectorAll("[data-limit]").forEach((b) => b.addEventListener("click", () => {
      limit = +b.dataset.limit;
      document.querySelectorAll("[data-limit]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      $("#limitNote").textContent = limit === 15
        ? "Red dots: the district reported at least one outlet over 15 ppb in 2024–25. The count covers the whole district, not one building."
        : "At 1 ppb, most dots turn grey: the state only collects counts over 15 ppb, so nobody can tell from state data which schools are above 1 ppb. Fountain-level readings (Somerset County) fill that gap.";
      applyFilters();
    }));
    applyFilters();
  }

  function applyFilters() {
    const q = $("#fText").value.trim().toLowerCase();
    const county = $("#fCounty").value, link = $("#fLink").value, ex = $("#fEx").checked;
    filtered = SCHOOLS.filter((s) => {
      if (q && !s.hay.includes(q)) return false;
      if (county && s.county !== county) return false;
      const r = soaOf(s);
      if (link) {
        const g = r ? (LINK[r.label] || {}).group : "missing";
        if (g !== link) return false;
      }
      if (ex && status(s) !== "ex") return false;
      return true;
    }).sort((a, b) => (status(b) === "ex") - (status(a) === "ex") || a.name.localeCompare(b.name));

    layer.clearLayers(); markers = {};
    filtered.forEach((s) => {
      if (s.lat === null) return;
      const st = status(s);
      const m = L.circleMarker([s.lat, s.lon], pinStyle(st, st === "ex" ? 6 : 5))
        .bindTooltip(tipHTML(s), { direction: "top", offset: [0, -4] })
        .on("click", () => openSchool(s.id));
      markers[s.id] = m; layer.addLayer(m);
    });
    const noGeo = filtered.filter((s) => s.lat === null).length;
    $("#listHead").textContent = `${fmt(filtered.length)} schools` + (noGeo ? ` (${noGeo} without a map location)` : "");
    $("#list").innerHTML = ""; shown = 0; renderMore();
    if ((q || county) && filtered.some((s) => s.lat !== null)) {
      const b = L.latLngBounds(filtered.filter((s) => s.lat !== null).map((s) => [s.lat, s.lon]));
      emap.fitBounds(b, { padding: [30, 30], maxZoom: 13 });
    }
  }

  function tipHTML(s) {
    const r = soaOf(s);
    if (!r) return `<b>${esc(s.name)}</b><br>No state report found`;
    const d = r.testing_date ? new Date(r.testing_date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
    return `<b>${esc(s.name)}</b><br>${esc(s.district)}<br>Last test: ${d}<br>Outlets tested: ${fmt(r.outlets_tested)}, over 15 ppb: ${fmt(r.exceeded_count)}<br>${esc((LINK[r.label] || {}).text || "")}` +
      (r.group === "district" ? `<br><i>District-level report, not this building</i>` : "");
  }

  function renderMore() {
    $(".more")?.remove();
    const next = filtered.slice(shown, shown + 150);
    $("#list").insertAdjacentHTML("beforeend", next.map((s) => {
      const r = soaOf(s), st = status(s);
      const sub = r ? (LINK[r.label] || {}).text : "No state record found";
      return `<li><button type="button" data-id="${esc(s.id)}"><i class="dot ${st}" aria-hidden="true"></i>
        <span class="nm">${esc(s.name)}</span><span class="sb">${esc(s.city || s.county)}${s.district && s.district !== s.name ? ", " + esc(s.district) : ""}</span>
        <span class="sb">${esc(sub)}</span></button></li>`;
    }).join(""));
    shown += next.length;
    if (shown < filtered.length) {
      $(".list").insertAdjacentHTML("beforeend", `<button class="more" type="button">Show more schools</button>`);
      $(".more").addEventListener("click", renderMore);
    }
  }
  $("#list").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-id]"); if (!b) return;
    openSchool(b.dataset.id);
  });

  // ---------- search with suggestions ----------
  function initSearch(form) {
    const input = form.querySelector("input"), box = form.querySelector(".suggest");
    let items = [], active = -1;
    const close = () => { box.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; };
    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      if (q.length < 2) return close();
      items = SCHOOLS.filter((s) => s.hay.includes(q))
        .sort((a, b) => (b.name.toLowerCase().startsWith(q)) - (a.name.toLowerCase().startsWith(q))).slice(0, 8);
      box.innerHTML = items.length ? items.map((s, i) => `<li role="option" id="sg${i}" data-id="${esc(s.id)}" aria-selected="false">${esc(s.name)}<span class="sub">${esc(s.city || "")}${s.city ? ", " : ""}${esc(s.county)} County</span></li>`).join("")
        : `<li role="option" aria-disabled="true">No school matches “${esc(input.value)}”. Try a town or district name.</li>`;
      box.hidden = false; input.setAttribute("aria-expanded", "true");
    });
    input.addEventListener("keydown", (e) => {
      if (box.hidden) return;
      const lis = [...box.querySelectorAll("li[data-id]")];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        active = (active + (e.key === "ArrowDown" ? 1 : -1) + lis.length) % lis.length;
        lis.forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
        input.setAttribute("aria-activedescendant", lis[active]?.id || "");
      } else if (e.key === "Escape") close();
    });
    box.addEventListener("mousedown", (e) => {
      const li = e.target.closest("li[data-id]"); if (!li) return;
      e.preventDefault(); close(); pick(li.dataset.id);
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = (box.querySelectorAll("li[data-id]")[Math.max(active, 0)] || {}).dataset?.id;
      close();
      if (id) pick(id);
      else { $("#fText").value = input.value; applyFilters(); $("#explore").scrollIntoView(); }
    });
    input.addEventListener("blur", () => setTimeout(close, 150));
  }
  function pick(id) {
    const s = SCHOOLS.find((x) => x.id === id);
    $("#explore").scrollIntoView({ behavior: REDUCED ? "auto" : "smooth" });
    if (s && s.lat !== null) emap.setView([s.lat, s.lon], 14);
    openSchool(id);
  }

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
    $("#dClose").focus();
    history.replaceState(null, "", `#school=${encodeURIComponent(id)}`);
    if (markers[id]) markers[id].openTooltip();
  }
  function detailHTML(s, r, f) {
    const isDistrict = r.group === "district";
    const n = byDistrictCount[s.soa] || 1;
    const link = LINK[r.label] || { text: r.label };
    const date = (d) => d ? new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : "—";
    const isPdf = r.label === "working_pdf";
    let h = "";
    if (isDistrict) h += `<div class="callout info">These numbers come from <b>${esc(s.district)}</b>’s report to the state and cover all ${n} of its schools, not just this one.</div>`;
    h += `<div class="facts">
      <div class="fact"><b>${date(r.testing_date)}</b><span>Testing completed (most recent posted)</span></div>
      <div class="fact"><b>${fmt(r.outlets_tested)}</b><span>Outlets tested</span></div>
      <div class="fact"><b style="color:${r.exceeded_count > 0 ? COLORS.ex : "inherit"}">${fmt(r.exceeded_count)}</b><span>Outlets over 15 ppb (reported by the district to NJDOE)</span></div>
      <div class="fact"><b>${date(r.submission_date)}</b><span>Report filed with the state</span></div>
    </div>`;
    if (r.soa_impossible)
      h += `<div class="callout warn">These numbers can’t both be right (for example, more outlets over the limit than outlets tested). We show them exactly as the state published them and leave them out of our totals.</div>`;
    if (r.soa_contradiction && r.exceeded_answer === "NO")
      h += `<div class="callout warn">This report answers <b>“No”</b> to “Any exceedances?” but also lists <b>${fmt(r.exceeded_count)}</b> outlet${r.exceeded_count === 1 ? "" : "s"} over 15 ppb.</div>`;
    else if (r.soa_contradiction)
      h += `<div class="callout warn">This report answers <b>“Yes”</b> to “Any exceedances?” but lists 0 outlets over 15 ppb.</div>`;
    h += `<div><h3>Results link</h3>
      <p class="status"><i class="dot ${["opens"].includes(link.group) ? "ok" : link.group === "unchecked" ? "na" : "ex"}" aria-hidden="true"></i>${esc(link.text)}</p>
      ${r.detail ? `<p class="small">${esc(r.detail)}</p>` : ""}
      ${r.link_url ? `<p><a class="btn" href="${esc(r.link_url)}" target="_blank" rel="noopener">${isPdf ? "View original PDF" : "Open the results link"}</a></p>
      <p class="small" style="word-break:break-all">${esc(r.link_url)}</p>` : ""}
    </div>`;
    h += `<div><h3>Fountain by fountain</h3><p class="small">Readings we extracted from the district’s own PDFs.</p>`;
    if (f.length) {
      h += `<div class="table-scroll"><table><thead><tr><th>Outlet</th><th>Result</th><th>Date</th><th>Source</th></tr></thead><tbody>` +
        f.map((o) => {
          const lc = leadClass(o.result_ppb, o.nondetect);
          const val = o.nondetect ? (o.qualifier || "not detected") : `${o.result_ppb} ppb`;
          return `<tr><td>${esc(o.outlet_location)}</td><td><span class="lead ${lc.c}">${esc(val)}</span><br><span class="small">${lc.t}</span></td>
            <td>${esc(o.sample_date || "")}${o.round === "retest" ? "<br><span class='small'>retest</span>" : ""}</td>
            <td><a href="${esc(o.source_url)}" target="_blank" rel="noopener">p. ${esc(o.source_page)}</a></td></tr>`;
        }).join("") + `</tbody></table></div>`;
    } else if (s.county === "Somerset") {
      h += `<p class="small">Fountain-level readings for this school aren’t extracted yet. Somerset County is in progress; see <a href="methods.html#stat-somerset">what we couldn’t extract</a>.</p>`;
    } else {
      h += `<p class="small">Fountain-level readings cover Somerset County only, for now. Use the results link above to see this district’s full results.</p>`;
    }
    h += `</div><p class="small">Results reflect the most recent posted test, not current water quality. Source: <a href="${esc(DATA.sources.soa)}">NJDOE 2024–25 Statement of Assurance data</a>. Link checked ${esc(DATA.stats.links_checked_et)}.</p>`;
    return h;
  }
  function closeDrawer() {
    drawer.classList.remove("open"); backdrop.classList.remove("open");
    setTimeout(() => { drawer.hidden = true; backdrop.hidden = true; }, REDUCED ? 0 : 300);
    history.replaceState(null, "", location.pathname);
    lastFocus?.focus?.();
  }
  $("#dClose").addEventListener("click", closeDrawer);
  backdrop.addEventListener("click", closeDrawer);
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !drawer.hidden) closeDrawer();
    if (e.key === "Tab" && !drawer.hidden) { // keep focus inside the open panel
      const f = [...drawer.querySelectorAll("a[href],button")];
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  function openFromHash() {
    const m = location.hash.match(/^#school=(.+)$/);
    if (m) openSchool(decodeURIComponent(m[1]));
  }

  // header border on scroll
  const top = $("#top");
  addEventListener("scroll", () => top.classList.toggle("scrolled", scrollY > 8), { passive: true });
})();
