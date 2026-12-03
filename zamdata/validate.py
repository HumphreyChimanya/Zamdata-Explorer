"""Data-quality rules run on every extracted figure before it is stored.

Severity:
  error   — value is rejected (not stored)
  warning — value is stored but flagged for a human to check
  info    — noted for the quality report
"""

from __future__ import annotations

from dataclasses import dataclass

from . import db
from .parser import Observation
from .reference import INDICATORS, NATIONAL, PROVINCES

# Largest believable month-on-month change in an annual rate, in percentage points.
MAX_JUMP_PP = 5.0


@dataclass
class Issue:
    severity: str
    rule: str
    message: str
    obs: Observation | None = None


def check_observation(conn, obs: Observation) -> list[Issue]:
    issues: list[Issue] = []
    spec = INDICATORS.get(obs.indicator)
    if spec is None:
        return [Issue("error", "unknown_indicator", f"Unknown indicator {obs.indicator}", obs)]
    name, unit, lo, hi = spec

    if obs.geo != NATIONAL and obs.geo not in PROVINCES:
        issues.append(Issue("error", "unknown_geo", f"Unknown area '{obs.geo}'", obs))

    if not (lo <= obs.value <= hi):
        issues.append(
            Issue(
                "error",
                "out_of_range",
                f"{name} for {obs.geo} {obs.period} = {obs.value} {unit} is outside the plausible "
                f"range {lo}..{hi}. Likely an extraction or typing error; not stored.",
                obs,
            )
        )
        return issues

    if unit == "percent" and obs.indicator != "cpi_monthly":
        prev, prev_period = db.previous_value(conn, obs.indicator, obs.geo, obs.period)
        if prev is not None and abs(obs.value - prev) > MAX_JUMP_PP:
            issues.append(
                Issue(
                    "warning",
                    "large_jump",
                    f"{name} for {obs.geo} moved {obs.value - prev:+.1f} pp "
                    f"({prev_period}: {prev} -> {obs.period}: {obs.value}). Check against the source page.",
                    obs,
                )
            )
    return issues


def check_consistency(observations: list[Observation]) -> list[Issue]:
    """Cross-figure checks within one bulletin."""
    issues: list[Issue] = []
    by_key = {(o.indicator, o.geo, o.period): o for o in observations}

    # exports - imports should equal the reported trade balance (allow rounding).
    for (ind, geo, period), bal in by_key.items():
        if ind != "trade_balance":
            continue
        ex = by_key.get(("exports", geo, period))
        im = by_key.get(("imports", geo, period))
        if ex and im and abs((ex.value - im.value) - bal.value) > 0.15:
            issues.append(
                Issue(
                    "warning",
                    "trade_identity",
                    f"Exports ({ex.value}) - imports ({im.value}) = {ex.value - im.value:.1f}, "
                    f"but trade balance reported as {bal.value} for {period}.",
                    bal,
                )
            )

    # National annual inflation should sit within the range of provincial rates.
    periods = {o.period for o in observations if o.indicator == "cpi_annual" and o.geo != NATIONAL}
    for period in periods:
        prov = [o.value for o in observations
                if o.indicator == "cpi_annual" and o.geo != NATIONAL and o.period == period]
        nat = by_key.get(("cpi_annual", NATIONAL, period))
        if nat and prov and not (min(prov) - 0.5 <= nat.value <= max(prov) + 0.5):
            issues.append(
                Issue(
                    "warning",
                    "national_outside_provincial_range",
                    f"National inflation {nat.value} for {period} is outside the provincial range "
                    f"{min(prov)}..{max(prov)}.",
                    nat,
                )
            )
        missing = sorted(set(PROVINCES) - {o.geo for o in observations
                                           if o.indicator == "cpi_annual" and o.period == period})
        if missing:
            issues.append(Issue("info", "missing_provinces",
                                f"{period}: no provincial inflation for {', '.join(missing)}."))
    return issues
