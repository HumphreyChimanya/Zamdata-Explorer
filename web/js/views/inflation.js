import { icon, C, chartPanel, cite, el, figures, fmtPts, getJSON, monthLong, monthShort, qs, source, table } from "../lib.js";

const NATIONAL_SERIES = [
  ["cpi_annual", "Annual", C.malachite],
  ["cpi_food_annual", "Food", C.ink2],
  ["cpi_nonfood_annual", "Non-food", C.slate],
];

export default async function inflation({ state, params, navigate }) {
  const range = { start: state.from, end: state.to };
  const national = state.geo === "Zambia";
  const show = new Set((params.get("show") || "cpi_annual,cpi_food_annual,cpi_nonfood_annual").split(",").filter(Boolean));

  const [annual, food, nonfood, monthly, areaAnnual] = await Promise.all([
    getJSON(`/api/series/cpi_annual?${qs({ geo: "Zambia", ...range })}`),
    getJSON(`/api/series/cpi_food_annual?${qs(range)}`),
    getJSON(`/api/series/cpi_nonfood_annual?${qs(range)}`),
    getJSON(`/api/series/cpi_monthly?${qs(range)}`),
    national ? null : getJSON(`/api/series/cpi_annual?${qs({ geo: state.geo, ...range })}`),
  ]);
  const bySeries = { cpi_annual: annual, cpi_food_annual: food, cpi_nonfood_annual: nonfood };
  const periods = annual.data.map(d => d.period);
  const valueAt = (s, p) => s.data.find(d => d.period === p);

  // Key figures for the selected area
  const main = national ? annual : areaAnnual;
  const vals = main.data.map(d => d.value);
  const first = main.data[0], last = main.data.at(-1);
  const hi = main.data.reduce((a, b) => (b.value > a.value ? b : a), main.data[0] || {});
  const lo = main.data.reduce((a, b) => (b.value < a.value ? b : a), main.data[0] || {});
  const stats = last ? figures([
    { label: `${national ? "Annual inflation" : state.geo}, ${monthShort(last.period)}`, value: `${last.value.toFixed(1)}%`,
      sub: national ? "National" : `National ${valueAt(annual, last.period)?.value.toFixed(1) ?? "–"}%`, cite: cite(null, last.source) },
    { label: `Change since ${monthShort(first.period)}`, value: fmtPts(last.value - first.value), sub: `${vals.length} months` },
    { label: "Highest in period", value: `${hi.value.toFixed(1)}%`, sub: monthShort(hi.period) },
    { label: "Lowest in period", value: `${lo.value.toFixed(1)}%`, sub: monthShort(lo.period) },
  ]) : el("div", { class: "notice" }, `No figures for ${state.geo} in this period.`);

  // Series toggles (national only: provinces report annual inflation only)
  const toggle = (code, label, color) => el("label", { class: `chip ${show.has(code) ? "on" : ""}` },
    el("input", { type: "checkbox", checked: show.has(code), onchange: e => {
      const next = new Set(show); e.target.checked ? next.add(code) : next.delete(code);
      if (!next.size) next.add("cpi_annual");
      navigate("inflation", { show: [...next].join(",") });
    } }), el("i", { class: "sw", style: `background:${color}` }), label);

  const trend = chartPanel({
    title: national ? "Annual inflation" : `Annual inflation, ${state.geo} and national`,
    note: national ? "Percent change in prices over twelve months" : "Bulletins report food and non-food inflation for the country only",
    height: 320, filename: `inflation_${state.geo}_${state.from}_${state.to}`,
    extra: national ? el("div", { class: "chips" }, NATIONAL_SERIES.map(([c, l, col]) => toggle(c, l, col))) : null,
  });
  const datasets = national
    ? NATIONAL_SERIES.filter(([c]) => show.has(c)).map(([c, label, color]) => ({
        label, data: periods.map(p => valueAt(bySeries[c], p)?.value ?? null), borderColor: color, backgroundColor: color, tension: 0.35,
        borderWidth: c === "cpi_annual" ? 3 : 1.5, order: c === "cpi_annual" ? 0 : 1 }))
    : [{ label: state.geo, data: periods.map(p => valueAt(areaAnnual, p)?.value ?? null), borderColor: C.copper, backgroundColor: C.copper, tension: 0.3, pointRadius: 2 },
       { label: "National", data: periods.map(p => valueAt(annual, p)?.value ?? null), borderColor: C.mist, backgroundColor: C.mist, borderDash: [5, 4], borderWidth: 2, tension: 0.3 }];
  trend.set({ type: "line", data: { labels: periods.map(monthShort), datasets },
    options: { interaction: { mode: "index", intersect: false },
      scales: { y: { ticks: { callback: v => `${v}%` } }, x: { grid: { display: false } } },
      plugins: { legend: { display: !national }, tooltip: { callbacks: {
        label: c => ` ${c.dataset.label}: ${c.parsed.y == null ? "no figure" : c.parsed.y.toFixed(1) + "%"}`,
        footer: items => { const p = periods[items[0].dataIndex]; const s = valueAt(national ? annual : areaAnnual, p)?.source; return s ? `Source: ${source(s)}` : ""; },
      } } } } });

  // Monthly price change
  const mom = chartPanel({ title: "Month-on-month price change", note: "National, percent change from the previous month", height: 240, filename: "monthly_inflation" });
  mom.set({ type: "bar", data: { labels: monthly.data.map(d => monthShort(d.period)), datasets: [{ label: "Monthly inflation",
    data: monthly.data.map(d => d.value), backgroundColor: monthly.data.map(d => d.value > 0.6 ? C.copper : C.verdigris), barPercentage: 0.7 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${c.parsed.y.toFixed(1)}%` } } },
      scales: { y: { ticks: { callback: v => `${v}%` } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } } } });

  // Food vs non-food gap
  const gap = chartPanel({ title: "Food minus non-food inflation", note: "Percentage points. Above zero, food prices are rising faster", height: 240, filename: "food_nonfood_gap" });
  const gapVals = periods.map(p => { const f = valueAt(food, p)?.value, n = valueAt(nonfood, p)?.value; return f != null && n != null ? +(f - n).toFixed(1) : null; });
  gap.set({ type: "bar", data: { labels: periods.map(monthShort), datasets: [{ label: "Gap", data: gapVals,
    backgroundColor: gapVals.map(v => v > 0 ? C.copper : C.slate), barPercentage: 0.7 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${fmtPts(c.parsed.y)}` } } },
      scales: { x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } } } });

  // Food against non-food, one point per month
  const pairs = periods.map(p => ({ p, x: valueAt(nonfood, p)?.value, y: valueAt(food, p)?.value })).filter(d => d.x != null && d.y != null);
  const scatter = chartPanel({ title: "Food against non-food inflation", height: 240, filename: "food_vs_nonfood",
    note: "Each point is a month, darker is more recent. Above the diagonal, food prices rose faster." });
  const axisLo = Math.floor(Math.min(...pairs.flatMap(d => [d.x, d.y]))), axisHi = Math.ceil(Math.max(...pairs.flatMap(d => [d.x, d.y])));
  const shade = i => { const t = pairs.length > 1 ? i / (pairs.length - 1) : 1; return `rgba(181,86,31,${(0.25 + 0.75 * t).toFixed(2)})`; };
  scatter.set({ type: "scatter", data: { datasets: [
    { label: "Months", data: pairs.map(d => ({ x: d.x, y: d.y })), backgroundColor: pairs.map((_, i) => shade(i)), pointRadius: 5, pointHoverRadius: 7,
      pointLabels: pairs.map((d, i) => (i === 0 || i === pairs.length - 1 ? monthShort(d.p) : "")) },
    { type: "line", label: "Equal", data: [{ x: axisLo, y: axisLo }, { x: axisHi, y: axisHi }], borderColor: C.mist, borderDash: [4, 4], borderWidth: 1.5, pointRadius: 0 },
  ] }, options: { layout: { padding: { right: 64 } },
    plugins: { legend: { display: false }, tooltip: { filter: c => c.datasetIndex === 0,
      callbacks: { label: c => ` ${monthShort(pairs[c.dataIndex].p)}: food ${c.parsed.y.toFixed(1)}%, non-food ${c.parsed.x.toFixed(1)}%` } } },
    scales: { x: { min: axisLo, max: axisHi, title: { display: true, text: "Non-food inflation" }, ticks: { callback: v => `${v}%` } },
      y: { min: axisLo, max: axisHi, title: { display: true, text: "Food inflation" }, ticks: { callback: v => `${v}%` } } } } });

  // Table, newest first
  const rows = [...periods].reverse().map(p => ({ p, a: valueAt(annual, p), f: valueAt(food, p), n: valueAt(nonfood, p), m: valueAt(monthly, p), g: areaAnnual && valueAt(areaAnnual, p) }));
  const pct = v => (v == null ? "–" : `${v.value.toFixed(1)}%`);
  const columns = national
    ? [{ label: "Month", render: r => monthLong(r.p) }, { label: "Annual", num: true, render: r => pct(r.a) }, { label: "Food", num: true, render: r => pct(r.f) },
       { label: "Non-food", num: true, render: r => pct(r.n) }, { label: "Monthly", num: true, render: r => pct(r.m) }, { label: "Source", cls: "src", render: r => source(r.a?.source) }]
    : [{ label: "Month", render: r => monthLong(r.p) }, { label: state.geo, num: true, render: r => pct(r.g) }, { label: "National", num: true, render: r => pct(r.a) },
       { label: "Difference", num: true, render: r => (r.g && r.a ? fmtPts(r.g.value - r.a.value) : "–") }, { label: "Source", cls: "src", render: r => source(r.g?.source) }];

  const exportHref = `/api/observations?${qs({ indicator: national ? ["cpi_annual", "cpi_food_annual", "cpi_nonfood_annual", "cpi_monthly"] : ["cpi_annual"],
    geo: national ? "Zambia" : ["Zambia", state.geo], ...range, format: "csv" })}`;

  return [
    stats,
    trend.panel,
    national ? el("div", { class: "grid grid-3" }, mom.panel, gap.panel, scatter.panel) : null,
    el("section", { class: "panel" },
      el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Figures"), el("p", { class: "panel-note" }, "Each figure links back to the bulletin page it was read from")),
        el("div", { class: "panel-actions" }, el("a", { class: "btn", href: exportHref }, icon("download"), "Download CSV"))),
      table({ columns, rows, className: "flush" })),
  ];
}
