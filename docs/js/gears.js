/* Methods page: five interlocking gears, one per pipeline step, turning in sync. */
(() => {
  const box = document.querySelector(".gearbox svg");
  if (!box) return;
  const NS = "http://www.w3.org/2000/svg";
  const M = 7.5;                       // module: pitch radius = M * teeth / 2
  const steps = [
    { t: 14, label: "Spreadsheet", fill: "#1B4079" },
    { t: 9, label: "Link check", fill: "#1D6D0D" },
    { t: 14, label: "District PDFs", fill: "#1B4079" },
    { t: 9, label: "Our table", fill: "#1D6D0D" },
    { t: 14, label: "The map", fill: "#1B4079" },
  ];
  const gearPath = (t) => {
    const r = M * t / 2, ro = r + M * 0.85, ri = r - M * 1.05, p = (2 * Math.PI) / t, pts = [];
    for (let k = 0; k < t; k++) {
      const c = k * p;
      [[ri, -0.5], [ri, -0.27], [ro, -0.15], [ro, 0.15], [ri, 0.27]].forEach(([rad, f]) => {
        const a = c + f * p; pts.push((rad * Math.cos(a)).toFixed(2) + "," + (rad * Math.sin(a)).toFixed(2));
      });
    }
    return "M" + pts.join("L") + "Z";
  };
  // centres along a line; each pair touches at pitch radius
  let x = M * steps[0].t / 2 + M + 6, phase = 0, frac = 0;
  const gears = steps.map((s, i) => {
    const r = M * s.t / 2, pitch = 360 / s.t;
    if (i > 0) {
      x += M * steps[i - 1].t / 2 + r;
      const f = ((0.5 - frac) % 1 + 1) % 1;      // tooth meets gap
      phase = 180 - f * pitch;
    }
    frac = ((((0 - phase) / pitch) % 1) + 1) % 1;
    const g = document.createElementNS(NS, "g");
    g.setAttribute("transform", `translate(${x.toFixed(1)} 92)`);
    const rot = document.createElementNS(NS, "g");
    rot.innerHTML = `<path d="${gearPath(s.t)}" fill="${s.fill}"/><circle r="${(r * 0.42).toFixed(1)}" fill="#EEF3FA"/>` +
      `<circle r="${(r * 0.16).toFixed(1)}" fill="${s.fill}"/>`;
    g.appendChild(rot);
    const label = document.createElementNS(NS, "text");
    label.setAttribute("y", i % 2 ? -(r + M + 14) : r + M + 26);
    label.setAttribute("x", 0);
    label.setAttribute("text-anchor", "middle");
    label.setAttribute("class", "gear-label");
    label.textContent = s.label;
    g.appendChild(label);
    box.appendChild(g);
    return { rot, phase, ratio: steps[0].t / s.t, dir: i % 2 ? -1 : 1 };
  });
  const W = x + M * steps[4].t / 2 + M + 6;
  box.setAttribute("viewBox", `0 0 ${W.toFixed(0)} 200`);
  let angle = 0;
  const draw = () => gears.forEach((g) => g.rot.setAttribute("transform", `rotate(${(g.phase + g.dir * angle * g.ratio).toFixed(2)})`));
  draw();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const fig = box.closest(".gearbox");
  let speed = 9, target = 9, last = performance.now(), visible = true;
  fig.addEventListener("mouseenter", () => { target = 60; });
  fig.addEventListener("mouseleave", () => { target = 9; });
  fig.addEventListener("focusin", () => { target = 60; });
  fig.addEventListener("focusout", () => { target = 9; });
  if ("IntersectionObserver" in window) new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(fig);
  const tick = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    speed += (target - speed) * Math.min(1, dt * 3);
    if (visible) { angle += speed * dt; draw(); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();
