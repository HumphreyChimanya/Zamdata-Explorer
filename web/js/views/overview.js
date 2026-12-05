import { C, chartPanel, cite, el, getJSON, monthLong, monthName, monthShort, pageLink, plural } from "../lib.js";
import { tileMap } from "./provinces.js";

const SPECS = [
  ["cpi_annual", "Annual inflation", "inflation"],
  ["cpi_food_annual", "Food inflation", "inflation"],
  ["cpi_nonfood_annual", "Non-food inflation", "inflation"],
  ["trade_balance", "Trade balance", "trade"],
];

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
  const verb = diff < 0 ? "fell to" : diff > 0 ? "rose to" : "held at";
  const food = by.cpi_food_annual.data.at(-1), nonfood = by.cpi_nonfood_annual.data.at(-1);

  const standfirst = [
    prev ? (diff === 0 ? `Unchanged from ${monthName(prev.period)}.` :
      `${diff < 0 ? "Down" : "Up"} ${Math.abs(diff).toFixed(1)} percentage points from ${monthName(prev.period)}.`) : "",
    food && nonfood ? `Food inflation is ${food.value.toFixed(1)}% and non-food ${nonfood.value.toFixed(1)}%.` : "",
  ].join(" ");

  // Headline: the one figure that matters, with where it came from
  const hero = el("section", { class: "lede" },
    el("p", { class: "lede-meta" }, `${monthLong(last.period)} bulletin`, cite(null, last.source)),
    el("h2", { class: "headline" }, `Annual inflation ${verb} `, el("span", { class: "figure" }, `${last.value.toFixed(1)}%`)),
    el("p", { class: "standfirst" }, standfirst));

  // Stat cards: label, figure, change against the month before, citation
  const cards = SPECS.map(([code, name, page]) => {
    const s = by[code], d = s.data;
    if (!d.length) return null;
    const l = d.at(-1), p = d.at(-2);
    const ch = p ? +(l.value - p.value).toFixed(1) : 0;
    const good = code === "trade_balance" ? ch >= 0 : ch <= 0;
    const pct = s.unit === "percent";
    const val = pct ? `${l.value.toFixed(1)}%` : `K${l.value.toFixed(1)} bn`;
    const change = !p ? null : ch === 0 ? `No change vs ${monthShort(p.period)}`
      : `${ch > 0 ? "+" : "−"}${Math.abs(ch).toFixed(1)}${pct ? " pts" : " bn"} vs ${monthShort(p.period)}`;
    return el("a", { class: "kpi", href: `#/${page}` },
      el("span", { class: "kpi-label" }, name),
      el("b", { class: "kpi-value" }, val),
      el("span", { class: "kpi-foot" },
        change ? el("span", { class: ch === 0 ? "flat" : good ? "good" : "bad" }, change) : null,
        cite(null, l.source)));
  });

  // Main chart: annual inflation leads in copper, food and non-food stay quiet
  const last12 = annual.slice(-12);
  const align = s => last12.map(a => s.data.find(d => d.period === a.period)?.value ?? null);
  const trend = chartPanel({ title: "Inflation, last twelve months", note: "Annual rates, national", height: 340, filename: "inflation_12_months",
    extra: pageLink("#/inflation", "Inflation") });
  const endLabel = (vals, text) => vals.map((v, i) => (i === vals.length - 1 && v != null ? text(v) : ""));
  const annualVals = last12.map(d => d.value);
  trend.set({ type: "line", data: { labels: last12.map(d => monthShort(d.period)), datasets: [
    { label: "Annual", data: annualVals, borderColor: C.accent, borderWidth: 3, tension: 0.35, order: 0,
      pointRadius: annualVals.map((_, i) => (i === annualVals.length - 1 ? 4 : 0)), pointBackgroundColor: C.accent,
      pointLabels: endLabel(annualVals, v => `${v.toFixed(1)}%`), pointLabelColor: C.accent, pointLabelFont: "mono",
      fill: { target: "origin" }, backgroundColor: ctx => {
        const { chart } = ctx; const a = chart.chartArea; if (!a) return "transparent";
        const g = chart.ctx.createLinearGradient(0, a.top, 0, a.bottom);
        g.addColorStop(0, "rgba(181,86,31,0.10)"); g.addColorStop(1, "rgba(181,86,31,0)"); return g;
      } },
    { label: "Food", data: align(by.cpi_food_annual), borderColor: C.ink2, backgroundColor: C.ink2, borderWidth: 1.5, tension: 0.35, order: 1 },
    { label: "Non-food", data: align(by.cpi_nonfood_annual), borderColor: C.slate, backgroundColor: C.slate, borderWidth: 1.5, tension: 0.35, order: 2 },
  ] }, options: { interaction: { mode: "index", intersect: false }, layout: { padding: { right: 44 } },
    scales: { y: { ticks: { callback: v => `${v}%` } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } },
    plugins: { tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.y?.toFixed(1)}%` } } } } });

  // Provinces: the copper tile map
  const provPanel = el("section", { class: "panel" },
    el("header", { class: "panel-head" },
      el("div", {}, el("h3", {}, "Provinces"), el("p", { class: "panel-note" }, prov.period ? `Annual inflation, ${monthLong(prov.period)}` : "")),
      el("div", { class: "panel-actions" }, pageLink("#/provinces", "Provinces"))),
    tileMap(prov.data, prov.national, { compact: true, onSelect: g => (location.hash = `#/provinces?province=${encodeURIComponent(g)}`) }));

  // Trade: neutral bars, deficits in red
  const bal = by.trade_balance.data.slice(-12);
  const trade = chartPanel({ title: "Trade balance", note: "K billion, surplus above zero", height: 220, filename: "trade_balance",
    extra: pageLink("#/trade", "Trade") });
  trade.set({ type: "bar", data: { labels: bal.map(d => monthShort(d.period)), datasets: [{ label: "Balance",
    data: bal.map(d => d.value), backgroundColor: bal.map((d, i) => d.value < 0 ? C.red : i === bal.length - 1 ? C.ink2 : C.verdigris), barPercentage: 0.7 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` K${c.parsed.y.toFixed(1)} bn` } } },
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } } } });

  // Data checks
  const n = s => quality.summary[s] || 0;
  const latestDoc = docs[0];
  const qualityPanel = el("section", { class: "panel" },
    el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Data checks")),
      el("div", { class: "panel-actions" }, pageLink("#/quality", "Data quality"))),
    el("ul", { class: "checklist" },
      el("li", { class: "ok" }, `${plural(docs.length, "bulletin")} read, ${plural(state.meta.observations, "figure")} stored with their source page`),
      el("li", { class: n("error") ? "bad" : "ok" }, `${plural(n("error"), "value")} rejected as impossible`),
      el("li", { class: n("warning") ? "warn" : "ok" }, `${plural(n("warning"), "figure")} to check by hand`),
      el("li", { class: "ok" }, `${plural(quality.revisions.length, "revision")} recorded, old values kept`)),
    latestDoc ? el("p", { class: "panel-foot" }, "Latest bulletin ", el("a", { href: "#/bulletins", class: "mono" }, latestDoc.filename),
      `, ${plural(latestDoc.figures, "figure")}`) : null);

  return [
    hero,
    el("div", { class: "kpis" }, cards),
    el("div", { class: "grid grid-2-1" }, trend.panel, provPanel),
    el("div", { class: "grid grid-2-1" }, trade.panel, qualityPanel),
  ];
}
