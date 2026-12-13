/* FountainCheck NJ — shared behaviour for every page:
   current-page nav highlight, mobile slide-out menu, smooth scrolling (Lenis),
   blue wave page transitions, scroll-linked word reveal, button press feedback. */
(() => {
  "use strict";
  const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  window.FC = window.FC || {};
  FC.RM = RM;

  // ---- highlight the current page in both menus ----
  const file = location.pathname.split("/").pop() || "index.html";
  $$(".nav a, .sheet a").forEach((a) => {
    const href = a.getAttribute("href");
    if ((href === "./" ? "index.html" : href) === file) a.setAttribute("aria-current", "page");
  });

  // ---- header border once scrolled ----
  const top = $("#top");
  const onScrollHeader = () => top && top.classList.toggle("scrolled", scrollY > 8);
  addEventListener("scroll", onScrollHeader, { passive: true }); onScrollHeader();

  // ---- smooth scrolling (off for reduced motion) ----
  if (!RM && window.Lenis) {
    const lenis = new Lenis({ lerp: 0.11, smoothWheel: true, wheelMultiplier: 0.95 });
    const raf = (t) => { lenis.raf(t); requestAnimationFrame(raf); };
    requestAnimationFrame(raf);
    FC.lenis = lenis;
    // in-page anchor links glide too
    document.addEventListener("click", (e) => {
      const a = e.target.closest('a[href^="#"]');
      if (!a || a.getAttribute("href").length < 2) return;
      const t = document.getElementById(a.getAttribute("href").slice(1));
      if (!t) return;
      e.preventDefault(); lenis.scrollTo(t, { offset: -80 });
    });
  }

  // ---- mobile slide-out menu ----
  const sheet = $("#sheet"), sheetBg = $(".sheet-backdrop"), menuBtn = $(".menu-btn");
  function openSheet() {
    sheet.hidden = false; sheetBg.hidden = false;
    requestAnimationFrame(() => { sheet.classList.add("open"); sheetBg.classList.add("open"); });
    menuBtn.setAttribute("aria-expanded", "true");
    FC.lenis?.stop();
    $("a", sheet)?.focus();
  }
  function closeSheet() {
    sheet.classList.remove("open"); sheetBg.classList.remove("open");
    menuBtn.setAttribute("aria-expanded", "false");
    FC.lenis?.start();
    setTimeout(() => { sheet.hidden = true; sheetBg.hidden = true; }, RM ? 0 : 380);
    menuBtn.focus();
  }
  if (sheet && menuBtn) {
    menuBtn.addEventListener("click", openSheet);
    $(".close", sheet).addEventListener("click", closeSheet);
    sheetBg.addEventListener("click", closeSheet);
    addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });
  }

  // ---- page transition: blue wave wipe between our own pages ----
  const wipe = $(".wipe");
  document.addEventListener("click", (e) => {
    if (RM || !wipe || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest("a[href]");
    if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin) return;
    if (url.pathname === location.pathname) return;          // same page (hash links etc.)
    if (!/(\/|\.html)$/.test(url.pathname)) return;           // CSV downloads, images
    e.preventDefault();
    try { sessionStorage.setItem("fc-wipe", "1"); } catch (_) { /* private mode */ }
    wipe.classList.add("go");
    setTimeout(() => { location.href = a.href; }, 400);
  });
  addEventListener("pageshow", (e) => { if (e.persisted && wipe) wipe.classList.remove("go"); });

  // ---- bouncy press feedback (also for touch, where :active is flaky) ----
  document.addEventListener("pointerdown", (e) => {
    const b = e.target.closest(".btn"); if (!b) return;
    b.classList.add("pressed");
    const up = () => { b.classList.remove("pressed"); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
    addEventListener("pointerup", up); addEventListener("pointercancel", up);
  });

  // ---- scroll-linked word reveal ----
  function splitWords(el) {
    const words = [];
    const walk = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
            const s = document.createElement("span"); s.className = "w"; s.textContent = part;
            frag.appendChild(s); words.push(s);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1) walk(n);
      });
    };
    walk(el);
    return words;
  }
  FC.initReveal = function initReveal(root = document) {
    if (RM) return;
    const items = $$("[data-reveal]", root).filter((el) => !el._words).map((el) => {
      el._words = splitWords(el); el.classList.add("reveal"); return el;
    });
    if (!items.length) return;
    let ticking = false;
    const update = () => {
      ticking = false;
      const vh = innerHeight;
      items.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.bottom < -50 || r.top > vh + 50) return;
        const start = vh * 0.88, end = vh * 0.38;
        const p = Math.min(1, Math.max(0, (start - r.top) / (start - end + r.height * 0.5)));
        const n = el._words.length, band = 5;
        el._words.forEach((w, i) => {
          const o = Math.min(1, Math.max(0, (p * (n + band) - i) / band));
          const v = (0.18 + 0.82 * o).toFixed(2);
          if (w._v !== v) { w.style.setProperty("--o", v); w._v = v; }
        });
      });
    };
    const req = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
    addEventListener("scroll", req, { passive: true });
    addEventListener("resize", req);
    update();
  };
  FC.initReveal();
  // section contents slide in once (not the hero, not the map page)
  if (!RM && "IntersectionObserver" in window && !document.getElementById("exploreMap")) {
    const secs = $$("main section:not(.hero) > .wrap").filter((w) => w.getBoundingClientRect().top > innerHeight);
    const so = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("in"); so.unobserve(e.target); }
    }), { threshold: 0.08 });
    secs.forEach((w) => { w.classList.add("pre"); so.observe(w); });
  }
  // green marker sweeps in once the phrase is on screen
  const hls = $$(".hl, .wavy, .deco");
  if (hls.length && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("on"); io.unobserve(e.target); } }), { threshold: 0.8 });
    hls.forEach((h) => io.observe(h));
  } else hls.forEach((h) => h.classList.add("on"));

  // ---- shared formatting helpers ----
  FC.fmt = (n, d = 0) => (n === null || n === undefined || Number.isNaN(n)) ? "—"
    : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
  FC.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  FC.fmtET = (iso) => iso ? new Date(iso.replace(/Z$/, ":00Z")).toLocaleString("en-US", { timeZone: "America/New_York",
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) + " ET" : null;
  // Fill [data-stat] elements; tiles whose number isn't computed are hidden, never dashed
  FC.fillStats = (st) => {
    st.links_checked_et = FC.fmtET(st.links_checked_utc);
    $$("[data-stat]").forEach((el) => {
      const v = st[el.dataset.stat];
      if (v === null || v === undefined) { const t = el.closest("[data-needs]"); if (t) t.hidden = true; return; }
      el.textContent = typeof v === "number" ? FC.fmt(v) : v;
    });
    $$("[data-needs]").forEach((t) => {
      if (t.dataset.needs.split(" ").some((k) => st[k] === null || st[k] === undefined)) t.hidden = true;
    });
  };
  // Count up numbers when they scroll into view
  FC.countUp = (st) => {
    const els = $$("[data-count]");
    const run = (el) => {
      const v = st[el.dataset.count], dec = +(el.dataset.decimals || 0);
      if (v === null || v === undefined) return;
      if (RM) { el.textContent = FC.fmt(v, dec); return; }
      const t0 = performance.now(), dur = 1400;
      const step = (t) => {
        const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
        el.textContent = FC.fmt(v * e, dec);
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    if (!("IntersectionObserver" in window)) return els.forEach(run);
    const io = new IntersectionObserver((ents) => ents.forEach((en) => {
      if (en.isIntersecting) { run(en.target); io.unobserve(en.target); }
    }), { threshold: 0.4 });
    els.forEach((el) => io.observe(el));
  };
})();
