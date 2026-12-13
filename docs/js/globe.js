/* Where we're going: zoom out from Somerset County to the whole Earth, then turn slowly. */
(() => {
  const cv = document.getElementById("globe");
  if (!cv || !window.d3 || !d3.geoOrthographic) return;
  const cap = document.getElementById("globe-cap");
  const ctx = cv.getContext("2d");
  const RM = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const SOM = [-74.62, 40.56];
  const proj = d3.geoOrthographic().clipAngle(90).precision(0.4);
  const path = d3.geoPath(proj, ctx);
  const grat = d3.geoGraticule10();
  let land, nj, som, size = 0, R = 0;

  const resize = () => {
    const w = cv.clientWidth, dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = w * dpr; cv.height = w * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    size = w; R = w / 2 - 6;
    proj.translate([w / 2, w / 2]);
  };

  const draw = (k, lon, lat) => {
    proj.scale(R * k).rotate([-lon, -lat]);
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath(); ctx.arc(size / 2, size / 2, Math.min(R * k, size), 0, 2 * Math.PI); ctx.clip();
    ctx.fillStyle = "#EAF4E6"; ctx.fillRect(0, 0, size, size);
    ctx.globalAlpha = Math.max(0, Math.min(1, (9 - k) / 6));                        // ocean fades in as we zoom out
    ctx.fillStyle = "#1B4079"; ctx.fillRect(0, 0, size, size);
    ctx.beginPath(); path(grat); ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.beginPath(); path(land); ctx.fillStyle = "#EAF4E6"; ctx.fill();
    ctx.beginPath(); path(nj); ctx.fillStyle = "#9db6dc"; ctx.fill();
    ctx.strokeStyle = "#0e2347"; ctx.lineWidth = Math.min(2, 0.6 + k / 30); ctx.stroke();
    ctx.beginPath(); path(som); ctx.fillStyle = "#1D6D0D"; ctx.fill();
    const p = proj(SOM);                                                         // Somerset marker
    if (p && d3.geoDistance(SOM, [lon, lat]) < Math.PI / 2) {
      ctx.beginPath(); ctx.arc(p[0], p[1], 5, 0, 2 * Math.PI);
      ctx.fillStyle = "#c8102e"; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#EEF3FA"; ctx.stroke();
    }
    ctx.restore();
    ctx.beginPath(); ctx.arc(size / 2, size / 2, Math.min(R * k, size * 2), 0, 2 * Math.PI);
    ctx.strokeStyle = "#0e2347"; ctx.lineWidth = 1.5; ctx.stroke();
  };

  const setCap = (t) => { if (cap && cap.textContent !== t) cap.textContent = t; };

  fetch("data/globe.json").then((r) => r.json()).then((g) => {
    [land, nj, som] = g.features;
    resize();
    const K0 = 42, ZOOM = 4200, HOLD = 700;
    if (RM) { draw(1, SOM[0] + 40, 25); setCap("Earth, with New Jersey and Somerset County marked"); return; }
    let t0 = null, lon = SOM[0], visible = true, last = 0;
    if ("IntersectionObserver" in window) new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(cv);
    const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
    const frame = (now) => {
      if (t0 === null) { t0 = now; last = now; }
      const dt = (now - last) / 1000; last = now;
      const t = now - t0;
      if (t < HOLD + ZOOM) {
        const x = ease(Math.max(0, t - HOLD) / ZOOM);
        const k = Math.exp(Math.log(K0) * (1 - x));                              // smooth log zoom
        const xr = Math.pow(x, 3);                                               // keep NJ centred until zoomed out
        const lat = SOM[1] + (25 - SOM[1]) * xr;
        lon = SOM[0] + 40 * xr;
        draw(k, lon, lat);
        setCap(k > 14 ? "Somerset County, New Jersey" : k > 1.6 ? "New Jersey" : "Earth");
      } else if (visible) {
        lon += dt * 6;                                                           // slow turn
        draw(1, lon, 25);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(resize, 150); });
  }).catch(() => { setCap("The globe could not load. The page text below is complete without it."); });
})();
