import { C, HEAT_SCALE, chartPanel, el, fmtPts, getJSON, heatColor, monthLong, monthShort, qs } from "../lib.js";

// Rough geographic arrangement of Zambia's ten provinces on a 4 x 3 grid.
const TILES = {
  "Luapula": [2, 0], "Northern": [3, 0],
  "North-Western": [0, 1], "Copperbelt": [1, 1], "Central": [2, 1], "Muchinga": [3, 1],
  "Western": [0, 2], "Southern": [1, 2], "Lusaka": [2, 2], "Eastern": [3, 2],
};

/** Tile map of provinces coloured by value. data: [{geo, value}] */
export function tileMap(data, national, { compact = false, selected = null, onSelect = null } = {}) {
  const values = data.map(d => d.value);
  const min = Math.min(...values), max = Math.max(...values);
  const byGeo = Object.fromEntries(data.map(d => [d.geo, d.value]));
  const grid = el("div", { class: `tilemap ${compact ? "compact" : ""}`, role: "list" },
    Object.entries(TILES).map(([geo, [x, y]]) => {
      const v = byGeo[geo];
      const { bg, fg } = heatColor(v, min, max);
      const label = `${geo}: ${v == null ? "no figure" : `${v.toFixed(1)}%`}`;
      return el("button", { type: "button", role: "listitem", class: `tile ${geo === selected ? "selected" : ""}`,
        style: `grid-column:${x + 1};grid-row:${y + 1};background:${bg};color:${fg}`, "aria-label": label,
        "aria-pressed": onSelect ? String(geo === selected) : null, title: label, onclick: onSelect ? () => onSelect(geo) : null },
        el("span", { class: "tile-name" }, geo), el("span", { class: "tile-val" }, v == null ? "–" : `${v.toFixed(1)}%`));
    }));
  const legend = el("div", { class: "heat-legend" },
    el("span", {}, values.length ? `${min.toFixed(1)}%` : ""),
    el("span", { class: "ramp", style: `background:linear-gradient(90deg,${HEAT_SCALE.join(",")})` }),
    el("span", {}, values.length ? `${max.toFixed(1)}%` : ""),
    national != null ? el("span", { class: "legend-national" }, `National ${national.toFixed(1)}%`) : null);
  return el("div", { class: "tilemap-wrap" }, grid, legend);
}

