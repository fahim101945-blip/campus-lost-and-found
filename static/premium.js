// Premium interface effects: intro, scroll reveal, tilting hero card,
// cursor glow and card spotlight. Pure front-end; no data is changed here.
(() => {
  const root = document.documentElement;
  const body = document.body;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(pointer: fine)").matches;

  root.classList.add("fx");
  // Dark is the default look; the Light/Dark button (from app.js) still works
  // and remembers the choice.
  // (app.js saves "light" on first load, so a separate flag marks the first visit.)
  let firstVisit = false;
  try { firstVisit = localStorage.getItem("campus-premium-theme") !== "1"; localStorage.setItem("campus-premium-theme", "1"); } catch {}
  const themeButton = document.querySelector("#theme");
  if (firstVisit && themeButton && !root.classList.contains("dark")) themeButton.click();

  // 1. Intro: a glowing box grows and opens into the page (once per visit).
  let seen = false;
  try { seen = sessionStorage.getItem("campus-intro") === "1"; sessionStorage.setItem("campus-intro", "1"); } catch { seen = true; }
  if (!calm && !seen) {
    const intro = document.createElement("div");
    intro.className = "intro";
    intro.setAttribute("aria-hidden", "true");
    const box = document.createElement("div");
    box.className = "intro-box";
    intro.append(box);
    body.append(intro);
    intro.addEventListener("animationend", (event) => { if (event.animationName === "introFade") intro.remove(); });
    setTimeout(() => intro.remove(), 2500);
  }

  // 2. Scroll reveal for sections.
  const reveal = document.querySelectorAll(".reveal");
  if (calm || !("IntersectionObserver" in window)) {
    reveal.forEach((node) => node.classList.add("in"));
  } else {
    const watcher = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) { entry.target.classList.add("in"); watcher.unobserve(entry.target); }
      }
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    reveal.forEach((node) => watcher.observe(node));
  }

  // 3. Header turns more solid after scrolling.
  const header = document.querySelector(".site-header");
  const onScroll = () => header.classList.toggle("scrolled", window.scrollY > 40);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // 4. The big hero box tilts and follows the mouse.
  const stage = document.querySelector(".hero-stage");
  const card = document.querySelector("#hero-card");
  const inner = card && card.querySelector(".tilt-inner");
  const background = document.querySelector(".hero-bg");
  let frame = 0;
  function tilt(event) {
    if (!inner || card.classList.contains("paused")) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const box = card.getBoundingClientRect();
      // Position of the mouse relative to the card centre, from -1 to 1.
      const dx = Math.max(-1, Math.min(1, (event.clientX - (box.left + box.width / 2)) / (box.width / 2)));
      const dy = Math.max(-1, Math.min(1, (event.clientY - (box.top + box.height / 2)) / (box.height / 2)));
      card.classList.add("tilting");
      inner.style.setProperty("--ry", (dx * 7).toFixed(2) + "deg");
      inner.style.setProperty("--rx", (-dy * 5).toFixed(2) + "deg");
      inner.style.setProperty("--tx", (dx * 14).toFixed(1) + "px");
      inner.style.setProperty("--ty", (dy * 10).toFixed(1) + "px");
      inner.style.setProperty("--mx", ((event.clientX - box.left) / box.width * 100).toFixed(1) + "%");
      inner.style.setProperty("--my", ((event.clientY - box.top) / box.height * 100).toFixed(1) + "%");
      if (background) {
        background.style.setProperty("--bgx", (-dx * 12).toFixed(1) + "px");
        background.style.setProperty("--bgy", (-dy * 8).toFixed(1) + "px");
      }
    });
  }
  function settle() {
    if (!inner) return;
    card.classList.remove("tilting");
    for (const name of ["--rx", "--ry", "--tx", "--ty"]) inner.style.removeProperty(name);
    if (background) { background.style.removeProperty("--bgx"); background.style.removeProperty("--bgy"); }
  }
  if (!calm && finePointer && stage) {
    stage.addEventListener("pointermove", tilt);
    stage.addEventListener("pointerleave", settle);
  }

  // 5. Soft gold glow follows the cursor, and cards light up under it.
  const glow = document.querySelector(".glow-cursor");
  if (!calm && finePointer && glow) {
    window.addEventListener("pointermove", (event) => {
      body.classList.add("has-pointer");
      glow.style.setProperty("--cx", event.clientX + "px");
      glow.style.setProperty("--cy", event.clientY + "px");
      const target = event.target.closest && event.target.closest(".item-card, .metric, .panel");
      if (target) {
        const box = target.getBoundingClientRect();
        target.style.setProperty("--x", (event.clientX - box.left) + "px");
        target.style.setProperty("--y", (event.clientY - box.top) + "px");
      }
    }, { passive: true });
    document.addEventListener("pointerleave", () => body.classList.remove("has-pointer"));
  }

  // 6. Hero search box sends the text to the main board search.
  const heroSearch = document.querySelector("#hero-search");
  if (heroSearch) {
    heroSearch.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = document.querySelector("#hero-query").value.trim();
      const board = document.querySelector("#search-form");
      document.querySelector("#query").value = text;
      document.querySelector("#reports").scrollIntoView({ behavior: calm ? "auto" : "smooth" });
      if (board.requestSubmit) board.requestSubmit(); else board.dispatchEvent(new Event("submit", { cancelable: true }));
    });
  }

  // 7. Live numbers on the floating glass chips.
  fetch("/api/overview", { headers: { Accept: "application/json" } })
    .then((reply) => (reply.ok ? reply.json() : null))
    .then((data) => {
      if (!data) return;
      const found = document.querySelector("#chip-found");
      const returned = document.querySelector("#chip-returned");
      if (found) found.textContent = String(data.found ?? "–");
      if (returned) returned.textContent = String(data.returned ?? "–");
    })
    .catch(() => {});

  // 8. Animated analytics: bars fill up, numbers count up, 3D columns grow.
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  function whenVisible(node, run) {
    if (calm || !("IntersectionObserver" in window)) { run(); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { io.disconnect(); run(); }
    }, { threshold: 0.25 });
    io.observe(node);
  }
  function tween(ms, step) {
    if (calm) { step(1); return; }
    const start = performance.now();
    const tick = (now) => { const t = Math.min(1, (now - start) / ms); step(ease(t)); if (t < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  function countUp(node, target, suffix = "") {
    tween(1300, (k) => { node.textContent = Math.round(target * k) + suffix; });
  }
  function enhanceBars(scope) {
    scope.querySelectorAll(".analytic-line").forEach((line) => {
      if (line.dataset.fx) return;
      line.dataset.fx = "1";
      const bar = line.querySelector("progress");
      if (!bar) return;
      const target = Number(bar.value), max = Number(bar.max) || 1;
      const pct = document.createElement("b");
      pct.className = "pct";
      pct.textContent = "0%";
      line.append(pct);
      bar.value = 0;
      whenVisible(line, () => tween(1400, (k) => {
        bar.value = target * k;
        pct.textContent = Math.round((target / max) * 100 * k) + "%";
      }));
    });
    scope.querySelectorAll("canvas").forEach((canvas) => {
      if (canvas.dataset.fx) return;
      canvas.dataset.fx = "1";
      canvas.classList.add("spin-in");
      whenVisible(canvas, () => canvas.classList.add("in"));
    });
  }
  function enhanceMetrics() {
    document.querySelectorAll("#metrics .metric strong").forEach((strong) => {
      if (strong.dataset.fx) return;
      const target = parseInt(strong.textContent, 10);
      if (Number.isNaN(target)) return;
      strong.textContent = "0";
      strong.dataset.fx = String(target);
      whenVisible(strong, () => countUp(strong, target));
    });
  }
  const watch = (selector, fn) => {
    const node = document.querySelector(selector);
    if (!node) return;
    new MutationObserver(() => fn(node)).observe(node, { childList: true, subtree: true });
    fn(node);
  };
  watch("#analytics-chart", enhanceBars);
  watch("#advanced-analytics", enhanceBars);
  watch("#metrics", enhanceMetrics);

  // 3D columns (reports by category) and location rows, like a live ops board.
  const panel = document.querySelector("#analytics");
  const chart = document.querySelector("#analytics-chart");
  if (panel && chart) {
    const board = document.createElement("div");
    board.className = "ops-board";
    board.innerHTML = '<div class="ops-card"><div class="ops-head"><span>Reports by category</span><span class="live"><i></i>live data</span></div><div class="bars3d" aria-label="Reports by category"></div></div>' +
      '<div class="ops-card"><div class="ops-head"><span>Where items turn up</span><span class="muted-note">share of all reports</span></div><div class="places"></div></div>';
    chart.after(board);
    const columns = board.querySelector(".bars3d");
    const places = board.querySelector(".places");
    async function drawBoard() {
      try {
        const [stats, reports] = await Promise.all([
          fetch("/api/ultimate/analytics").then((r) => r.json()),
          fetch("/api/reports").then((r) => r.json()),
        ]);
        const cats = stats.categories || [];
        const top = Math.max(1, ...cats.map((c) => c.total));
        columns.replaceChildren(...cats.map((c) => {
          const col = document.createElement("div");
          col.className = "col3d" + (c.total === top ? " peak" : "");
          col.style.setProperty("--h", (18 + (c.total / top) * 82).toFixed(1));
          col.setAttribute("role", "img");
          col.setAttribute("aria-label", `${c.category}: ${c.total}`);
          const value = document.createElement("span"); value.className = "v"; value.textContent = c.total;
          const block = document.createElement("div"); block.className = "block";
          const name = document.createElement("span"); name.className = "n"; name.textContent = c.category;
          col.append(value, block, name);
          return col;
        }));
        whenVisible(columns, () => columns.classList.add("grow"));
        const counts = {};
        for (const r of reports) counts[r.location] = (counts[r.location] || 0) + 1;
        const total = reports.length || 1;
        const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
        places.replaceChildren(...rows.map(([where, n]) => {
          const row = document.createElement("div"); row.className = "place-row";
          const label = document.createElement("span"); label.className = "where"; label.textContent = where;
          const sub = document.createElement("small"); sub.textContent = n === 1 ? "1 report" : `${n} reports`;
          label.append(sub);
          const track = document.createElement("div"); track.className = "track";
          const fill = document.createElement("div"); fill.className = "fill";
          track.append(fill);
          const pct = document.createElement("b"); pct.textContent = "0%";
          row.append(label, track, pct);
          const share = Math.round((n / total) * 100);
          whenVisible(row, () => tween(1400, (k) => { fill.style.width = (share * k) + "%"; pct.textContent = Math.round(share * k) + "%"; }));
          return row;
        }));
      } catch { board.hidden = true; }
    }
    drawBoard();
    const metricsNode = document.querySelector("#metrics");
    if (metricsNode) new MutationObserver(() => { clearTimeout(drawBoard.t); drawBoard.t = setTimeout(drawBoard, 400); }).observe(metricsNode, { childList: true });
  }

  // Count up the floating hero chips too.
  ["#chip-found", "#chip-returned"].forEach((id) => {
    const chip = document.querySelector(id);
    if (!chip) return;
    new MutationObserver((_, obs) => {
      const n = parseInt(chip.textContent, 10);
      if (Number.isNaN(n)) return;
      obs.disconnect();
      countUp(chip, n);
    }).observe(chip, { childList: true });
  });
})();
