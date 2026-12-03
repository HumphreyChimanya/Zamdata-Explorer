"""Extract figures from ZamStats Monthly Bulletin PDFs.

Two strategies:
  1. Sentence patterns — the bulletin's narrative uses fixed phrasing, e.g.
     "Annual inflation for May 2026 was recorded at 6.6 percent ...".
  2. Tables — provincial inflation is read from tables (pdfplumber), with a
     line-by-line text fallback when table detection fails.

Patterns live in PATTERNS so they can be adjusted when the bulletin layout
changes, without touching the rest of the pipeline. Every match keeps the page
number and the exact text it was read from.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass, field

from .reference import MONTHS, NATIONAL, normalise_province, period_str

DEMO_MARKER = "DEMONSTRATION DATA"

MONTH_RE = r"(?P<month>" + "|".join(sorted(MONTHS, key=len, reverse=True)) + r")\.?"
YEAR_RE = r"(?P<year>20\d\d)"
NUM_RE = r"(?P<value>-?\d+(?:\.\d+)?)"
PCT_RE = NUM_RE + r"\s*(?:percent|per\s*cent|%)"
VERB_RE = (
    r"(?:was\s+recorded\s+at|were\s+recorded\s+at|declined\s+to|decreased\s+to|dropped\s+to|"
    r"fell\s+to|eased\s+to|slowed\s+to|increased\s+to|rose\s+to|went\s+up\s+to|"
    r"remained\s+at|stood\s+at|was\s+at|amounted\s+to|was|were)"
)
WHEN_RE = rf"(?:for|in)\s+(?:the\s+month\s+of\s+)?{MONTH_RE}(?:\s*,?\s*{YEAR_RE})?"


def _p(s: str) -> re.Pattern:
    return re.compile(s, re.IGNORECASE)


# (indicator, sign, compiled pattern). sign = -1 flips the value (trade deficit).
PATTERNS: list[tuple[str, int, re.Pattern]] = [
    # "Annual inflation for May 2026 was recorded at 6.6 percent"
    ("cpi_annual", 1, _p(rf"(?<!food\s)(?<!non-food\s)annual\s+(?:rate\s+of\s+)?inflation(?:\s+rate)?\s+{WHEN_RE}\s+{VERB_RE}\s+{PCT_RE}")),
    # "annual inflation rate declined to 6.2 percent in August 2026"
    ("cpi_annual", 1, _p(rf"(?<!food\s)(?<!non-food\s)annual\s+inflation(?:\s+rate)?\s+{VERB_RE}\s+{PCT_RE}\s+{WHEN_RE}")),
    ("cpi_food_annual", 1, _p(rf"(?<!non-)(?<!non\s)food\s+inflation(?:\s+rate)?\s+{WHEN_RE}\s+{VERB_RE}\s+{PCT_RE}")),
    ("cpi_food_annual", 1, _p(rf"(?<!non-)(?<!non\s)food\s+inflation(?:\s+rate)?\s+{VERB_RE}\s+{PCT_RE}\s+{WHEN_RE}")),
    ("cpi_nonfood_annual", 1, _p(rf"non-?\s?food\s+inflation(?:\s+rate)?\s+{WHEN_RE}\s+{VERB_RE}\s+{PCT_RE}")),
    ("cpi_nonfood_annual", 1, _p(rf"non-?\s?food\s+inflation(?:\s+rate)?\s+{VERB_RE}\s+{PCT_RE}\s+{WHEN_RE}")),
    ("cpi_monthly", 1, _p(rf"monthly\s+inflation(?:\s+rate)?\s+{WHEN_RE}\s+{VERB_RE}\s+{PCT_RE}")),
    # "trade surplus of K4.1 billion in July 2026" / "K4.1 billion trade surplus in July 2026"
    ("trade_balance", 1, _p(rf"trade\s+surplus\s+(?:of\s+)?K\s?{NUM_RE}\s+billion\s+{WHEN_RE}")),
    ("trade_balance", 1, _p(rf"K\s?{NUM_RE}\s+billion\s+trade\s+surplus\s+{WHEN_RE}")),
    ("trade_balance", -1, _p(rf"trade\s+deficit\s+(?:of\s+)?K\s?{NUM_RE}\s+billion\s+{WHEN_RE}")),
    ("trade_balance", -1, _p(rf"K\s?{NUM_RE}\s+billion\s+trade\s+deficit\s+{WHEN_RE}")),
    ("exports", 1, _p(rf"(?:total\s+)?export(?:s|\s+earnings)\s+{WHEN_RE}\s+{VERB_RE}\s+K\s?{NUM_RE}\s+billion")),
    ("imports", 1, _p(rf"(?:total\s+)?import(?:s|\s+bill)\s+{WHEN_RE}\s+{VERB_RE}\s+K\s?{NUM_RE}\s+billion")),
]

PROVINCIAL_HEADING = _p(r"provincial\s+(?:annual\s+)?inflation")
BULLETIN_PERIOD = _p(rf"(?:bulletin|statistics)\D{{0,40}}?{MONTH_RE}\s*,?\s*{YEAR_RE}")


@dataclass
class Observation:
    indicator: str
    geo: str
    period: str
    value: float
    page: int
    snippet: str


@dataclass
class ParseResult:
    observations: list[Observation] = field(default_factory=list)
    period: str | None = None
    is_demo: bool = False
    pages: int = 0
    warnings: list[str] = field(default_factory=list)


def _clean(text: str) -> str:
    text = text.replace("‑", "-").replace("–", "-").replace(" ", " ")
    return re.sub(r"\s+", " ", text)


def _snippet(text: str, start: int, end: int) -> str:
    """The sentence the value was read from, starting at the match and ending at the next full stop."""
    stop = text.find(". ", end)
    stop = len(text) if stop == -1 or stop - end > 120 else stop + 1
    return text[start:stop].strip()


def parse_sentences(text: str, page: int, default_year: int | None) -> list[Observation]:
    """Apply the sentence patterns to one page of cleaned text."""
    found: list[Observation] = []
    for indicator, sign, pattern in PATTERNS:
        for m in pattern.finditer(text):
            month = MONTHS[m.group("month").lower()]
            year = int(m.group("year")) if m.group("year") else default_year
            if year is None:
                continue
            found.append(
                Observation(
                    indicator=indicator,
                    geo=NATIONAL,
                    period=period_str(year, month),
                    value=sign * float(m.group("value")),
                    page=page,
                    snippet=_snippet(text, m.start(), m.end()),
                )
            )
    return found


def parse_provincial_rows(rows: list[list[str | None]], page: int, period: str) -> list[Observation]:
    """Rows look like ['Lusaka', '7.9', '8.5']. The last number is the reference month."""
    out = []
    for row in rows:
        cells = [(c or "").strip() for c in row]
        if not cells:
            continue
        province = normalise_province(cells[0])
        if not province:
            continue
        numbers = [c for c in cells[1:] if re.fullmatch(r"-?\d+(?:\.\d+)?", c)]
        if not numbers:
            continue
        out.append(
            Observation(
                indicator="cpi_annual",
                geo=province,
                period=period,
                value=float(numbers[-1]),
                page=page,
                snippet=" | ".join(cells),
            )
        )
    return out


def _province_lines(raw_text: str) -> list[list[str]]:
    """Text fallback: 'North-Western 5.1 4.8' -> ['North-Western', '5.1', '4.8']."""
    rows = []
    for line in raw_text.splitlines():
        m = re.match(r"^\s*([A-Za-z][A-Za-z\- ]+?)\s+((?:-?\d+(?:\.\d+)?\s*)+)$", line)
        if m:
            rows.append([m.group(1)] + m.group(2).split())
    return rows


def detect_period(first_page: str, observations: list[Observation]) -> str | None:
    m = BULLETIN_PERIOD.search(first_page)
    if m and m.group("year"):
        return period_str(int(m.group("year")), MONTHS[m.group("month").lower()])
    national = [o.period for o in observations if o.indicator == "cpi_annual"]
    return max(national) if national else None


def parse_pdf(path: str) -> ParseResult:
    import pdfplumber  # imported here so the rest of the package works without it

    result = ParseResult()
    pages_raw: list[str] = []
    with pdfplumber.open(path) as pdf:
        result.pages = len(pdf.pages)
        tables_by_page: dict[int, list] = {}
        for i, page in enumerate(pdf.pages, start=1):
            raw = page.extract_text() or ""
            pages_raw.append(raw)
            if PROVINCIAL_HEADING.search(raw):
                tables_by_page[i] = page.extract_tables() or []

    full = _clean(" ".join(pages_raw))
    result.is_demo = DEMO_MARKER.lower() in full.lower()

    # A year-less mention ("non-food inflation for May was ...") inherits the
    # most common year on the page.
    for i, raw in enumerate(pages_raw, start=1):
        text = _clean(raw)
        years = Counter(re.findall(r"\b(20\d\d)\b", text))
        default_year = int(years.most_common(1)[0][0]) if years else None
        result.observations.extend(parse_sentences(text, i, default_year))

    result.period = detect_period(_clean(pages_raw[0]) if pages_raw else "", result.observations)

    if tables_by_page and result.period is None:
        result.warnings.append("Provincial table found but bulletin month unknown; skipped.")
    elif result.period:
        for page_no, tables in tables_by_page.items():
            rows = [row for t in tables for row in t]
            provincial = parse_provincial_rows(rows, page_no, result.period)
            if not provincial:
                provincial = parse_provincial_rows(_province_lines(pages_raw[page_no - 1]), page_no, result.period)
            if not provincial:
                result.warnings.append(f"Page {page_no}: provincial heading found but no rows parsed.")
            result.observations.extend(provincial)

    result.observations = _dedupe(result.observations, result.warnings)
    if not result.observations:
        result.warnings.append("No figures recognised. The bulletin layout may have changed; check PATTERNS.")
    return result


def _dedupe(obs: list[Observation], warnings: list[str]) -> list[Observation]:
    """Same figure is often quoted twice (summary + body). Keep the first; warn on conflicts."""
    seen: dict[tuple, Observation] = {}
    for o in obs:
        key = (o.indicator, o.geo, o.period)
        if key not in seen:
            seen[key] = o
        elif abs(seen[key].value - o.value) > 1e-9:
            warnings.append(
                f"Conflicting values for {o.indicator}/{o.geo}/{o.period}: "
                f"{seen[key].value} (p{seen[key].page}) vs {o.value} (p{o.page}); kept the first."
            )
    return list(seen.values())
