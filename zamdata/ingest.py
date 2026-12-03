"""Ingestion: PDF -> parse -> validate -> store, with a log of what happened.

CLI:
    python -m zamdata.ingest data/raw/*.pdf
    python -m zamdata.ingest --url https://www.zamstats.gov.zm/.../bulletin.pdf
"""

from __future__ import annotations

import argparse
import glob
import hashlib
import os
import sys
from dataclasses import dataclass, field

from . import db
from .parser import parse_pdf
from .reference import INDICATORS
from .validate import check_consistency, check_observation

RAW_DIR = os.path.join("data", "raw")


@dataclass
class IngestReport:
    filename: str
    status: str = "ok"          # ok | skipped | failed
    period: str | None = None
    is_demo: bool = False
    inserted: int = 0
    revised: int = 0
    unchanged: int = 0
    rejected: int = 0
    issues: list[str] = field(default_factory=list)

    def line(self) -> str:
        tag = " [DEMO]" if self.is_demo else ""
        return (f"{self.filename}{tag}: {self.status} period={self.period} "
                f"+{self.inserted} new, {self.revised} revised, {self.unchanged} unchanged, "
                f"{self.rejected} rejected, {len(self.issues)} issues")


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def ingest_file(conn, path: str, source_url: str | None = None) -> IngestReport:
    report = IngestReport(filename=os.path.basename(path))
    digest = sha256_file(path)
    if db.find_document(conn, digest):
        report.status = "skipped"
        report.issues.append("Already ingested (same SHA-256).")
        return report

    try:
        parsed = parse_pdf(path)
    except Exception as exc:  # corrupt or non-PDF file
        report.status = "failed"
        report.issues.append(f"Could not read PDF: {exc}")
        return report

    report.period, report.is_demo = parsed.period, parsed.is_demo

    with db.transaction(conn):
        doc_id = db.insert_document(
            conn, filename=report.filename, sha256=digest, source_url=source_url,
            period=parsed.period, is_demo=parsed.is_demo, pages=parsed.pages,
        )
        for w in parsed.warnings:
            db.add_issue(conn, document_id=doc_id, severity="warning", rule="parser", message=w)
            report.issues.append(w)

        # Store national figures first so provincial checks can see this month's values.
        ordered = sorted(parsed.observations, key=lambda o: (o.geo != "Zambia", o.period))
        accepted = []
        for obs in ordered:
            problems = check_observation(conn, obs)
            for p in problems:
                db.add_issue(conn, document_id=doc_id, severity=p.severity, rule=p.rule,
                             message=p.message, indicator=obs.indicator, geo=obs.geo, period=obs.period)
                report.issues.append(f"{p.severity}: {p.message}")
            if any(p.severity == "error" for p in problems):
                report.rejected += 1
                continue
            outcome = db.upsert_observation(conn, obs, doc_id, parsed.is_demo)
            if outcome == "revised":
                msg = (f"{INDICATORS[obs.indicator][0]} for {obs.geo}, {obs.period} revised to {obs.value} "
                       f"(page {obs.page}). The earlier value is kept in the revision history.")
                db.add_issue(conn, document_id=doc_id, severity="info", rule="revision", message=msg,
                             indicator=obs.indicator, geo=obs.geo, period=obs.period)
                report.issues.append(f"info: {msg}")
            setattr(report, outcome, getattr(report, outcome) + 1)
            accepted.append(obs)

        for p in check_consistency(accepted):
            o = p.obs
            db.add_issue(conn, document_id=doc_id, severity=p.severity, rule=p.rule, message=p.message,
                         indicator=o.indicator if o else None, geo=o.geo if o else None,
                         period=o.period if o else None)
            report.issues.append(f"{p.severity}: {p.message}")
    return report


def download(url: str, dest_dir: str = RAW_DIR) -> str:
    import httpx

    os.makedirs(dest_dir, exist_ok=True)
    name = os.path.basename(url.split("?")[0]) or "bulletin.pdf"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    dest = os.path.join(dest_dir, name)
    with httpx.stream("GET", url, follow_redirects=True, timeout=60) as r:
        r.raise_for_status()
        with open(dest, "wb") as f:
            for chunk in r.iter_bytes():
                f.write(chunk)
    with open(dest, "rb") as f:
        if f.read(5) != b"%PDF-":
            os.remove(dest)
            raise ValueError(f"{url} did not return a PDF")
    return dest


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Ingest ZamStats Monthly Bulletin PDFs")
    ap.add_argument("paths", nargs="*", help="PDF files or glob patterns")
    ap.add_argument("--url", action="append", default=[], help="Download and ingest a bulletin URL")
    ap.add_argument("--db", default=None, help="SQLite path (default data/zamdata.sqlite)")
    ap.add_argument("-v", "--verbose", action="store_true", help="Print every issue")
    args = ap.parse_args(argv)

    conn = db.connect(args.db)
    jobs: list[tuple[str, str | None]] = []
    for url in args.url:
        jobs.append((download(url), url))
    for pattern in args.paths:
        jobs.extend((p, None) for p in sorted(glob.glob(pattern)) or [pattern])
    if not jobs:
        ap.print_help()
        return 1

    # Oldest bulletins first so revisions and jump checks run in time order.
    reports = []
    for path, url in sorted(jobs, key=lambda j: os.path.basename(j[0])):
        if not os.path.exists(path):
            print(f"missing: {path}", file=sys.stderr)
            continue
        r = ingest_file(conn, path, url)
        reports.append(r)
        print(r.line())
        if args.verbose:
            for i in r.issues:
                print("   -", i)
    return 0 if all(r.status != "failed" for r in reports) else 2


if __name__ == "__main__":
    sys.exit(main())
