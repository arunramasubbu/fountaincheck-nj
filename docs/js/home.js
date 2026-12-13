/* Homepage: live stats, fountain spray animation, school search. */
(() => {
  "use strict";
  const $ = (s, el = document) => el.querySelector(s);
  const { RM, esc } = window.FC;

  // ---------- stats (small file; numbers come only from the pipeline) ----------
  fetch("data/stats.json").then((r) => r.json()).then((st) => {
    FC.fillStats(st);
    FC.countUp(st);
    if (st.somerset_fountains !== null && st.somerset_fountains !== undefined)
      $("#somersetMeta").textContent = `${FC.fmt(st.somerset_fountains)} readings from ${st.somerset_districts_extracted} of ${st.somerset_districts_total} Somerset districts`;
  }).catch(() => { document.querySelectorAll("[data-needs]").forEach((t) => { t.hidden = true; }); });

  // ---------- fountain spray (canvas particles) ----------
  const hero = $("#hero"), canvas = $("#spray");
  if (!RM && canvas && canvas.getContext) {
    const ctx = canvas.getContext("2d");
    const nozzleEl = $("#nozzle"), basinEl = $("#basinTarget");
    let W = 0, H = 0, dpr = 1, nx = 0, ny = 0, bx = 0, by = 0, k = 1;
    const P = []; const MAX = 650;
    let t0 = null, last = 0, running = false, visible = true, acc = 0;

    function measure() {
      const hr = hero.getBoundingClientRect();
      dpr = Math.min(2, devicePixelRatio || 1);
      W = hr.width; H = hr.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = nozzleEl.getBoundingClientRect(), b = basinEl.getBoundingClientRect();
      nx = n.left + n.width / 2 - hr.left; ny = n.top + n.height / 2 - hr.top;
      bx = b.left + b.width / 2 - hr.left; by = b.top + b.height / 2 - hr.top;
      k = Math.max(0.55, Math.min(1.3, H / 820));
    }

    const G = () => 1500 * k;
    function spawnBurst() {
      const a = (-168 + Math.random() * 98) * Math.PI / 180;   // up and mostly toward the headline
      const sp = (520 + Math.random() * 560) * k;
      P.push({ x: nx, y: ny, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: (1.4 + Math.random() * 2.4) * Math.sqrt(k), life: 1, kind: Math.random() < .25 ? 1 : 0, mode: 0 });
    }
    function spawnStream() {
      // a gentle bubbler arc that lands in the basin
      const g = G(), apex = 70 * k * (0.95 + Math.random() * 0.1);
      const vy = -Math.sqrt(2 * g * apex), dy = by - ny;
      const T = (-vy + Math.sqrt(vy * vy + 2 * g * dy)) / g;
      const vx = (bx - nx) / T * (0.97 + Math.random() * 0.06);
      P.push({ x: nx, y: ny, vx, vy, r: (1.6 + Math.random() * 1.2) * Math.sqrt(k), life: 1, kind: Math.random() < .3 ? 1 : 0, mode: 1 });
    }

    function step(now) {
      if (!running) return;
      if (t0 === null) { t0 = now; last = now; }
      const dt = Math.min(1 / 30, (now - last) / 1000); last = now;
      const t = (now - t0) / 1000, g = G();

      // emit
      let rate = 0, burst = false;
      if (t > 0.35 && t < 1.7) { rate = 340; burst = true; }
      else if (t >= 1.5) rate = 42;
      acc += rate * dt;
      while (acc >= 1 && P.length < MAX) { acc -= 1; burst ? spawnBurst() : spawnStream(); }
      if (acc > 5) acc = 0;

      // move
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i];
        p.vy += g * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.mode === 1) {
          if (p.vy > 0 && p.y >= by) P.splice(i, 1);
        } else {
          if (p.y >= H - 4 && p.vy > 0) {
            if (p.mode === 0 && P.length < MAX - 2) {
              for (let j = 0; j < 2; j++) P.push({ x: p.x, y: H - 5, vx: (Math.random() - .5) * 140 * k, vy: -Math.abs(p.vy) * (0.12 + Math.random() * 0.12), r: p.r * 0.55, life: .8, kind: p.kind, mode: 2 });
            }
            P.splice(i, 1); continue;
          }
          if (p.x < -30 || p.x > W + 30) { P.splice(i, 1); continue; }
          p.life -= dt * (p.mode === 2 ? 1.4 : 0.28);
          if (p.life <= 0) P.splice(i, 1);
        }
      }

      // draw (two batched paths: deep blue + light highlight)
      ctx.clearRect(0, 0, W, H);
      for (const kind of [0, 1]) {
        ctx.beginPath();
        let alpha = 0, n = 0;
        for (const p of P) {
          if (p.kind !== kind) continue;
          ctx.moveTo(p.x + p.r, p.y); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          alpha += Math.max(0, Math.min(1, p.life)); n++;
        }
        ctx.fillStyle = kind ? "rgba(120,168,228,0.9)" : `rgba(27,64,121,${n ? (0.25 + 0.55 * alpha / n).toFixed(2) : 0})`;
        ctx.fill();
      }
      requestAnimationFrame(step);
    }

    function setRunning(on) {
      if (on === running) return;
      running = on;
      if (on) { last = performance.now(); if (t0 !== null) t0 += 0; requestAnimationFrame((n) => { last = n; step(n); }); }
    }
    measure();
    addEventListener("resize", () => { measure(); });
    // pause when the hero is off-screen or the tab is hidden
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; setRunning(visible && !document.hidden); }).observe(hero);
    document.addEventListener("visibilitychange", () => setRunning(visible && !document.hidden));
    // fonts can shift the layout: re-measure once they're ready
    document.fonts?.ready.then(measure);
  }

  // ---------- search (school list loads on first use) ----------
  const form = $("#heroSearchForm"), input = $("#heroSearch"), box = $("#heroSuggest");
  let SCHOOLS = null, loading = null, items = [], active = -1;
  function load() {
    if (loading) return loading;
    loading = fetch("data/site.json").then((r) => r.json()).then((d) => {
      SCHOOLS = d.pins.map(([id, name, city, county, , , soa]) => {
        const dn = soa && d.soa[soa] ? d.soa[soa].name : "";
        return { id, name, city, county, hay: `${name} ${city} ${dn} ${county}`.toLowerCase() };
      });
    });
    return loading;
  }
  input.addEventListener("focus", load, { once: true });
  const close = () => { box.hidden = true; input.setAttribute("aria-expanded", "false"); active = -1; };
  const go = (url) => {
    if (!RM) { try { sessionStorage.setItem("fc-wipe", "1"); } catch (_) { /* ignore */ } document.querySelector(".wipe")?.classList.add("go"); }
    setTimeout(() => { location.href = url; }, RM ? 0 : 400);
  };
  input.addEventListener("input", async () => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) return close();
    if (!SCHOOLS) { box.innerHTML = `<li aria-disabled="true">Loading schools…</li>`; box.hidden = false; await load(); }
    items = SCHOOLS.filter((s) => s.hay.includes(q))
      .sort((a, b) => (b.name.toLowerCase().startsWith(q)) - (a.name.toLowerCase().startsWith(q))).slice(0, 8);
    box.innerHTML = items.length
      ? items.map((s, i) => `<li role="option" id="sg${i}" data-id="${esc(s.id)}" aria-selected="false">${esc(s.name)}<span class="sub">${esc(s.city || "")}${s.city ? ", " : ""}${esc(s.county)} County</span></li>`).join("")
      : `<li role="option" aria-disabled="true">No school matches “${esc(input.value)}”. Try a town or district name.</li>`;
    box.hidden = false; input.setAttribute("aria-expanded", "true");
  });
  input.addEventListener("keydown", (e) => {
    if (box.hidden) return;
    const lis = [...box.querySelectorAll("li[data-id]")];
    if (!lis.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + lis.length) % lis.length;
      lis.forEach((li, i) => li.setAttribute("aria-selected", String(i === active)));
      input.setAttribute("aria-activedescendant", lis[active].id);
    } else if (e.key === "Escape") close();
  });
  box.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-id]"); if (!li) return;
    e.preventDefault(); close(); go(`map.html#school=${encodeURIComponent(li.dataset.id)}`);
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const li = box.querySelectorAll("li[data-id]")[Math.max(active, 0)];
    close();
    if (li && !box.hidden) go(`map.html#school=${encodeURIComponent(li.dataset.id)}`);
    else if (li) go(`map.html#school=${encodeURIComponent(li.dataset.id)}`);
    else if (input.value.trim()) go(`map.html?q=${encodeURIComponent(input.value.trim())}`);
  });
  input.addEventListener("blur", () => setTimeout(close, 150));
})();
