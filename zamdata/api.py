"""REST API + dashboard.

Run:  uvicorn zamdata.api:app --reload
Docs: http://localhost:8000/docs
"""

from __future__ import annotations

import csv
import io
import os
import threading
from dataclasses import asdict

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import __version__, db
from .reference import INDICATORS, NATIONAL, PROVINCES
from .verify import verify

WEB_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web")

app = FastAPI(
    title="ZamData Explorer API",
    version=__version__,
    description="Unofficial, machine-readable access to figures published in ZamStats Monthly "
                "Bulletins. Every value links to its source document and page.",
)

# SQLite connections must not be shared between threads that run at the same time.
# FastAPI runs these endpoints in a thread pool, so each thread opens its own.
_local = threading.local()
_override = None


def conn():
    if _override is not None:
        return _override
    c = getattr(_local, "conn", None)
    if c is None:
        c = _local.conn = db.connect(os.environ.get("ZAMDATA_DB"))
    return c


def set_connection(c) -> None:
    """Used by tests to point the API at an in-memory database."""
    global _override
    _override = c


def _check_indicator(code: str) -> None:
    if code not in INDICATORS:
        raise HTTPException(404, f"Unknown indicator '{code}'. See /api/indicators.")


def _check_geo(geo: str) -> None:
    if geo != NATIONAL and geo not in PROVINCES:
        raise HTTPException(404, f"Unknown area '{geo}'. Use 'Zambia' or one of {PROVINCES}.")


@app.get("/api/meta")
def meta():
    c = conn()
    docs = c.execute("SELECT COUNT(*) n, SUM(is_demo) demo, MAX(period) latest FROM documents").fetchone()
    obs = c.execute("SELECT COUNT(*) n FROM observations").fetchone()
    return {
        "version": __version__,
        "documents": docs["n"],
        "demo_documents": docs["demo"] or 0,
        "latest_period": docs["latest"],
        "first_period": c.execute("SELECT MIN(period) p FROM observations").fetchone()["p"],
        "last_period": c.execute("SELECT MAX(period) p FROM observations").fetchone()["p"],
        "observations": obs["n"],
        "areas": [NATIONAL] + PROVINCES,
        "disclaimer": "Unofficial tool. Official statistics are published by the Zambia "
                      "Statistics Agency at zamstats.gov.zm.",
    }


@app.get("/api/indicators")
def indicators():
    rows = conn().execute(
        """SELECT i.code, i.name, i.unit, COUNT(o.id) AS observations,
                  MIN(o.period) AS first_period, MAX(o.period) AS last_period
           FROM indicators i LEFT JOIN observations o ON o.indicator_code = i.code
           GROUP BY i.code ORDER BY i.code""").fetchall()
    return [dict(r) for r in rows]


def _series_rows(indicator, geo, start, end):
    sql = """SELECT o.period, o.value, o.page, o.snippet, o.is_demo, d.filename, d.source_url
             FROM observations o JOIN documents d ON d.id = o.document_id
             WHERE o.indicator_code = ? AND o.geo = ?"""
    args = [indicator, geo]
    if start:
        sql += " AND o.period >= ?"
        args.append(start)
    if end:
        sql += " AND o.period <= ?"
        args.append(end)
    return conn().execute(sql + " ORDER BY o.period", args).fetchall()


@app.get("/api/series/{indicator}")
def series(indicator: str, geo: str = NATIONAL,
           start: str | None = Query(None, pattern=r"^\d{4}-\d{2}$"),
           end: str | None = Query(None, pattern=r"^\d{4}-\d{2}$")):
    _check_indicator(indicator)
    _check_geo(geo)
    name, unit, *_ = INDICATORS[indicator]
    rows = _series_rows(indicator, geo, start, end)
    return {
        "indicator": indicator, "name": name, "unit": unit, "geo": geo,
        "data": [{"period": r["period"], "value": r["value"],
                  "source": {"document": r["filename"], "page": r["page"], "url": r["source_url"]},
                  "is_demo": bool(r["is_demo"])} for r in rows],
    }