export default async function provinces({ state, params, navigate }) {
  const range = { start: state.from, end: state.to };
  const matrix = await getJSON(`/api/matrix?${qs({ indicator: "cpi_annual", ...range })}`);
  if (!matrix.periods.length) return el("div", { class: "notice" }, "No provincial figures in this period.");

  const month = matrix.periods.includes(params.get("month")) ? params.get("month") : matrix.periods.at(-1);
  const mi = matrix.periods.indexOf(month);
  const snapshot = matrix.rows.map(r => ({ geo: r.geo, value: r.values[mi] })).filter(r => r.value != null);
  const national = matrix.national[mi];
  const ranked = [...snapshot].sort((a, b) => b.value - a.value);
  const selected = ranked.some(r => r.geo === params.get("province")) ? params.get("province") : ranked[0]?.geo;
  const go = extra => navigate("provinces", { month, province: selected, ...extra });

  // Month picker for the map
  const monthPick = el("label", { class: "inline-filter" }, "Month",
    el("select", { onchange: e => go({ month: e.target.value }) },
      [...matrix.periods].reverse().map(p => el("option", { value: p, selected: p === month }, monthShort(p)))));

  const mapPanel = el("section", { class: "panel" },
    el("header", { class: "panel-head" },
      el("div", {}, el("h3", {}, "Annual inflation by province"), el("p", { class: "panel-note" }, `${monthLong(month)}. Select a province for detail.`)),
      el("div", { class: "panel-actions" }, monthPick)),
    tileMap(snapshot, national, { selected, onSelect: geo => go({ province: geo }) }));

  // Detail for the selected province
  const row = matrix.rows.find(r => r.geo === selected);
  const value = row.values[mi];
  const rank = ranked.findIndex(r => r.geo === selected) + 1;
  const firstIdx = row.values.findIndex(v => v != null);
  const detailChart = chartPanel({ title: `${selected} against the national rate`, note: `${monthShort(matrix.periods[0])} to ${monthShort(matrix.periods.at(-1))}`,
    height: 210, filename: `${selected}_vs_national` });
  detailChart.set({ type: "line", data: { labels: matrix.periods.map(monthShort), datasets: [
    { label: selected, data: row.values, borderColor: C.copper, backgroundColor: C.copper, tension: 0.3, spanGaps: false, pointRadius: 2 },
    { label: "National", data: matrix.national, borderColor: C.mist, backgroundColor: C.mist, borderDash: [5, 4], borderWidth: 2, tension: 0.3 },
  ] }, options: { interaction: { mode: "index", intersect: false },
    scales: { y: { ticks: { callback: v => `${v}%` } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 5 } } },
    plugins: { tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.y == null ? "no figure" : c.parsed.y.toFixed(1) + "%"}` } } } } });

  const change = firstIdx >= 0 && value != null ? value - row.values[firstIdx] : null;
  const detail = el("section", { class: "panel detail" },
    el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, selected), el("p", { class: "panel-note" }, monthLong(month)))),
    el("div", { class: "detail-figs" },
      el("div", {}, el("span", {}, "Annual inflation"), el("b", {}, value == null ? "–" : `${value.toFixed(1)}%`)),
      el("div", {}, el("span", {}, "Against national"), el("b", { class: value > national ? "bad" : "good" }, value == null || national == null ? "–" : fmtPts(value - national))),
      el("div", {}, el("span", {}, "Rank, highest first"), el("b", {}, rank ? `${rank} of ${ranked.length}` : "–")),
      el("div", {}, el("span", {}, `Change since ${monthShort(matrix.periods[firstIdx] || month)}`), el("b", { class: change > 0 ? "bad" : "good" }, change == null ? "–" : fmtPts(change)))),
    value == null ? el("p", { class: "notice" }, `No accepted figure for ${selected} in ${monthLong(month)}. See Data quality.`) : null);

  // Ranking
  const rankPanel = chartPanel({ title: "Ranking", note: `Copper: above the national rate of ${national?.toFixed(1) ?? "–"}%`, height: 320, filename: `province_ranking_${month}` });
  rankPanel.set({ type: "bar", data: { labels: ranked.map(r => r.geo), datasets: [{ label: "Annual inflation", data: ranked.map(r => r.value),
    backgroundColor: ranked.map(r => r.geo === selected ? C.ink : national != null && r.value > national ? C.copper : C.verdigris), barThickness: 16 }] },
    options: { indexAxis: "y", onClick: (_, els) => els[0] && go({ province: ranked[els[0].index].geo }),
      plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${c.parsed.x.toFixed(1)}%` } } },
      scales: { x: { ticks: { callback: v => `${v}%` } }, y: { grid: { display: false } } } } });

  // Heatmap: provinces x months
  const all = matrix.rows.flatMap(r => r.values).filter(v => v != null);
  const min = Math.min(...all), max = Math.max(...all);
  const order = [...matrix.rows].sort((a, b) => (b.values[mi] ?? -99) - (a.values[mi] ?? -99));
  const cell = (v, geo, p) => {
    const { bg, fg } = heatColor(v, min, max);
    return el("td", { class: `heat ${p === month ? "current" : ""}`, style: `background:${bg};color:${fg}`, title: `${geo}, ${monthShort(p)}: ${v == null ? "no figure" : v.toFixed(1) + "%"}` },
      v == null ? "–" : v.toFixed(1));
  };
  const heat = el("section", { class: "panel" },
    el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Province by month"),
      el("p", { class: "panel-note" }, "Annual inflation, percent. Darker copper means higher inflation. A dash means no accepted figure."))),
    el("div", { class: "table-wrap flush" }, el("table", { class: "heatmap" },
      el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Province"), matrix.periods.map(p =>
        el("th", { scope: "col", class: p === month ? "current" : null }, el("button", { type: "button", class: "linkbtn", onclick: () => go({ month: p }) }, monthShort(p).replace(" 20", " ’")))))),
      el("tbody", {},
        el("tr", { class: "national" }, el("th", { scope: "row" }, "Zambia (national)"), matrix.national.map(v => el("td", {}, v == null ? "–" : v.toFixed(1)))),
        order.map(r => el("tr", { class: r.geo === selected ? "selected" : null },
          el("th", { scope: "row" }, el("button", { type: "button", class: "linkbtn", onclick: () => go({ province: r.geo }) }, r.geo)),
          r.values.map((v, i) => cell(v, r.geo, matrix.periods[i]))))))));

  // Level and direction: where each province stands now, and how far it has moved over the period.
  const p0 = matrix.periods[0];
  const startOf = r => r.values.find(v => v != null);
  const natStart = matrix.national.find(v => v != null);
  const points = matrix.rows.filter(r => r.values[mi] != null && startOf(r) != null)
    .map(r => ({ geo: r.geo, x: r.values[mi], y: +(r.values[mi] - startOf(r)).toFixed(1) }));
  const quad = chartPanel({ title: "Level and direction", height: 320, filename: `province_quadrant_${month}`,
    note: `Across: inflation in ${monthShort(month)}. Up: change since ${monthShort(p0)}. Dashed lines show the national figures.` });
  quad.set({ type: "scatter", data: { datasets: [{ label: "Provinces", data: points.map(({ x, y }) => ({ x, y })),
    pointLabels: points.map(p => p.geo), pointRadius: points.map(p => (p.geo === selected ? 8 : 6)), pointHoverRadius: 9,
    backgroundColor: points.map(p => (p.geo === selected ? C.ink : national != null && p.x > national ? C.copper : C.verdigris)) }] },
    options: { onClick: (_, els) => els[0] && go({ province: points[els[0].index].geo }),
      layout: { padding: { right: 70 } },
      plugins: { legend: { display: false },
        refLines: { x: national, y: national != null && natStart != null ? +(national - natStart).toFixed(1) : null, xLabel: "National level", yLabel: "National change" },
        tooltip: { callbacks: { label: c => ` ${points[c.dataIndex].geo}: ${c.parsed.x.toFixed(1)}%, ${fmtPts(c.parsed.y)}` } } },
      scales: { x: { title: { display: true, text: `Annual inflation, ${monthShort(month)}` }, ticks: { callback: v => `${v}%` } },
        y: { title: { display: true, text: "Change, percentage points" } } } } });

  // Slope chart: start of the period against the selected month.
  const slope = chartPanel({ title: "Start and end of the period", height: 320, filename: `province_slope_${p0}_${month}`,
    note: `Each line is a province, from ${monthShort(p0)} to ${monthShort(month)}` });
  const slopeRows = matrix.rows.filter(r => startOf(r) != null && r.values[mi] != null);
  const ends = slopeRows.map(r => r.values[mi]);
  // Label only the lines a reader needs; the rest are named in the tooltip.
  const labelled = r => r.geo === selected || r.values[mi] === Math.max(...ends) || r.values[mi] === Math.min(...ends);
  slope.set({ type: "line", data: { labels: [monthShort(p0), monthShort(month)], datasets: [
    ...slopeRows.map(r => ({ label: r.geo, data: [startOf(r), r.values[mi]],
      borderColor: r.geo === selected ? C.ink : C.mist, backgroundColor: r.geo === selected ? C.ink : C.mist,
      borderWidth: r.geo === selected ? 3 : 1.5, pointRadius: 3, pointLabels: ["", labelled(r) ? r.geo : ""], pointLabelColor: r.geo === selected ? C.ink : C.ink3,
      order: r.geo === selected ? 0 : 1 })),
    { label: "National", data: [natStart, national], borderColor: C.copper, backgroundColor: C.copper, borderDash: [5, 4], borderWidth: 2.5,
      pointRadius: 3, pointLabels: ["", "National"], pointLabelColor: C.copper, order: 0 },
  ] }, options: { layout: { padding: { right: 96, left: 8 } },
    plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.y.toFixed(1)}%` } } },
    interaction: { mode: "nearest", intersect: false },
    scales: { x: { offset: true, grid: { display: false } }, y: { ticks: { callback: v => `${v}%` } } } } });

  // Spread: lowest to highest province each month, with the national rate.
  const spread = chartPanel({ title: "Gap between provinces", height: 320, filename: "province_spread",
    note: "Bars run from the lowest to the highest provincial rate each month. The line is the national rate." });
  const lows = matrix.periods.map((_, i) => Math.min(...matrix.rows.map(r => r.values[i]).filter(v => v != null)));
  const highs = matrix.periods.map((_, i) => Math.max(...matrix.rows.map(r => r.values[i]).filter(v => v != null)));
  spread.set({ data: { labels: matrix.periods.map(monthShort), datasets: [
    { type: "line", label: "National", data: matrix.national, borderColor: C.malachite, backgroundColor: C.malachite, tension: 0.3, pointRadius: 2, order: 0 },
    { type: "bar", label: "Provincial range", data: lows.map((lo, i) => [lo, highs[i]]), backgroundColor: "rgba(224,123,36,0.25)",
      borderColor: C.copper, borderWidth: { top: 2, bottom: 2, left: 0, right: 0 }, borderSkipped: false, borderRadius: 2, barPercentage: 0.55, order: 1 },
  ] }, options: { interaction: { mode: "index", intersect: false },
    plugins: { tooltip: { callbacks: { label: c => c.dataset.type === "bar"
      ? ` Lowest ${c.raw[0].toFixed(1)}%, highest ${c.raw[1].toFixed(1)}% (gap ${(c.raw[1] - c.raw[0]).toFixed(1)} pts)`
      : ` National: ${c.parsed.y.toFixed(1)}%` } } },
    scales: { y: { beginAtZero: false, grace: "5%", ticks: { callback: v => `${v}%` } }, x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 6 } } } } });

  return [
    el("div", { class: "grid grid-3-2 top" }, mapPanel, el("div", { class: "stack" }, detail, detailChart.panel)),
    el("div", { class: "grid grid-1-1" }, quad.panel, rankPanel.panel),
    el("div", { class: "grid grid-1-1" }, slope.panel, spread.panel),
    heat,
  ];
}
