import { C, INDICATOR_LABEL, chartPanel, el, figures, getJSON, monthShort, plural, table } from "../lib.js";

const RULE_NAMES = {
  out_of_range: "Plausible range", large_jump: "Month-on-month change", trade_identity: "Exports minus imports equals balance",
  national_outside_provincial_range: "National within provincial range", missing_provinces: "All ten provinces present",
  revision: "Revision recorded", parser: "Reading the PDF",
};
const RESULT = { error: "Rejected", warning: "Check", info: "Note" };

export default async function quality({ params, navigate, state }) {
  const q = await getJSON("/api/quality");
  const filter = ["error", "warning", "info"].includes(params.get("show")) ? params.get("show") : "all";
  const n = s => q.summary[s] || 0;
  const issues = filter === "all" ? q.issues : q.issues.filter(i => i.severity === filter);

  const chip = (key, label, count) => el("button", { type: "button", class: `chip ${filter === key ? "on" : ""}`, "aria-pressed": String(filter === key),
    onclick: () => navigate("quality", { show: key === "all" ? null : key }) }, `${label} (${count})`);

  // What happened to every figure read from the bulletins
  const flagged = new Set(q.issues.filter(i => i.severity === "warning" && i.indicator_code).map(i => `${i.indicator_code}|${i.geo}|${i.period}`)).size;
  const parts = [
    ["Stored, no issues", state.meta.observations - flagged, C.verdigris],
    ["Stored, flagged to check", flagged, C.amber],
    ["Rejected", n("error"), C.red],
  ];
  const donut = chartPanel({ title: "Every figure read", height: 220, filename: "quality_outcomes",
    note: `${plural(state.meta.observations + n("error"), "figure")} read from ${plural(q.documents.length, "bulletin")}` });
  donut.set({ type: "doughnut", data: { labels: parts.map(p => p[0]), datasets: [{ data: parts.map(p => p[1]),
    backgroundColor: parts.map(p => p[2]), borderColor: "#fff", borderWidth: 2, hoverOffset: 6 }] },
    options: { cutout: "64%", plugins: { legend: { position: "right", align: "center", labels: { padding: 14,
      generateLabels: ch => ch.data.labels.map((l, i) => ({ text: `${l}: ${ch.data.datasets[0].data[i]}`, fillStyle: ch.data.datasets[0].backgroundColor[i], strokeStyle: "#fff", index: i })) } },
      tooltip: { callbacks: { label: c => ` ${c.label}: ${c.parsed}` } } } } });

  // Issues by check
  const byRule = {};
  for (const i of q.issues) byRule[i.rule] = (byRule[i.rule] || 0) + 1;
  const rules = Object.entries(byRule).sort((a, b) => b[1] - a[1]);
  const ruleChart = chartPanel({ title: "Results by check", height: 220, filename: "quality_by_check", note: "How many times each check produced a result" });
  ruleChart.set({ type: "bar", data: { labels: rules.map(([r]) => RULE_NAMES[r] || r), datasets: [{ label: "Results", data: rules.map(([, v]) => v),
    backgroundColor: rules.map(([r]) => { const sev = q.issues.find(i => i.rule === r)?.severity; return sev === "error" ? C.red : sev === "warning" ? C.amber : C.slate; }), barThickness: 18 }] },
    options: { indexAxis: "y", plugins: { legend: { display: false } }, scales: { x: { ticks: { precision: 0 } }, y: { grid: { display: false } } } } });

  return [
    figures([
      { label: "Bulletins checked", value: q.documents.length, sub: `${plural(state.meta.observations, "figure")} stored` },
      { label: "Rejected", value: n("error"), sub: "Impossible values, not stored" },
      { label: "To check by hand", value: n("warning"), sub: "Stored, but flagged" },
      { label: "Revisions", value: q.revisions.length, sub: "Old values kept" },
    ]),
    el("div", { class: "grid grid-1-1" }, donut.panel, ruleChart.panel),
    el("section", { class: "panel" },
      el("header", { class: "panel-head" },
        el("div", {}, el("h3", {}, "Check results"), el("p", { class: "panel-note" }, "Every figure is checked before it is stored. Rejected values never reach the charts.")),
        el("div", { class: "chips" }, chip("all", "All", q.issues.length), chip("error", "Rejected", n("error")), chip("warning", "Check", n("warning")), chip("info", "Notes", n("info")))),
      table({ className: "flush", rows: issues, empty: "Nothing in this category.", columns: [
        { label: "Result", cls: r => `result ${r.severity}`, render: r => RESULT[r.severity] || r.severity },
        { label: "Check", render: r => RULE_NAMES[r.rule] || r.rule },
        { label: "What was found", key: "message" },
        { label: "Bulletin", cls: "src", render: r => r.filename || "" },
      ] })),
    el("section", { class: "panel" },
      el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Revision history"),
        el("p", { class: "panel-note" }, "When a later bulletin changes a figure, the earlier value is kept here"))),
      table({ className: "flush", rows: q.revisions, empty: "No figures have been revised.", columns: [
        { label: "Indicator", render: r => INDICATOR_LABEL[r.indicator_code] || r.indicator_code },
        { label: "Area", key: "geo" },
        { label: "Month", render: r => monthShort(r.period) },
        { label: "Was", num: true, render: r => r.old_value.toFixed(1) },
        { label: "Now", num: true, render: r => r.new_value.toFixed(1) },
        { label: "Recorded", render: r => new Date(r.revised_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) },
      ] })),
    el("section", { class: "panel how" },
      el("h3", {}, "The checks"),
      el("dl", { class: "rules" },
        Object.entries({
          "Plausible range": "Each indicator has a believable range. A value outside it, such as 85% inflation, is rejected as a reading or typing error.",
          "Month-on-month change": "An annual rate that moves more than 5 points in one month is stored but flagged.",
          "Exports minus imports equals balance": "The three trade figures must agree, allowing for rounding.",
          "National within provincial range": "The national rate should sit between the lowest and highest provincial rates.",
          "All ten provinces present": "A note is made when a province is missing from the provincial table.",
          "Revision recorded": "A changed figure replaces the old one, which is kept in the history above.",
        }).map(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]))),
  ];
}
