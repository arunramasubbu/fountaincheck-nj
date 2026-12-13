/* Where we're going: stats + roadmap milestones light up as you scroll */
(() => {
  fetch("data/stats.json").then((r) => r.json()).then((s) => window.FC && FC.fillStats && FC.fillStats(s)).catch(() => {});
  const items = document.querySelectorAll(".roadmap li");
  const rm = document.querySelector(".roadmap");
  if (!items.length) return;
  if (!("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    items.forEach((li) => li.classList.add("lit")); rm.classList.add("drawn"); return;
  }
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("lit"); io.unobserve(e.target); }
  }), { threshold: 0.6, rootMargin: "0px 0px -15% 0px" });
  items.forEach((li) => io.observe(li));
  const fill = () => {
    const r = rm.getBoundingClientRect(), vh = window.innerHeight;
    const p = Math.max(0, Math.min(1, (vh * 0.75 - r.top) / r.height));
    rm.style.setProperty("--fill", p.toFixed(3));
  };
  fill(); window.addEventListener("scroll", fill, { passive: true });
})();
