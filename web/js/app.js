// ZamData Explorer: routing, shared filters and page shell.
import { destroyCharts, el, getJSON, monthShort, plural, setRetryListener, setupCharts, svgEl } from "./lib.js";
import overview from "./views/overview.js";
import inflation from "./views/inflation.js";
import provinces from "./views/provinces.js";
import trade from "./views/trade.js";
import check from "./views/check.js";
import explorer from "./views/explorer.js";
import quality from "./views/quality.js";
import bulletins from "./views/bulletins.js";

// Each page declares which shared filters it uses.
const PAGES = [
  { path: "", label: "Overview", view: overview, filters: [] },
  { path: "inflation", label: "Inflation", view: inflation, filters: ["range", "geo"] },
  { path: "provinces", label: "Provinces", view: provinces, filters: ["range"] },
  { path: "trade", label: "Trade", view: trade, filters: ["range"] },
  { path: "check", label: "Check a claim", view: check, filters: [] },
  { path: "explorer", label: "Data explorer", view: explorer, filters: [] },
  { path: "quality", label: "Data quality", view: quality, filters: [] },
  { path: "bulletins", label: "Bulletins", view: bulletins, filters: [] },
];

const ICONS = {
  "": "M3 13h7V3H3v10zm0 8h7v-6H3v6zm11 0h7V11h-7v10zm0-18v6h7V3h-7z",
  inflation: "M3 17l6-6 4 4 8-8M15 7h6v6",
  provinces: "M4 5l5-2 6 2 5-2v16l-5 2-6-2-5 2V5zm5-2v16m6-14v16",
  trade: "M7 7h13l-3-3M17 17H4l3 3",
  check: "M9 12l2 2 4-4M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z",
  explorer: "M4 6h16M4 12h16M4 18h10",
  quality: "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7l8-4zm-3 9l2 2 4-4",
  bulletins: "M7 3h7l5 5v13H7V3zm7 0v5h5",
};

export const state = { meta: null, periods: [], from: null, to: null, geo: "Zambia" };

function parseHash() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  return { path, params: new URLSearchParams(query) };
}

/** Change shared filters and re-render; filters live in the URL so views can be bookmarked. */
export function navigate(path, params = {}) {
  const page = PAGES.find(p => p.path === path) || PAGES[0];
  const q = new URLSearchParams();
  if (page.filters.includes("range")) {
    if (params.from ?? state.from) q.set("from", params.from ?? state.from);
    if (params.to ?? state.to) q.set("to", params.to ?? state.to);
  }
  if (page.filters.includes("geo") && (params.geo ?? state.geo) !== "Zambia") q.set("geo", params.geo ?? state.geo);
  const shared = [...(page.filters.includes("range") ? ["from", "to"] : []), ...(page.filters.includes("geo") ? ["geo"] : [])];
  // Keep the page's own settings (e.g. which series are shown) unless they are being changed.
  const current = parseHash();
  const merged = current.path === page.path ? { ...Object.fromEntries(current.params), ...params } : params;
  for (const [k, v] of Object.entries(merged)) if (!shared.includes(k) && v != null && v !== "") q.set(k, v);
  const hash = `#/${page.path}${q.toString() ? `?${q}` : ""}`;
  if (location.hash === hash) render(); else location.hash = hash;
}

function renderNav(active) {
  document.getElementById("nav").replaceChildren(...PAGES.map(p => {
    const icon = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
    icon.append(svgEl("path", { d: ICONS[p.path] }));
    return el("a", { href: `#/${p.path}`, class: p.path === active ? "active" : null, "aria-current": p.path === active ? "page" : null },
      icon, el("span", {}, p.label));
  }));
}

