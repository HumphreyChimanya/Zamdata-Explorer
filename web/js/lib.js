// Shared helpers: fetching, DOM building, formatting, charts.

// Chart palette. Charts are neutral greys with one copper series that leads.
// accent = the series or bar that matters, ink2/slate/verdigris = neutral steps,
// mist = reference lines, red/amber = rejected and flagged.
export const C = {
  ink: "#171717", ink2: "#525252", ink3: "#737373", rule: "#EFEFED",
  accent: "#B5561F", malachite: "#B5561F", copper: "#B5561F",
  slate: "#A3A3A3", verdigris: "#D4D4D2", mist: "#BDBDBA",
  red: "#C2412D", amber: "#C8960C",
};
export const MONO = '"Plex Mono", "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';

export const INDICATOR_LABEL = {
  cpi_annual: "Annual inflation", cpi_food_annual: "Food inflation", cpi_nonfood_annual: "Non-food inflation",
  cpi_monthly: "Monthly inflation", exports: "Exports", imports: "Imports", trade_balance: "Trade balance",
};

// ---- data ----------------------------------------------------------------------
const cache = new Map();
const wait = ms => new Promise(r => setTimeout(r, ms));
// Hosts on free plans sleep when idle. While the server starts, requests fail or return an
// HTML holding page instead of JSON, so reads are retried for about a minute.
const RETRY_DELAYS = [1000, 2000, 4000, 6000, 8000, 10000, 12000, 15000];
let onRetry = null;
/** Called with the attempt number whenever a read is being retried. */
export const setRetryListener = fn => { onRetry = fn; };

async function fetchJSON(url, opts, retry) {
  for (let attempt = 0; ; attempt++) {
    let err;
    try {
      const res = await fetch(url, opts);
      const isJSON = (res.headers.get("content-type") || "").includes("application/json");
      if (res.ok && isJSON) return await res.json();
      const body = isJSON ? await res.json().catch(() => ({})) : {};
      err = new Error(body.detail?.toString?.() || `${url} returned ${res.status}${isJSON ? "" : " (server not ready)"}`);
      // 4xx with a JSON body is a real answer (bad claim, unknown indicator): don't retry it
      if (isJSON && res.status < 500) throw Object.assign(err, { final: true });
    } catch (e) {
      if (e.final) throw e;
      err = err || e; // network error: server asleep or restarting
    }
    if (!retry || attempt >= RETRY_DELAYS.length) throw err;
    onRetry?.(attempt + 1);
    await wait(RETRY_DELAYS[attempt]);
  }
}

export async function getJSON(url, opts) {
  const cacheable = !opts || !opts.method || opts.method === "GET";
  if (cacheable && cache.has(url)) return cache.get(url);
  const p = fetchJSON(url, opts, cacheable);
  if (cacheable) { cache.set(url, p); p.catch(() => cache.delete(url)); }
  return p;
}

export function qs(params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v == null || v === "") continue;
    for (const x of Array.isArray(v) ? v : [v]) u.append(k, x);
  }
  return u.toString();
}

// ---- DOM ------------------------------------------------------------------------
export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "value" || k === "checked" || k === "selected") n[k] = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) if (c != null && c !== false) n.append(c instanceof Node ? c : document.createTextNode(c));
  return n;
}

export const svgEl = (tag, attrs = {}) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
};

const ICON_PATHS = {
  download: "M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14",
  arrow: "M5 12h14m0 0l-5-5m5 5l-5 5",
};
/** Small stroked icon (download, arrow). */
export function icon(name) {
  const svg = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: "icon" });
  svg.append(svgEl("path", { d: ICON_PATHS[name] }));
  return svg;
}

/** Link styled as a quiet button that leads to another page. */
export const pageLink = (href, label) => el("a", { class: "btn", href }, label, icon("arrow"));

// ---- formatting ---------------------------------------------------------------------
const dateOf = p => { const [y, m] = p.split("-").map(Number); return new Date(y, m - 1, 1); };
export const monthShort = p => dateOf(p).toLocaleString("en-GB", { month: "short", year: "numeric" });
export const monthLong = p => dateOf(p).toLocaleString("en-GB", { month: "long", year: "numeric" });
export const monthName = p => dateOf(p).toLocaleString("en-GB", { month: "long" });
export const fmtValue = (v, unit) => v == null ? "–" : unit === "percent" ? `${v.toFixed(1)}%` : `K${v.toFixed(1)} bn`;
export const fmtPts = d => `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(d).toFixed(1)} pts`;
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const source = s => s ? `${s.document}, p. ${s.page}` : "";