@app.get("/api/export/{indicator}.csv")
def series_csv(indicator: str, geo: str = NATIONAL, start: str | None = None, end: str | None = None):
    _check_indicator(indicator)
    _check_geo(geo)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["indicator", "geo", "period", "value", "unit", "source_document", "page", "is_demo"])
    unit = INDICATORS[indicator][1]
    for r in _series_rows(indicator, geo, start, end):
        w.writerow([indicator, geo, r["period"], r["value"], unit, r["filename"], r["page"], r["is_demo"]])
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{indicator}_{geo}.csv"'})


@app.get("/api/provinces")
def provinces(period: str | None = Query(None, pattern=r"^\d{4}-\d{2}$")):
    """Provincial annual inflation for one month (latest by default), highest first."""
    c = conn()
    if period is None:
        row = c.execute("SELECT MAX(period) p FROM observations WHERE indicator_code='cpi_annual' "
                        "AND geo != ?", (NATIONAL,)).fetchone()
        period = row["p"]
    if period is None:
        return {"period": None, "national": None, "data": []}
    rows = c.execute("""SELECT geo, value, page, is_demo FROM observations
                        WHERE indicator_code='cpi_annual' AND geo != ? AND period = ?
                        ORDER BY value DESC""", (NATIONAL, period)).fetchall()
    nat = c.execute("SELECT value FROM observations WHERE indicator_code='cpi_annual' AND geo=? AND period=?",
                    (NATIONAL, period)).fetchone()
    return {"period": period, "national": nat["value"] if nat else None,
            "data": [dict(r) for r in rows]}


PERIOD = r"^\d{4}-(0[1-9]|1[0-2])$"


@app.get("/api/periods")
def periods():
    """Every month that has at least one published figure, oldest first."""
    rows = conn().execute("SELECT DISTINCT period FROM observations ORDER BY period").fetchall()
    return [r["period"] for r in rows]


@app.get("/api/observations")
def observations(indicator: list[str] = Query(..., description="Repeat to request several indicators"),
                 geo: list[str] = Query([NATIONAL], description="Repeat to request several areas"),
                 start: str | None = Query(None, pattern=PERIOD),
                 end: str | None = Query(None, pattern=PERIOD),
                 format: str = Query("json", pattern="^(json|csv)$")):
    """Flat table of figures for any mix of indicators and areas, with the source of each value."""
    for i in indicator:
        _check_indicator(i)
    for g in geo:
        _check_geo(g)
    sql = f"""SELECT o.indicator_code, o.geo, o.period, o.value, o.page, o.is_demo, d.filename, d.source_url
              FROM observations o JOIN documents d ON d.id = o.document_id
              WHERE o.indicator_code IN ({",".join("?" * len(indicator))})
                AND o.geo IN ({",".join("?" * len(geo))})"""
    args = [*indicator, *geo]
    if start:
        sql += " AND o.period >= ?"
        args.append(start)
    if end:
        sql += " AND o.period <= ?"
        args.append(end)
    rows = conn().execute(sql + " ORDER BY o.indicator_code, o.geo, o.period", args).fetchall()
    if format == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["indicator", "indicator_name", "geo", "period", "value", "unit", "source_document", "page", "is_demo"])
        for r in rows:
            name, unit, *_ = INDICATORS[r["indicator_code"]]
            w.writerow([r["indicator_code"], name, r["geo"], r["period"], r["value"], unit,
                        r["filename"], r["page"], r["is_demo"]])
        return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                                 headers={"Content-Disposition": 'attachment; filename="zamdata_observations.csv"'})
    return [{"indicator": r["indicator_code"], "name": INDICATORS[r["indicator_code"]][0],
             "unit": INDICATORS[r["indicator_code"]][1], "geo": r["geo"], "period": r["period"],
             "value": r["value"], "source": {"document": r["filename"], "page": r["page"], "url": r["source_url"]},
             "is_demo": bool(r["is_demo"])} for r in rows]


