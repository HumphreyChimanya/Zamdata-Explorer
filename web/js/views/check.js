import { el, fmtValue, getJSON, monthLong } from "../lib.js";

const VERDICTS = {
  match: "Matches the published figure", close: "Close, but not exact", mismatch: "Does not match",
  not_found: "No published figure", unclear: "Couldn't read that claim",
};
const SHORT = { match: "Matches", close: "Close", mismatch: "Does not match", not_found: "Not found", unclear: "Unclear", lookup: "Published figure" };
const EXAMPLES = [
  "Inflation in Lusaka was 12% in May 2026",
  "Food inflation was 9% in May 2026",
  "Zambia had a K3 billion trade surplus in August 2026",
  "Copperbelt inflation in October 2026",
];

// Checks are kept in this browser only, so a reviewer can see what they tried.
const KEY = "zamdata.checks";
const loadHistory = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const saveHistory = h => { try { localStorage.setItem(KEY, JSON.stringify(h.slice(0, 20))); } catch { /* storage unavailable */ } };

export function renderVerdict(v) {
  const lookup = v.verdict === "match" && v.claim?.value == null;
  const kind = lookup ? "match" : v.verdict;
  const box = el("div", { class: `verdict ${kind}` },
    el("p", { class: "verdict-word" }, lookup ? "Published figure" : VERDICTS[v.verdict] || v.verdict));
  if (v.official_value != null) {
    const area = v.claim.geo === "Zambia" ? "Zambia" : v.claim.geo;
    box.append(
      el("p", { class: "verdict-text" }, `${area}, ${monthLong(v.official_period)}`),
      el("div", { class: "verdict-figures" },
        v.claim.value != null ? el("div", { class: `claimed ${v.verdict === "match" ? "ok" : ""}` },
          el("span", {}, "Claimed"), el("b", {}, fmtValue(v.claim.value, v.unit))) : null,
        el("div", {}, el("span", {}, "Published"), el("b", {}, fmtValue(v.official_value, v.unit)))));
    if (!v.claim.period) box.append(el("p", { class: "verdict-text small" }, "No month was given, so the latest published month was used."));
  } else {
    box.append(el("p", { class: "verdict-text" }, v.message));
  }
  if (v.source) {
    const q = v.source.snippet ? v.source.snippet.charAt(0).toUpperCase() + v.source.snippet.slice(1) : null;
    box.append(el("p", { class: "verdict-source" },
      `Source: ${v.source.document}, page ${v.source.page}${v.is_demo ? " (demonstration data)" : ""}`, q ? el("q", {}, q) : null));
  }
  return box;
}

export default async function check() {
  let history = loadHistory();
  const input = el("input", { id: "claim", type: "text", maxlength: "500", required: true, autocomplete: "off",
    placeholder: "Inflation in Lusaka was 12% in May 2026" });
  const button = el("button", { type: "submit" }, "Check claim");
  const result = el("div", { class: "check-result", "aria-live": "polite" },
    el("div", { class: "verdict idle" }, el("p", { class: "verdict-word" }, "Waiting for a claim"),
      el("p", { class: "verdict-text" }, "The verdict, the published figure and the bulletin page it comes from will appear here.")));
  const historyBox = el("div");

  const drawHistory = () => {
    historyBox.replaceChildren(history.length ? el("section", { class: "panel" },
      el("header", { class: "panel-head" }, el("div", {}, el("h3", {}, "Your recent checks"), el("p", { class: "panel-note" }, "Kept in this browser only")),
        el("div", { class: "panel-actions" }, el("button", { type: "button", class: "linkbtn", onclick: () => { history = []; saveHistory(history); drawHistory(); } }, "Clear"))),
      el("div", { class: "table-wrap flush" }, el("table", { class: "data" },
        el("thead", {}, el("tr", {}, el("th", {}, "Claim"), el("th", {}, "Result"), el("th", { class: "num" }, "Published"), el("th", {}, "Source"))),
        el("tbody", {}, history.map(h => el("tr", {},
          el("td", {}, el("button", { type: "button", class: "linkbtn", onclick: () => { input.value = h.claim; form.requestSubmit(); } }, h.claim)),
          el("td", { class: `result-${h.kind}` }, SHORT[h.kind] || h.kind),
          el("td", { class: "num" }, h.published ?? "–"),
          el("td", { class: "src" }, h.source ?? ""))))))) : null);
  };

  const form = el("form", { id: "verify-form", onsubmit: async e => {
    e.preventDefault();
    button.disabled = true; button.textContent = "Checking";
    try {
      const v = await getJSON("/api/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ claim: input.value }) });
      result.replaceChildren(renderVerdict(v));
      const kind = v.verdict === "match" && v.claim?.value == null ? "lookup" : v.verdict;
      history = [{ claim: input.value, kind, published: v.official_value != null ? fmtValue(v.official_value, v.unit) : null,
        source: v.source ? `${v.source.document}, p. ${v.source.page}` : null }, ...history.filter(h => h.claim !== input.value)];
      saveHistory(history); drawHistory();
    } catch (err) {
      result.replaceChildren(el("div", { class: "verdict unclear" }, el("p", { class: "verdict-word" }, "Check failed"),
        el("p", { class: "verdict-text" }, `${err.message}. Try again in a moment.`)));
    } finally {
      button.disabled = false; button.textContent = "Check claim";
    }
  } }, el("label", { class: "sr", for: "claim" }, "Claim to check"), input, button);

  drawHistory();
  return [
    el("section", { class: "check" },
      el("div", { class: "check-ask" },
        el("h2", {}, "Check a number before you share it"),
        el("p", {}, "Paste a statistic from a post, a speech or a news story. It is compared with the published figure for that month and area."),
        form,
        el("div", { class: "examples", "aria-label": "Examples" }, el("span", {}, "Try:"),
          EXAMPLES.map(x => el("button", { type: "button", class: "example", onclick: () => { input.value = x; form.requestSubmit(); } }, x)))),
      result),
    el("section", { class: "panel how" },
      el("h3", {}, "How the check works"),
      el("ol", {},
        el("li", {}, "The claim is read for an indicator (inflation, food, non-food, monthly, exports, imports, trade balance), an area and a month."),
        el("li", {}, "The published figure for that indicator, area and month is looked up. Numbers always come from the bulletins, never from a language model."),
        el("li", {}, "Within 0.05 is a match. Within half a percentage point is close. Anything else does not match."))),
    historyBox,
  ];
}