export function changeCell(diff, { goodWhenUp = false, unit = "pts" } = {}) {
  if (diff == null || Number.isNaN(diff)) return el("span", { class: "flat" }, "–");
  const d = +diff.toFixed(1);
  if (d === 0) return el("span", { class: "flat" }, "No change");
  const good = goodWhenUp ? d > 0 : d < 0;
  return el("span", { class: good ? "good" : "bad" }, `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} ${unit}`);
}

// Sequential copper scale for "higher is worse" values (inflation).
const SCALE = ["#F8EDE5", "#F0D3BF", "#E2AD8B", "#CF8458", "#B5561F", "#86390F"];
export function heatColor(v, min, max) {
  if (v == null) return { bg: "#F2F2F0", fg: C.ink3 };
  const t = max === min ? 0.5 : (v - min) / (max - min);
  const i = Math.min(SCALE.length - 1, Math.max(0, Math.floor(t * SCALE.length)));
  return { bg: SCALE[i], fg: i >= 3 ? "#fff" : C.ink };
}
export const HEAT_SCALE = SCALE;

// ---- charts -------------------------------------------------------------------------
const live = new Set();

export function setupCharts() {
  const d = Chart.defaults;
  d.font.family = '"Plex", "IBM Plex Sans", system-ui, sans-serif';
  d.font.size = 12;
  d.color = C.ink3;
  d.borderColor = C.rule;
  d.scale.grid.color = C.rule;
  d.scale.border.display = false;
  d.scale.ticks.padding = 8;
  d.scale.ticks.font = { family: MONO, size: 11 };
  // Numbers in mono, names and months in the interface face
  Chart.defaults.scales.category.ticks.font = { family: d.font.family, size: 12 };
  d.maintainAspectRatio = false;
  d.animation.duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 400;
  d.animation.easing = "easeOutQuart";
  d.plugins.legend.align = "end";
  d.plugins.legend.labels.usePointStyle = true;
  d.plugins.legend.labels.pointStyle = "circle";
  d.plugins.legend.labels.boxWidth = 7;
  d.plugins.legend.labels.boxHeight = 7;
  d.plugins.legend.labels.padding = 16;
  d.plugins.legend.labels.color = C.ink2;
  d.plugins.tooltip.backgroundColor = C.ink;
  d.plugins.tooltip.bodyFont = { family: MONO, size: 12 };
  d.plugins.tooltip.footerFont = { family: MONO, size: 11, weight: "400" };
  d.plugins.tooltip.footerColor = "#BDBDBA";
  d.plugins.tooltip.padding = 12;
  d.plugins.tooltip.cornerRadius = 8;
  d.plugins.tooltip.boxPadding = 4;
  d.plugins.tooltip.usePointStyle = true;
  d.plugins.tooltip.titleFont = { weight: "500" };
  d.elements.line.borderWidth = 2;
  d.elements.line.borderCapStyle = "round";
  d.elements.point.radius = 0;
  d.elements.point.hoverRadius = 5;
  d.elements.bar.borderRadius = 4;
  // Text labels beside points: set dataset.pointLabels = ["Lusaka", ...] (and optional pointLabelAlign: "left"|"right").
  Chart.register({ id: "pointLabels", afterDatasetsDraw(chart) {
    const { ctx } = chart;
    chart.data.datasets.forEach((ds, i) => {
      if (!ds.pointLabels || !chart.isDatasetVisible(i)) return;
      const meta = chart.getDatasetMeta(i);
      ctx.save();
      ctx.font = `500 11px ${ds.pointLabelFont === "mono" ? MONO : d.font.family}`;
      ctx.fillStyle = ds.pointLabelColor || C.ink2;
      ctx.textBaseline = "middle";
      meta.data.forEach((pt, j) => {
        const text = ds.pointLabels[j];
        if (!text || pt.skip) return;
        const left = (ds.pointLabelAlign || "right") === "left";
        ctx.textAlign = left ? "right" : "left";
        ctx.fillText(text, pt.x + (left ? -8 : 8), pt.y);
      });
      ctx.restore();
    });
  } });
  // Dashed reference lines: options.plugins.refLines = { x: value, y: value, xLabel, yLabel }.
  Chart.register({ id: "refLines", afterDraw(chart, _args, opts) {
    if (!opts || (opts.x == null && opts.y == null)) return;
    const { ctx, chartArea: a, scales } = chart;
    ctx.save();
    ctx.strokeStyle = C.ink3; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
    ctx.font = `500 11px ${d.font.family}`; ctx.fillStyle = C.ink3;
    if (opts.x != null) {
      const x = scales.x.getPixelForValue(opts.x);
      ctx.beginPath(); ctx.moveTo(x, a.top); ctx.lineTo(x, a.bottom); ctx.stroke();
      if (opts.xLabel) { ctx.textAlign = "left"; ctx.fillText(opts.xLabel, x + 6, a.top + 10); }
    }
    if (opts.y != null) {
      const y = scales.y.getPixelForValue(opts.y);
      ctx.beginPath(); ctx.moveTo(a.left, y); ctx.lineTo(a.right, y); ctx.stroke();
      if (opts.yLabel) { ctx.textAlign = "right"; ctx.fillText(opts.yLabel, a.right - 4, y - 8); }
    }
    ctx.restore();
  } });
  // White background so downloaded PNGs aren't transparent.
  Chart.register({ id: "paper", beforeDraw(chart) {
    const { ctx, width, height } = chart;
    ctx.save(); ctx.globalCompositeOperation = "destination-over"; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, width, height); ctx.restore();
  } });
}