function renderFilters(page) {
  const form = document.getElementById("filters");
  const parts = [];
  const option = (p, sel) => el("option", { value: p, selected: p === sel }, monthShort(p));
  if (page.filters.includes("range")) {
    const from = el("select", { id: "f-from", onchange: e => {
      const v = e.target.value; navigate(page.path, { from: v, to: state.to < v ? v : state.to });
    } }, state.periods.map(p => option(p, state.from)));
    const to = el("select", { id: "f-to", onchange: e => {
      const v = e.target.value; navigate(page.path, { to: v, from: state.from > v ? v : state.from });
    } }, state.periods.map(p => option(p, state.to)));
    parts.push(el("label", { class: "filter" }, el("span", {}, "From"), from),
               el("label", { class: "filter" }, el("span", {}, "To"), to));
  }
  if (page.filters.includes("geo")) {
    const geo = el("select", { id: "f-geo", onchange: e => navigate(page.path, { geo: e.target.value }) },
      state.meta.areas.map(a => el("option", { value: a, selected: a === state.geo }, a === "Zambia" ? "Zambia (national)" : a)));
    parts.push(el("label", { class: "filter" }, el("span", {}, "Area"), geo));
  }
  if (page.filters.includes("range") && (state.from !== state.periods[0] || state.to !== state.periods.at(-1) || state.geo !== "Zambia")) {
    parts.push(el("button", { type: "button", class: "btn reset", onclick: () =>
      navigate(page.path, { from: state.periods[0], to: state.periods.at(-1), geo: "Zambia" }) }, "Reset"));
  }
  form.replaceChildren(...parts);
  form.hidden = parts.length === 0;
}

let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const { path, params } = parseHash();
  const page = PAGES.find(p => p.path === path) || PAGES[0];
  const valid = p => p && state.periods.includes(p);
  state.from = valid(params.get("from")) ? params.get("from") : state.periods[0];
  state.to = valid(params.get("to")) ? params.get("to") : state.periods.at(-1);
  if (state.from > state.to) [state.from, state.to] = [state.to, state.from];
  state.geo = state.meta.areas.includes(params.get("geo")) ? params.get("geo") : "Zambia";

  renderNav(page.path);
  renderFilters(page);
  document.getElementById("page-title").textContent = page.label;
  document.getElementById("page-sub").textContent =
    page.filters.includes("range") ? `${monthShort(state.from)} to ${monthShort(state.to)}` : "";
  document.title = page.path ? `${page.label} · ZamData Explorer` : "ZamData Explorer";

  destroyCharts();
  const content = document.getElementById("content");
  content.replaceChildren(el("p", { class: "loading" }, "Loading figures"));
  try {
    const nodes = await page.view({ state, params, navigate });
    if (seq !== renderSeq) return; // a newer navigation started
    content.replaceChildren(...[nodes].flat());
  } catch (err) {
    if (seq !== renderSeq) return;
    content.replaceChildren(el("div", { class: "notice error" }, `This page couldn't load: ${err.message}. Refresh to try again.`));
    console.error(err);
  }
  if (document.activeElement?.tagName === "A") content.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

async function main() {
  setupCharts();
  await document.fonts?.ready;
  const content = document.getElementById("content");
  content.replaceChildren(el("p", { class: "loading" }, "Loading figures"));
  setRetryListener(() => {
    const msg = content.querySelector(".loading");
    if (msg) msg.textContent = "The server is starting up. This can take up to a minute on the first visit";
  });
  const [meta, periods] = await Promise.all([getJSON("/api/meta"), getJSON("/api/periods")]);
  state.meta = meta;
  state.periods = periods;
  document.getElementById("status").textContent =
    meta.latest_period ? `Latest bulletin ${monthShort(meta.latest_period)}` : "No bulletins loaded";
  document.getElementById("meta").textContent =
    `${plural(meta.documents, "bulletin")}, ${plural(meta.observations, "figure")}`;
  if (!periods.length) {
    document.getElementById("content").replaceChildren(el("div", { class: "notice" },
      "No bulletins loaded yet. Run python -m zamdata.ingest \"data/raw/*.pdf\" and refresh."));
    return;
  }
  addEventListener("hashchange", render);
  render();
}

main().catch(err => {
  document.getElementById("content").replaceChildren(el("div", { class: "notice error" },
    `Could not load the data: ${err.message}. Refresh the page to try again.`));
});
