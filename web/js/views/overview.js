import { C, chartPanel, el, pageLink, getJSON, monthLong, monthName, monthShort, plural, svgEl } from "../lib.js";
import { tileMap } from "./provinces.js";

const SPECS = [
  ["cpi_annual", "Annual inflation", C.malachite, "inflation"],
  ["cpi_food_annual", "Food inflation", C.copper, "inflation"],
  ["cpi_nonfood_annual", "Non-food inflation", C.slate, "inflation"],
  ["trade_balance", "Trade balance", C.verdigris, "trade"],
];

function sparkline(values, color) {
  const w = 160, h = 40, pad = 4;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => [pad + (i * (w - pad * 2)) / Math.max(1, values.length - 1), h - pad - ((v - min) / span) * (h - pad * 2)]);
  const svg = svgEl("svg", { viewBox: `0 0 ${w} ${h}`, "aria-hidden": "true" });
  const area = [`${pts[0][0]},${h}`, ...pts.map(p => p.join(",")), `${pts.at(-1)[0]},${h}`].join(" ");
  svg.append(svgEl("polygon", { points: area, fill: color, opacity: "0.08" }));
  svg.append(svgEl("polyline", { points: pts.map(p => p.join(",")).join(" "), fill: "none", stroke: color,
    "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" }));
  const [lx, ly] = pts.at(-1);
  svg.append(svgEl("circle", { cx: lx, cy: ly, r: "2.75", fill: color }));
  return svg;
}

