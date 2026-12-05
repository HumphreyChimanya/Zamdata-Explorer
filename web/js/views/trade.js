import { icon, C, chartPanel, el, figures, getJSON, monthLong, monthShort, qs, source, table } from "../lib.js";

export default async function trade({ state }) {
  const range = { start: state.from, end: state.to };
  const [ex, im, bal] = await Promise.all(["exports", "imports", "trade_balance"].map(c => getJSON(`/api/series/${c}?${qs(range)}`)));
  const periods = ex.data.map(d => d.period);
  if (!periods.length) return el("div", { class: "notice" }, "No trade figures in this period.");
  const at = (s, p) => s.data.find(d => d.period === p);
  const sum = (s, ps) => ps.reduce((t, p) => t + (at(s, p)?.value ?? 0), 0);

  const last = periods.at(-1);
  const year = last.slice(0, 4);
  const ytd = periods.filter(p => p.startsWith(year));
  const totalEx = sum(ex, periods), totalIm = sum(im, periods);
  const surplusMonths = bal.data.filter(d => d.value >= 0).length;

  const stats = figures([
    { label: `Exports, ${monthShort(last)}`, value: `K${at(ex, last).value.toFixed(1)} bn`, sub: `Imports K${at(im, last).value.toFixed(1)} bn` },
    { label: `Balance, ${monthShort(last)}`, value: `K${at(bal, last).value.toFixed(1)} bn`, sub: at(bal, last).value >= 0 ? "Surplus" : "Deficit" },
    { label: `${year} so far, ${ytd.length} months`, value: `K${sum(bal, ytd).toFixed(1)} bn`, sub: `Exports K${sum(ex, ytd).toFixed(1)} bn` },
    { label: "Export cover of imports", value: `${Math.round((totalEx / totalIm) * 100)}%`, sub: `${surplusMonths} of ${periods.length} months in surplus` },
  ]);

  const main = chartPanel({ title: "Exports, imports and balance", note: "K billion per month", height: 320, filename: `trade_${state.from}_${state.to}` });
  main.set({ data: { labels: periods.map(monthShort), datasets: [
    { type: "line", label: "Balance", data: periods.map(p => at(bal, p)?.value ?? null), borderColor: C.copper, backgroundColor: C.copper, tension: 0.3, order: 0, pointRadius: 2 },
    { type: "bar", label: "Exports", data: periods.map(p => at(ex, p)?.value ?? null), backgroundColor: C.slate, order: 1, barPercentage: 0.85, categoryPercentage: 0.7 },
    { type: "bar", label: "Imports", data: periods.map(p => at(im, p)?.value ?? null), backgroundColor: C.verdigris, order: 1, barPercentage: 0.85, categoryPercentage: 0.7 },
  ] }, options: { interaction: { mode: "index", intersect: false }, scales: { x: { grid: { display: false } } },
    plugins: { tooltip: { callbacks: { label: c => ` ${c.dataset.label}: K${c.parsed.y.toFixed(1)} bn` } } } } });

  // Waterfall: how each month's balance builds the total for the period
  let run = 0;
  const steps = periods.map(p => { const v = at(bal, p)?.value ?? 0; const from = run; run = +(run + v).toFixed(1); return { p, v, from, to: run }; });
  const cum = chartPanel({ title: "How the balance adds up", height: 260, filename: "trade_waterfall",
    note: `Each bar is one month's surplus (grey) or deficit (red). The last bar is the total from ${monthShort(periods[0])}.` });
  cum.set({ type: "bar", data: { labels: [...periods.map(monthShort), "Total"], datasets: [{ label: "Balance",
    data: [...steps.map(s => [s.from, s.to]), [0, run]],
    backgroundColor: [...steps.map(s => (s.v >= 0 ? C.verdigris : C.red)), C.malachite], barPercentage: 0.8, borderRadius: 2 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => c.dataIndex === steps.length
      ? ` Total: K${run.toFixed(1)} bn` : ` ${steps[c.dataIndex].v >= 0 ? "Surplus" : "Deficit"} K${Math.abs(steps[c.dataIndex].v).toFixed(1)} bn, running total K${steps[c.dataIndex].to.toFixed(1)} bn` } } },
      scales: { y: { beginAtZero: true, ticks: { callback: v => `K${v}` } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 7 } } } } });

  const ratio = chartPanel({ title: "Export cover of imports", note: "Exports as a percentage of imports. Above 100% means a surplus", height: 240, filename: "trade_cover" });
  const cover = periods.map(p => +((at(ex, p).value / at(im, p).value) * 100).toFixed(0));
  ratio.set({ type: "bar", data: { labels: periods.map(monthShort), datasets: [{ label: "Cover", data: cover,
    backgroundColor: cover.map(v => (v >= 100 ? C.verdigris : C.red)), barPercentage: 0.7 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${c.parsed.y}%` } } },
      scales: { y: { suggestedMin: 80, ticks: { callback: v => `${v}%` } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } } } });

  const k = v => (v == null ? "–" : `K${v.value.toFixed(1)} bn`);
  const rows = [...periods].reverse().map(p => ({ p, e: at(ex, p), i: at(im, p), b: at(bal, p) }));
  const exportHref = `/api/observations?${qs({ indicator: ["exports", "imports", "trade_balance"], ...range, format: "csv" })}`;

  return [
    stats,
    main.panel,
    el("div", { class: "grid grid-1-1" }, cum.panel, ratio.panel),
    el("section", { class: "panel" },
      el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Monthly figures")),
        el("div", { class: "panel-actions" }, el("a", { class: "btn", href: exportHref }, icon("download"), "Download CSV"))),
      table({ className: "flush", rows, columns: [
        { label: "Month", render: r => monthLong(r.p) },
        { label: "Exports", num: true, render: r => k(r.e) },
        { label: "Imports", num: true, render: r => k(r.i) },
        { label: "Balance", num: true, render: r => k(r.b), cls: r => (r.b?.value < 0 ? "neg" : "") },
        { label: "Export cover", num: true, render: r => `${Math.round((r.e.value / r.i.value) * 100)}%` },
        { label: "Source", cls: "src", render: r => source(r.b?.source) },
      ] })),
  ];
}