export function destroyCharts() {
  for (const c of live) c.destroy();
  live.clear();
}

export function makeChart(canvas, config) {
  const c = new Chart(canvas, config);
  live.add(c);
  return c;
}

/** A titled panel holding one chart, with a "Download PNG" action. */
export function chartPanel({ title, note, height = 300, filename = "chart", extra }) {
  const canvas = el("canvas", { role: "img", "aria-label": title });
  let chart = null;
  const download = el("button", { class: "iconbtn", type: "button", title: "Download as PNG", "aria-label": `Download ${title} as PNG`, onclick: () => {
    if (!chart) return;
    el("a", { href: chart.toBase64Image("image/png", 1), download: `${filename}.png` }).click();
  } }, icon("download"));
  const panel = el("section", { class: "panel" },
    el("header", { class: "panel-head" },
      el("div", {}, el("h3", {}, title), note ? el("p", { class: "panel-note" }, note) : null),
      el("div", { class: "panel-actions" }, extra || null, download)),
    el("div", { class: "chart", style: `height:${height}px` }, canvas));
  return { panel, canvas, set: config => (chart = makeChart(canvas, config)) };
}

export function downloadText(text, filename, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el("a", { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Page citation, the product's signature: "Nov 2026 · p. 1". Full file name on hover. */
export function cite(period, src) {
  if (!src) return null;
  return el("span", { class: "cite", title: `${src.document}, page ${src.page}` }, `${period ? monthShort(period) + " · " : ""}p. ${src.page}`);
}

/** Compact stat row: [{label, value, sub, cite}] */
export function figures(items) {
  return el("div", { class: "figures" }, items.map(i =>
    el("div", { class: "fig" }, el("span", { class: "fig-label" }, i.label), el("b", {}, i.value),
      i.sub || i.cite ? el("span", { class: "fig-sub" }, i.sub || null, i.cite || null) : null)));
}

export function table({ columns, rows, empty = "No figures for this selection.", className = "" }) {
  return el("div", { class: `table-wrap ${className}` }, el("table", { class: "data" },
    el("thead", {}, el("tr", {}, columns.map(c => el("th", { scope: "col", class: c.num ? "num" : null }, c.label)))),
    el("tbody", {}, rows.length ? rows.map(r => el("tr", {}, columns.map(c => {
      const v = c.render ? c.render(r) : r[c.key];
      return el("td", { class: [c.num ? "num" : "", c.cls ? (typeof c.cls === "function" ? c.cls(r) : c.cls) : ""].join(" ").trim() || null }, v);
    }))) : el("tr", {}, el("td", { colspan: columns.length, class: "empty" }, empty)))));
}
