import { icon, INDICATOR_LABEL, downloadText, el, fmtValue, getJSON, monthLong, monthShort, plural, qs, source, table } from "../lib.js";

const PROVINCIAL = new Set(["cpi_annual"]); // indicators published by province

export default async function explorer({ state, params, navigate }) {
  const indicators = await getJSON("/api/indicators");
  const pick = (key, fallback) => (params.get(key) ? params.get(key).split(",").filter(Boolean) : fallback);
  const selInd = pick("ind", ["cpi_annual"]).filter(c => indicators.some(i => i.code === c));
  const selGeo = pick("areas", ["Zambia"]).filter(g => state.meta.areas.includes(g));
  const from = state.periods.includes(params.get("from")) ? params.get("from") : state.periods[0];
  const to = state.periods.includes(params.get("to")) ? params.get("to") : state.periods.at(-1);

  const update = changes => navigate("explorer", {
    ind: (changes.ind ?? selInd).join(","), areas: (changes.areas ?? selGeo).join(","),
    from: changes.from ?? from, to: changes.to ?? to,
  });
  const toggleIn = (list, v, on) => (on ? [...new Set([...list, v])] : list.filter(x => x !== v));

  const query = { indicator: selInd, geo: selGeo, start: from, end: to };
  const rows = selInd.length && selGeo.length ? await getJSON(`/api/observations?${qs(query)}`) : [];
  const apiPath = `/api/observations?${qs(query)}`;
  const apiUrl = `${location.origin}${apiPath}`;

  const indicatorBoxes = el("fieldset", { class: "pickers" }, el("legend", {}, "Indicators"),
    indicators.map(i => el("label", { class: "pick" },
      el("input", { type: "checkbox", checked: selInd.includes(i.code), onchange: e => update({ ind: toggleIn(selInd, i.code, e.target.checked) }) }),
      INDICATOR_LABEL[i.code] || i.name, el("small", {}, PROVINCIAL.has(i.code) ? "National and provinces" : "National"))));

  const provinces = state.meta.areas.filter(a => a !== "Zambia");
  const areaBoxes = el("fieldset", { class: "pickers" }, el("legend", {}, "Areas"),
    el("div", { class: "picker-actions" },
      el("button", { type: "button", class: "linkbtn", onclick: () => update({ areas: ["Zambia", ...provinces] }) }, "All areas"),
      el("button", { type: "button", class: "linkbtn", onclick: () => update({ areas: ["Zambia"] }) }, "National only")),
    state.meta.areas.map(a => el("label", { class: "pick" },
      el("input", { type: "checkbox", checked: selGeo.includes(a), onchange: e => update({ areas: toggleIn(selGeo, a, e.target.checked) }) }),
      a === "Zambia" ? "Zambia (national)" : a)));

  const periodSel = (value, key) => el("select", { onchange: e => {
    const v = e.target.value;
    update(key === "from" ? { from: v, to: to < v ? v : to } : { to: v, from: from > v ? v : from });
  } }, state.periods.map(p => el("option", { value: p, selected: p === value }, monthShort(p))));
  const rangeBox = el("fieldset", { class: "pickers" }, el("legend", {}, "Period"),
    el("label", { class: "filter" }, el("span", {}, "From"), periodSel(from, "from")),
    el("label", { class: "filter" }, el("span", {}, "To"), periodSel(to, "to")));

  const provincialOnly = selInd.length && selInd.every(c => !PROVINCIAL.has(c)) && selGeo.some(g => g !== "Zambia");
  const copy = el("button", { type: "button", class: "btn", onclick: async e => {
    try { await navigator.clipboard.writeText(apiUrl); e.target.textContent = "Copied"; } catch { e.target.textContent = "Select and copy"; }
  } }, "Copy");

  const results = el("section", { class: "panel" },
    el("header", { class: "panel-head" },
      el("div", {}, el("h3", {}, plural(rows.length, "figure")),
        el("p", { class: "panel-note" }, `${monthShort(from)} to ${monthShort(to)}`)),
      el("div", { class: "panel-actions" },
        el("a", { class: "btn", href: `/api/observations?${qs({ ...query, format: "csv" })}` }, icon("download"), "Download CSV"),
        el("button", { type: "button", class: "btn", onclick: () => downloadText(JSON.stringify(rows, null, 2), "zamdata_observations.json", "application/json") }, icon("download"), "Download JSON"))),
    el("div", { class: "apiline" }, el("span", {}, "API"), el("code", {}, apiPath), copy),
    provincialOnly ? el("p", { class: "notice" }, "Only annual inflation is published by province. Other indicators show national figures only.") : null,
    table({ className: "flush tall", rows, empty: "Choose at least one indicator and one area.", columns: [
      { label: "Indicator", render: r => INDICATOR_LABEL[r.indicator] || r.name },
      { label: "Area", key: "geo" },
      { label: "Month", render: r => monthLong(r.period) },
      { label: "Value", num: true, render: r => fmtValue(r.value, r.unit) },
      { label: "Source", cls: "src", render: r => source(r.source) },
    ] }));

  return el("div", { class: "explorer" },
    el("aside", { class: "explorer-controls", "aria-label": "Choose data" }, indicatorBoxes, areaBoxes, rangeBox),
    results);
}