export default async function overview({ state }) {
  const [series, prov, quality, docs] = await Promise.all([
    Promise.all(SPECS.map(([c]) => getJSON(`/api/series/${c}`))),
    getJSON("/api/provinces"),
    getJSON("/api/quality"),
    getJSON("/api/documents"),
  ]);
  const by = Object.fromEntries(SPECS.map(([c], i) => [c, series[i]]));
  const annual = by.cpi_annual.data;
  const last = annual.at(-1), prev = annual.at(-2);
  const diff = prev ? +(last.value - prev.value).toFixed(1) : 0;
  const verb = diff < 0 ? "fell to" : diff > 0 ? "rose to" : "held at";
  const food = by.cpi_food_annual.data.at(-1), nonfood = by.cpi_nonfood_annual.data.at(-1);

  const standfirst = [
    prev ? (diff === 0 ? `Unchanged from ${monthName(prev.period)}.` :
      `${diff < 0 ? "Down" : "Up"} ${Math.abs(diff).toFixed(1)} percentage points from ${monthName(prev.period)}.`) : "",
    food && nonfood ? `Food inflation is ${food.value.toFixed(1)}% and non-food ${nonfood.value.toFixed(1)}%.` : "",
  ].join(" ");

  const cards = SPECS.map(([code, name, color, page]) => {
    const s = by[code], d = s.data;
    if (!d.length) return null;
    const l = d.at(-1), p = d.at(-2);
    const ch = p ? +(l.value - p.value).toFixed(1) : 0;
    const good = code === "trade_balance" ? ch >= 0 : ch <= 0;
    const val = s.unit === "percent" ? `${l.value.toFixed(1)}%` : `K${l.value.toFixed(1)} bn`;
    return el("a", { class: "kpi", href: `#/${page}` },
      el("span", { class: "kpi-label" }, name),
      el("span", { class: "kpi-row" },
        el("b", { class: "kpi-value" }, val),
        el("span", { class: `delta ${ch === 0 ? "flat" : good ? "good" : "bad"}` },
          ch === 0 ? "0.0" : `${ch > 0 ? "▲" : "▼"} ${Math.abs(ch).toFixed(1)}${s.unit === "percent" ? " pts" : " bn"}`)),
      el("span", { class: "kpi-spark" }, sparkline(d.slice(-12).map(x => x.value), color)),
      el("span", { class: "kpi-sub" }, p ? `vs ${monthShort(p.period)}` : monthShort(l.period)));
  });

  const hero = el("section", { class: "summary" },
    el("div", { class: "summary-text" },
      el("p", { class: "eyebrow" }, `${monthLong(last.period)} bulletin`),
      el("h2", { class: "headline" }, `Annual inflation ${verb} `, el("span", { class: "figure" }, `${last.value.toFixed(1)}%`)),
      el("p", { class: "standfirst" }, standfirst)),
    el("dl", { class: "summary-facts" },
      el("div", {}, el("dt", {}, "Latest month"), el("dd", {}, monthLong(last.period))),
      el("div", {}, el("dt", {}, "Bulletins"), el("dd", {}, docs.length)),
      el("div", {}, el("dt", {}, "Figures"), el("dd", {}, state.meta.observations))));

  // Trend panel
  const trend = chartPanel({ title: "Inflation, last twelve months", note: "Annual rates, national", height: 260, filename: "inflation_12_months",
    extra: pageLink("#/inflation", "Details") });
  const last12 = annual.slice(-12);
  const align = s => last12.map(a => s.data.find(d => d.period === a.period)?.value ?? null);
  trend.set({ type: "line", data: { labels: last12.map(d => monthShort(d.period)), datasets: [
    { label: "Annual", data: last12.map(d => d.value), borderColor: C.malachite, backgroundColor: C.malachite, tension: 0.3 },
    { label: "Food", data: align(by.cpi_food_annual), borderColor: C.copper, backgroundColor: C.copper, tension: 0.3 },
    { label: "Non-food", data: align(by.cpi_nonfood_annual), borderColor: C.slate, backgroundColor: C.slate, tension: 0.3 },
  ] }, options: { interaction: { mode: "index", intersect: false },
    scales: { y: { ticks: { callback: v => `${v}%` } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } },
    plugins: { tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.y?.toFixed(1)}%` } } } } });

  // Provinces panel
  const provPanel = el("section", { class: "panel" },
    el("header", { class: "panel-head" },
      el("div", {}, el("h3", {}, "Provinces"), el("p", { class: "panel-note" }, prov.period ? `Annual inflation, ${monthLong(prov.period)}` : "")),
      el("div", { class: "panel-actions" }, pageLink("#/provinces", "Details"))),
    tileMap(prov.data, prov.national, { compact: true, onSelect: g => (location.hash = `#/provinces?province=${encodeURIComponent(g)}`) }));

  // Trade panel
  const bal = by.trade_balance.data.slice(-12);
  const trade = chartPanel({ title: "Trade balance", note: "K billion, surplus above zero", height: 220, filename: "trade_balance",
    extra: pageLink("#/trade", "Details") });
  trade.set({ type: "bar", data: { labels: bal.map(d => monthShort(d.period)), datasets: [{ label: "Balance",
    data: bal.map(d => d.value), backgroundColor: bal.map(d => d.value >= 0 ? C.verdigris : C.red), barPercentage: 0.7 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` K${c.parsed.y.toFixed(1)} bn` } } },
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } } } });

  // Quality panel
  const n = s => quality.summary[s] || 0;
  const latestDoc = docs[0];
  const qualityPanel = el("section", { class: "panel" },
    el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Data checks")),
      el("div", { class: "panel-actions" }, pageLink("#/quality", "Details"))),
    el("ul", { class: "checklist" },
      el("li", { class: "ok" }, `${plural(docs.length, "bulletin")} read, ${plural(state.meta.observations, "figure")} stored with their source page`),
      el("li", { class: n("error") ? "bad" : "ok" }, `${plural(n("error"), "value")} rejected as impossible`),
      el("li", { class: n("warning") ? "warn" : "ok" }, `${plural(n("warning"), "figure")} to check by hand`),
      el("li", { class: "ok" }, `${plural(quality.revisions.length, "revision")} recorded, old values kept`)),
    latestDoc ? el("p", { class: "panel-foot" }, "Latest bulletin: ", el("a", { href: "#/bulletins" }, latestDoc.filename),
      `, ${plural(latestDoc.figures, "figure")}`) : null);

  return [
    hero,
    el("div", { class: "kpis" }, cards),
    el("div", { class: "grid grid-2-1" }, trend.panel, provPanel),
    el("div", { class: "grid grid-2-1" }, trade.panel, qualityPanel),
  ];
}
