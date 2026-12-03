import { C, chartPanel, el, figures, getJSON, monthLong, monthShort, plural, table } from "../lib.js";

export default async function bulletins() {
  const docs = await getJSON("/api/documents");
  const figuresTotal = docs.reduce((t, d) => t + d.figures, 0);
  const pages = docs.reduce((t, d) => t + (d.pages || 0), 0);
  // One stacked bar per bulletin: what each file contributed
  const ordered = [...docs].sort((a, b) => (a.period + a.filename).localeCompare(b.period + b.filename));
  const label = d => `${monthShort(d.period)}${d.filename.includes("reissue") ? " (re-issue)" : ""}`;
  const stacked = chartPanel({ title: "What each bulletin contributed", height: 280, filename: "bulletin_contributions",
    note: "Figures stored, flagged for a hand check, and rejected, per file. A re-issue mostly confirms figures already stored." });
  stacked.set({ type: "bar", data: { labels: ordered.map(label), datasets: [
    { label: "Stored", data: ordered.map(d => d.figures - d.warnings), backgroundColor: C.verdigris },
    { label: "Flagged", data: ordered.map(d => d.warnings), backgroundColor: C.amber },
    { label: "Rejected", data: ordered.map(d => d.rejected), backgroundColor: C.red },
  ] }, options: { interaction: { mode: "index", intersect: false },
    scales: { x: { stacked: true, grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 8 } }, y: { stacked: true, ticks: { precision: 0 } } } } });

  return [
    figures([
      { label: "Bulletins loaded", value: docs.length, sub: docs.length ? `${monthLong(docs.at(-1).period)} to ${monthLong(docs[0].period)}` : "" },
      { label: "Pages read", value: pages },
      { label: "Figures taken", value: figuresTotal, sub: "Each linked to its page" },
      { label: "Demonstration files", value: docs.filter(d => d.is_demo).length, sub: "Synthetic, not official" },
    ]),
    stacked.panel,
    el("section", { class: "panel" },
      el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Bulletins"),
        el("p", { class: "panel-note" }, "Each file is fingerprinted (SHA-256) so the same bulletin is never loaded twice"))),
      table({ className: "flush", rows: docs, empty: "No bulletins loaded yet.", columns: [
        { label: "Bulletin month", render: d => (d.period ? monthLong(d.period) : "Unknown") },
        { label: "File", render: d => d.source_url ? el("a", { href: d.source_url, target: "_blank", rel: "noopener" }, d.filename) : d.filename },
        { label: "Pages", num: true, key: "pages" },
        { label: "Figures", num: true, key: "figures" },
        { label: "Rejected", num: true, cls: d => (d.rejected ? "bad" : ""), render: d => d.rejected },
        { label: "To check", num: true, cls: d => (d.warnings ? "warn" : ""), render: d => d.warnings },
        { label: "Loaded", render: d => new Date(d.ingested_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) },
        { label: "Fingerprint", cls: "src mono", render: d => `${d.sha256.slice(0, 12)}…` },
        { label: "Status", render: d => (d.is_demo ? el("span", { class: "tag demo" }, "Demo") : el("span", { class: "tag" }, "Official")) },
      ] })),
    el("section", { class: "panel how" },
      el("h3", {}, "Adding bulletins"),
      el("p", {}, "Download monthly bulletins from zamstats.gov.zm into data/raw, then run:"),
      el("pre", { class: "code" }, el("code", {}, 'python -m zamdata.ingest "data/raw/*.pdf" -v')),
      el("p", {}, `Re-running is safe: files already loaded are skipped, and a re-issued bulletin records revisions. ${plural(docs.length, "file")} loaded so far.`)),
  ];
}
