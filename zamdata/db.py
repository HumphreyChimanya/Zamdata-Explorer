"""SQLite storage with provenance and revision history.

Every observation points at the document (and page) it was extracted from.
When a later bulletin revises a figure, the old value is kept in
observation_revisions instead of being silently overwritten.
"""

from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

from .reference import INDICATORS

DEFAULT_DB = os.environ.get("ZAMDATA_DB", os.path.join("data", "zamdata.sqlite"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS indicators (
    code        TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    unit        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    filename    TEXT NOT NULL,
    sha256      TEXT NOT NULL UNIQUE,
    source_url  TEXT,
    period      TEXT,              -- reference month of the bulletin, YYYY-MM
    is_demo     INTEGER NOT NULL DEFAULT 0,
    pages       INTEGER,
    ingested_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS observations (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    indicator_code TEXT NOT NULL REFERENCES indicators(code),
    geo            TEXT NOT NULL,   -- 'Zambia' or a province
    period         TEXT NOT NULL,   -- YYYY-MM
    value          REAL NOT NULL,
    document_id    INTEGER NOT NULL REFERENCES documents(id),
    page           INTEGER,
    snippet        TEXT,            -- the text the value was read from
    is_demo        INTEGER NOT NULL DEFAULT 0,
    updated_at     TEXT NOT NULL,
    UNIQUE (indicator_code, geo, period)
);

CREATE TABLE IF NOT EXISTS observation_revisions (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    observation_id INTEGER NOT NULL REFERENCES observations(id),
    old_value      REAL NOT NULL,
    new_value      REAL NOT NULL,
    old_document_id INTEGER,
    new_document_id INTEGER,
    revised_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quality_issues (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id    INTEGER REFERENCES documents(id),
    severity       TEXT NOT NULL,   -- error | warning | info
    rule           TEXT NOT NULL,
    message        TEXT NOT NULL,
    indicator_code TEXT,
    geo            TEXT,
    period         TEXT,
    created_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_obs_series ON observations (indicator_code, geo, period);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect(path: str | None = None) -> sqlite3.Connection:
    path = path or DEFAULT_DB
    if path != ":memory:":
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    init(conn)
    return conn


def init(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    for code, (name, unit, *_rest) in INDICATORS.items():
        conn.execute(
            "INSERT OR IGNORE INTO indicators (code, name, unit) VALUES (?, ?, ?)",
            (code, name, unit),
        )
    conn.commit()


@contextmanager
def transaction(conn: sqlite3.Connection):
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise


def find_document(conn, sha256: str):
    return conn.execute("SELECT * FROM documents WHERE sha256 = ?", (sha256,)).fetchone()


def insert_document(conn, *, filename, sha256, source_url, period, is_demo, pages) -> int:
    cur = conn.execute(
        """INSERT INTO documents (filename, sha256, source_url, period, is_demo, pages, ingested_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (filename, sha256, source_url, period, int(is_demo), pages, now()),
    )
    return cur.lastrowid


def upsert_observation(conn, obs, document_id: int, is_demo: bool) -> str:
    """Insert or revise one observation. Returns 'inserted', 'revised' or 'unchanged'."""
    row = conn.execute(
        "SELECT id, value, document_id FROM observations WHERE indicator_code=? AND geo=? AND period=?",
        (obs.indicator, obs.geo, obs.period),
    ).fetchone()
    if row is None:
        conn.execute(
            """INSERT INTO observations
               (indicator_code, geo, period, value, document_id, page, snippet, is_demo, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (obs.indicator, obs.geo, obs.period, obs.value, document_id,
             obs.page, obs.snippet, int(is_demo), now()),
        )
        return "inserted"
    if abs(row["value"] - obs.value) < 1e-9:
        return "unchanged"
    conn.execute(
        """INSERT INTO observation_revisions
           (observation_id, old_value, new_value, old_document_id, new_document_id, revised_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (row["id"], row["value"], obs.value, row["document_id"], document_id, now()),
    )
    conn.execute(
        """UPDATE observations SET value=?, document_id=?, page=?, snippet=?, is_demo=?, updated_at=?
           WHERE id=?""",
        (obs.value, document_id, obs.page, obs.snippet, int(is_demo), now(), row["id"]),
    )
    return "revised"


def add_issue(conn, *, document_id, severity, rule, message, indicator=None, geo=None, period=None):
    conn.execute(
        """INSERT INTO quality_issues
           (document_id, severity, rule, message, indicator_code, geo, period, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (document_id, severity, rule, message, indicator, geo, period, now()),
    )


def previous_value(conn, indicator: str, geo: str, period: str):
    row = conn.execute(
        """SELECT value, period FROM observations
           WHERE indicator_code=? AND geo=? AND period < ? ORDER BY period DESC LIMIT 1""",
        (indicator, geo, period),
    ).fetchone()
    return (row["value"], row["period"]) if row else (None, None)
