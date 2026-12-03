"""'Verify a statistic': check a claim against the stored official figures.

The claim is turned into a structured query (indicator, area, month, value).
Numbers in the answer always come from the database, never from a language
model. An optional local Ollama model can help read messy wording, but its
output is only used as a query and is validated before use.
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import asdict, dataclass

from .reference import INDICATORS, MONTHS, NATIONAL, PROVINCES, normalise_province, period_str

RATE_TOLERANCE = 0.05     # percentage points: 6.2 vs 6.20 is a match
MONEY_TOLERANCE = 0.05    # K billion


@dataclass
class Claim:
    indicator: str
    geo: str
    period: str | None
    value: float | None
    parsed_by: str = "rules"


@dataclass
class Verdict:
    verdict: str            # match | mismatch | close | not_found | unclear
    message: str
    claim: dict
    official_value: float | None = None
    official_period: str | None = None
    unit: str | None = None
    source: dict | None = None
    is_demo: bool = False


def parse_claim_rules(text: str) -> Claim | None:
    t = text.lower().replace("‑", "-")

    if re.search(r"non-?\s?food", t):
        indicator = "cpi_nonfood_annual"
    elif "food" in t:
        indicator = "cpi_food_annual"
    elif re.search(r"month(ly)?\s+(on\s+month\s+)?inflation|month-on-month", t):
        indicator = "cpi_monthly"
    elif re.search(r"trade\s+(surplus|deficit|balance)", t):
        indicator = "trade_balance"
    elif "export" in t:
        indicator = "exports"
    elif "import" in t:
        indicator = "imports"
    elif "inflation" in t or "cpi" in t or "prices" in t:
        indicator = "cpi_annual"
    else:
        return None

    geo = NATIONAL
    for p in sorted(PROVINCES, key=len, reverse=True):
        variants = {p.lower(), p.lower().replace("-", " "), p.lower().replace("-", "")}
        if any(re.search(rf"\b{re.escape(v)}\b", t) for v in variants):
            geo = p
            break

    period = None
    month_alt = "|".join(sorted(MONTHS, key=len, reverse=True))
    m = re.search(rf"\b({month_alt})\.?\s*,?\s*(20\d\d)\b", t)
    if m:
        period = period_str(int(m.group(2)), MONTHS[m.group(1)])

    value = None
    if indicator in ("trade_balance", "exports", "imports"):
        v = re.search(r"k\s?(-?\d+(?:\.\d+)?)\s*(billion|bn|million|m)\b", t)
        if v:
            value = float(v.group(1))
            if v.group(2) in ("million", "m"):
                value /= 1000.0
            if indicator == "trade_balance" and "deficit" in t:
                value = -abs(value)
    else:
        v = re.search(r"(-?\d+(?:\.\d+)?)\s*(%|percent|per\s*cent)", t)
        if v:
            value = float(v.group(1))
    return Claim(indicator, geo, period, value)


def parse_claim_llm(text: str) -> Claim | None:
    """Optional: ask a local Ollama model to structure the claim. Returns None on any problem."""
    url = os.environ.get("ZAMDATA_OLLAMA_URL")
    if not url:
        return None
    model = os.environ.get("ZAMDATA_OLLAMA_MODEL", "llama3.2")
    prompt = (
        "Turn this claim about Zambian statistics into JSON with keys "
        f"indicator (one of {list(INDICATORS)}), geo (one of {[NATIONAL] + PROVINCES}), "
        "period (YYYY-MM or null) and value (number or null; K billion for trade). "
        "Reply with JSON only.\nClaim: " + text
    )
    try:
        import httpx

        r = httpx.post(f"{url.rstrip('/')}/api/generate",
                       json={"model": model, "prompt": prompt, "stream": False, "format": "json"},
                       timeout=30)
        data = json.loads(r.json()["response"])
        indicator = data.get("indicator")
        geo = data.get("geo") or NATIONAL
        geo = NATIONAL if geo == NATIONAL else normalise_province(geo)
        period = data.get("period")
        value = data.get("value")
        if indicator not in INDICATORS or geo is None:
            return None
        if period is not None and not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])", str(period)):
            period = None
        value = float(value) if value is not None else None
        return Claim(indicator, geo, period, value, parsed_by="llm")
    except Exception:
        return None


def verify(conn, text: str) -> Verdict:
    claim = parse_claim_rules(text)
    if claim is None or claim.value is None:
        claim = parse_claim_llm(text) or claim
    if claim is None:
        return Verdict("unclear", "Couldn't tell which statistic this is about. "
                       "Try e.g. 'Inflation in Lusaka was 8.5% in May 2026'.", claim={})

    name, unit, *_ = INDICATORS[claim.indicator]
    if claim.period:
        row = conn.execute(
            """SELECT o.*, d.filename, d.source_url FROM observations o JOIN documents d ON d.id=o.document_id
               WHERE o.indicator_code=? AND o.geo=? AND o.period=?""",
            (claim.indicator, claim.geo, claim.period)).fetchone()
    else:
        row = conn.execute(
            """SELECT o.*, d.filename, d.source_url FROM observations o JOIN documents d ON d.id=o.document_id
               WHERE o.indicator_code=? AND o.geo=? ORDER BY o.period DESC LIMIT 1""",
            (claim.indicator, claim.geo)).fetchone()

    where = claim.geo if claim.geo != NATIONAL else "Zambia (national)"
    if row is None:
        when = claim.period or "any month"
        return Verdict("not_found", f"No published figure for {name[0].lower() + name[1:]}, {where}, {when} in the database.",
                       claim=asdict(claim), unit=unit)

    official = row["value"]
    source = {"document": row["filename"], "page": row["page"], "snippet": row["snippet"],
              "url": row["source_url"]}
    base = dict(claim=asdict(claim), official_value=official, official_period=row["period"],
                unit=unit, source=source, is_demo=bool(row["is_demo"]))
    period_note = "" if claim.period else f" (no month given; compared with the latest, {row['period']})"
    fmt = f"{official} {'percent' if unit == 'percent' else unit}"

    if claim.value is None:
        return Verdict("match", f"Official {name[0].lower() + name[1:]} for {where}, {row['period']}: {fmt}.", **base)

    tol = RATE_TOLERANCE if unit == "percent" else MONEY_TOLERANCE
    diff = claim.value - official
    if abs(diff) <= tol:
        return Verdict("match", f"Correct. Official {name[0].lower() + name[1:]} for {where}, {row['period']} "
                       f"was {fmt}{period_note}.", **base)
    if abs(diff) <= 0.5 and unit == "percent":
        return Verdict("close", f"Close but not exact: official figure is {fmt}, claim says "
                       f"{claim.value}{period_note}.", **base)
    return Verdict("mismatch", f"Does not match. Official {name[0].lower() + name[1:]} for {where}, {row['period']} "
                   f"was {fmt}; the claim says {claim.value}{period_note}.", **base)