@app.get("/api/matrix")
def matrix(indicator: str = "cpi_annual",
           start: str | None = Query(None, pattern=PERIOD),
           end: str | None = Query(None, pattern=PERIOD)):
    """Provinces x months grid (for heatmaps), plus the national series for reference."""
    _check_indicator(indicator)
    sql = "SELECT geo, period, value FROM observations WHERE indicator_code = ?"
    args = [indicator]
    if start:
        sql += " AND period >= ?"
        args.append(start)
    if end:
        sql += " AND period <= ?"
        args.append(end)
    rows = conn().execute(sql, args).fetchall()
    months = sorted({r["period"] for r in rows if r["geo"] != NATIONAL})
    cell = {(r["geo"], r["period"]): r["value"] for r in rows}
    return {
        "indicator": indicator, "name": INDICATORS[indicator][0], "unit": INDICATORS[indicator][1],
        "periods": months,
        "national": [cell.get((NATIONAL, p)) for p in months],
        "rows": [{"geo": g, "values": [cell.get((g, p)) for p in months]} for g in PROVINCES],
    }


@app.get("/api/documents")
def documents():
    """Bulletins loaded, with how many figures and issues each produced."""
    rows = conn().execute(
        """SELECT d.id, d.filename, d.period, d.pages, d.is_demo, d.source_url, d.ingested_at, d.sha256,
                  (SELECT COUNT(*) FROM observations o WHERE o.document_id = d.id) AS figures,
                  (SELECT COUNT(*) FROM quality_issues q WHERE q.document_id = d.id AND q.severity = 'error') AS rejected,
                  (SELECT COUNT(*) FROM quality_issues q WHERE q.document_id = d.id AND q.severity = 'warning') AS warnings
           FROM documents d ORDER BY d.period DESC, d.filename DESC""").fetchall()
    return [dict(r) | {"is_demo": bool(r["is_demo"])} for r in rows]


@app.get("/api/quality")
def quality(severity: str | None = None, limit: int = Query(200, le=1000)):
    c = conn()
    sql = """SELECT q.severity, q.rule, q.message, q.indicator_code, q.geo, q.period, q.created_at,
                    d.filename FROM quality_issues q LEFT JOIN documents d ON d.id = q.document_id"""
    args = []
    if severity:
        sql += " WHERE q.severity = ?"
        args.append(severity)
    sql += " ORDER BY CASE q.severity WHEN 'error' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, q.id DESC LIMIT ?"
    args.append(limit)
    summary = c.execute("SELECT severity, COUNT(*) n FROM quality_issues GROUP BY severity").fetchall()
    revisions = c.execute(
        """SELECT o.indicator_code, o.geo, o.period, r.old_value, r.new_value, r.revised_at
           FROM observation_revisions r JOIN observations o ON o.id = r.observation_id
           ORDER BY r.id DESC LIMIT 100""").fetchall()
    docs = c.execute("SELECT filename, period, pages, is_demo, ingested_at FROM documents "
                     "ORDER BY period").fetchall()
    return {
        "summary": {r["severity"]: r["n"] for r in summary},
        "issues": [dict(r) for r in c.execute(sql, args).fetchall()],
        "revisions": [dict(r) for r in revisions],
        "documents": [dict(r) for r in docs],
    }


class VerifyRequest(BaseModel):
    claim: str = Field(..., min_length=3, max_length=500,
                       examples=["Inflation in Lusaka was 12% in May 2026"])


@app.post("/api/verify")
def verify_claim(req: VerifyRequest):
    return asdict(verify(conn(), req.claim))


# ---- dashboard --------------------------------------------------------------

@app.get("/", include_in_schema=False)
def index():
    return FileResponse(os.path.join(WEB_DIR, "index.html"))


app.mount("/static", StaticFiles(directory=WEB_DIR), name="static")
