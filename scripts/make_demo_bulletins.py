"""Generate DEMO bulletin PDFs so the whole pipeline can be run and tested offline.

The numbers are synthetic. Each PDF is stamped "DEMONSTRATION DATA — NOT
OFFICIAL FIGURES" and the parser flags everything from it as demo data.
Replace with real bulletins from zamstats.gov.zm for actual use.

Deliberate faults are planted so the quality checks have something to catch:
  * one provincial value typed as 85.0 (rejected as out of range)
  * a re-issued bulletin that revises an earlier figure (stored as a revision)
  * one month where exports - imports != trade balance (warning)

Usage: python scripts/make_demo_bulletins.py [out_dir]
"""

import os
import random
import sys

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from zamdata.reference import PROVINCES  # noqa: E402

MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July",
               "August", "September", "October", "November", "December"]
MARK = "DEMONSTRATION DATA - NOT OFFICIAL FIGURES"


def months(start_year, start_month, n):
    y, m = start_year, start_month
    for _ in range(n):
        yield y, m
        m += 1
        if m > 12:
            y, m = y + 1, 1


def build_series(seed=7):
    rnd = random.Random(seed)
    periods = list(months(2025, 12, 12))  # Dec 2025 .. Nov 2026
    offsets = {p: rnd.uniform(-2.0, 2.5) for p in PROVINCES}
    data = {}
    for i, (y, m) in enumerate(periods):
        nat = round(11.5 - i * 0.45 + rnd.uniform(-0.2, 0.2), 1)
        food = round(nat + rnd.uniform(-0.6, 0.8), 1)
        nonfood = round(nat + rnd.uniform(-0.9, 0.4), 1)
        exports = round(rnd.uniform(16, 24), 1)
        imports = round(exports - rnd.uniform(1.5, 5.5), 1)
        prov = {p: round(max(0.5, nat + offsets[p] + rnd.uniform(-0.3, 0.3)), 1) for p in PROVINCES}
        data[(y, m)] = dict(nat=nat, food=food, nonfood=nonfood, monthly=round(rnd.uniform(0.1, 0.9), 1),
                            exports=exports, imports=imports, balance=round(exports - imports, 1), prov=prov)
    return periods, data


def stamp(canvas, doc):
    canvas.saveState()
    canvas.setFont("Helvetica-Bold", 9)
    canvas.setFillColor(colors.red)
    canvas.drawString(40, 815, MARK)
    canvas.drawRightString(555, 20, f"Page {doc.page}")
    canvas.restoreState()


def write_bulletin(path, y, m, d, prev, styles, *, revise_prev_to=None):
    mn = MONTH_NAMES[m - 1]
    pmn = MONTH_NAMES[(m - 2) % 12]
    py = y if m > 1 else y - 1
    prev_nat = revise_prev_to if revise_prev_to is not None else (prev["nat"] if prev else None)
    body = styles["BodyText"]
    story = [
        Paragraph(f"Monthly Bulletin - {mn} {y}", styles["Title"]),
        Paragraph(MARK, styles["Heading3"]),
        Paragraph("Consumer Price Index", styles["Heading2"]),
    ]
    trend = "declined to" if prev and d["nat"] < prev_nat else "increased to"
    story.append(Paragraph(
        f"The annual inflation rate {trend} {d['nat']} percent in {mn} {y}"
        + (f", from {prev_nat} percent recorded in {pmn} {py}." if prev else "."), body))
    story.append(Paragraph(
        f"Annual food inflation for {mn} {y} was recorded at {d['food']} percent, while "
        f"non-food inflation for {mn} was recorded at {d['nonfood']} percent.", body))
    story.append(Paragraph(
        f"The overall monthly inflation rate for {mn} {y} was recorded at {d['monthly']} percent.", body))
    if revise_prev_to is not None:
        story.append(Paragraph(
            f"Revision note: annual inflation for {pmn} {py} was recorded at {revise_prev_to} percent "
            f"following late price returns.", body))
    story += [Spacer(1, 12), PageBreak(), Paragraph("Provincial Annual Inflation (%)", styles["Heading2"])]

    rows = [["Province", f"{pmn} {py}", f"{mn} {y}"]]
    for p in PROVINCES:
        rows.append([p, f"{prev['prov'][p]:.1f}" if prev else "-", f"{d['prov'][p]:.1f}"])
    t = Table(rows, colWidths=[160, 110, 110])
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey),
                           ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey),
                           ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold")]))
    story += [t, PageBreak(), Paragraph("International Merchandise Trade", styles["Heading2"])]
    story.append(Paragraph(
        f"Total exports for {mn} {y} were K{d['exports']} billion, and total imports for {mn} {y} "
        f"were K{d['imports']} billion.", body))
    word = "surplus" if d["balance"] >= 0 else "deficit"
    story.append(Paragraph(
        f"Zambia recorded a K{abs(d['balance'])} billion trade {word} in {mn} {y}.", body))

    SimpleDocTemplate(path, pagesize=A4, title=f"DEMO Monthly Bulletin {mn} {y}").build(
        story, onFirstPage=stamp, onLaterPages=stamp)


def main(out_dir="data/raw"):
    os.makedirs(out_dir, exist_ok=True)
    styles = getSampleStyleSheet()
    periods, data = build_series()

    # Planted faults
    data[(2026, 6)]["prov"]["Luapula"] = 85.0                      # typo -> rejected
    data[(2026, 9)]["balance"] = round(data[(2026, 9)]["balance"] + 2.0, 1)  # identity broken

    prev = None
    written = []
    for y, m in periods:
        path = os.path.join(out_dir, f"DEMO_bulletin_{y}-{m:02d}.pdf")
        write_bulletin(path, y, m, data[(y, m)], prev, styles)
        written.append(path)
        prev = data[(y, m)]

    # Re-issued April bulletin that revises March's annual inflation figure.
    y, m = 2026, 4
    path = os.path.join(out_dir, f"DEMO_bulletin_{y}-{m:02d}_reissue.pdf")
    revised = round(data[(2026, 3)]["nat"] + 0.3, 1)
    write_bulletin(path, y, m, data[(y, m)], data[(2026, 3)], styles, revise_prev_to=revised)
    written.append(path)

    print(f"Wrote {len(written)} demo bulletins to {out_dir}")


if __name__ == "__main__":
    main(*sys.argv[1:])
