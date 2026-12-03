# ZamData Explorer

Turns Zambia Statistics Agency (ZamStats) Monthly Bulletin PDFs into structured,
checkable data: an ingestion pipeline with quality checks, an open REST API, a
mobile-friendly dashboard, and a **"check a statistic"** tool that tests claims
seen on social media against the published figures.

> **Unofficial project.** Official statistics are published by the Zambia
> Statistics Agency at [zamstats.gov.zm](https://www.zamstats.gov.zm). This
> tool only re-presents figures from their published documents and always
> links each number back to the document and page it came from.

## Why

- Bulletins are published as PDFs. Researchers, journalists and students
  retype figures by hand to chart a trend.
- Fake statistics circulate online. Checking one means finding the right
  bulletin and the right page.
- Figures get revised. A plain spreadsheet loses the history.

## What it does

| Layer | What | Where |
|---|---|---|
| Ingest | Reads bulletin PDFs (narrative sentences + provincial tables), keeps SHA-256 of each file so nothing is ingested twice | `zamdata/parser.py`, `zamdata/ingest.py` |
| Validate | Plausible-range checks, month-on-month jump detection, exports − imports = balance, national rate within provincial range, missing provinces | `zamdata/validate.py` |
| Store | SQLite with provenance (document, page, source text) and a revision history table | `zamdata/db.py` |
| Serve | FastAPI: series, provinces, CSV export, quality report, verify | `zamdata/api.py` (`/docs`) |
| Show | Multi-page dashboard with shared filters and bookmarkable views (see below) | `web/` |
| Verify | Claim → structured query → official figure + verdict + source page. Optional local Ollama model helps read messy wording but never supplies numbers | `zamdata/verify.py` |

Indicators: annual, monthly, food and non-food inflation; provincial annual
inflation (10 provinces); exports, imports, trade balance.

## The dashboard

Eight pages, with period and area filters kept in the web address so any view can be bookmarked or shared.
Every chart can be downloaded as a PNG (the download icon on each card) and every table as CSV.

### Look and layout

- **Navy sidebar** with the page list and a status line showing the latest month loaded,
  the number of bulletins and figures, and a link to the API reference. On narrow screens
  it becomes a scrolling top bar.
- **White page header** with the page title, the selected period and the filters (From, To, Area).
- **Card layout** on a light grey background: KPI cards, chart cards and table cards with
  consistent headers and quiet bordered buttons (Details, Download CSV, Download JSON).
- **One palette across all charts:** blue for the main series, copper for the second,
  slate grey for the third, teal for positive values and red for negative ones. Change badges
  are green when a move is good (lower inflation, larger surplus) and red when it is bad.
- **IBM Plex Sans** throughout, with tabular figures so numbers line up in tables.

The palette is defined once in two places: CSS variables at the top of `web/style.css`
and the `C` object in `web/js/lib.js` (used by the charts).

| Page | What it answers | Charts |
|---|---|---|
| Overview | What did the latest bulletin say? | Summary card with the headline rate, four KPI cards with sparklines and change badges, twelve-month line chart, province tile map, trade balance bars, data checks |
| Inflation | How have prices moved, nationally or in one province? | Multi-series line (toggle annual, food, non-food), province against national, month-on-month bars, food-minus-non-food bars, food against non-food scatter, figures table |
| Provinces | Where is inflation highest, and where is it heading? | Tile map of Zambia, province detail, level-and-direction quadrant, ranking bars, slope chart, provincial range bars, province-by-month heatmap |
| Trade | Is Zambia earning more than it spends abroad? | Exports and imports bars with balance line, waterfall of the balance, export cover bars, table |
| Check a claim | Is this number on social media right? | Verdict card with the source page, history of your checks |
| Data explorer | Give me the data. | Pick indicators, areas and months; table; CSV, JSON and the matching API link |
| Data quality | Can I trust these figures? | Donut of every figure read, results by check, issue log with filters, revision history |
| Bulletins | Which files is this built on? | Stacked bars per bulletin, file list with SHA-256 fingerprints |

Front-end code is plain ES modules with no build step: `web/js/app.js` (routing and filters),
`web/js/lib.js` (helpers and Chart.js plugins), and one file per page in `web/js/views/`.

## Quick start

```bash
python -m venv .venv && source .venv/bin/activate      # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python scripts/fetch_assets.py          # Chart.js and IBM Plex Sans fonts (not stored in git)

# 1. Sample data (synthetic numbers, files named DEMO_*) so everything runs offline
python scripts/make_demo_bulletins.py
python -m zamdata.ingest "data/raw/*.pdf" -v

# 2. Run
uvicorn zamdata.api:app --reload
# open http://localhost:8000  and  http://localhost:8000/docs

# 3. Tests
pytest -q
```

The dashboard does not show a banner for sample data, so replace the sample
files with real bulletins (below) before sharing a deployment publicly.

The sample set plants three faults on purpose — a provincial value typed as 85.0,
a re-issued bulletin that revises an earlier month, and a month where the trade
figures don't add up — so you can see the quality checks catch them.

## Using real bulletins

1. Download Monthly Bulletins from zamstats.gov.zm into `data/raw/`
   (or `python -m zamdata.ingest --url <pdf-url>`).
2. Delete the sample files and database: `rm data/raw/DEMO_* data/zamdata.sqlite`.
3. Run `python -m zamdata.ingest "data/raw/*.pdf" -v` and read the warnings.

The sentence patterns are written for the phrasing ZamStats uses in its
releases ("Annual inflation for May 2026 was recorded at 6.6 percent…"). Real
bulletins vary from month to month; when the parser misses something it says
so, and the fix is usually one new entry in `PATTERNS` in `zamdata/parser.py`
plus a test case in `tests/test_pipeline.py`. **Check the first real ingests
against the PDFs by hand** — that comparison is worth writing up in the README.

## API examples

```
GET  /api/meta
GET  /api/indicators
GET  /api/periods
GET  /api/series/cpi_annual?geo=Lusaka&start=2026-01&end=2026-11
GET  /api/observations?indicator=cpi_annual&indicator=exports&geo=Zambia&geo=Lusaka&format=csv
GET  /api/matrix?indicator=cpi_annual&start=2026-01
GET  /api/documents
GET  /api/provinces?period=2026-05
GET  /api/export/cpi_food_annual.csv?geo=Zambia
GET  /api/quality?severity=warning
POST /api/verify   {"claim": "Inflation in Copperbelt was 9% in October 2026"}
```

Verify response:

```json
{
  "verdict": "mismatch",
  "message": "Does not match. Official annual inflation (CPI) for Copperbelt, 2026-10 was 5.6 percent; the claim says 9.0.",
  "official_value": 5.6,
  "source": {"document": "bulletin_2026-10.pdf", "page": 2, "snippet": "Copperbelt | 6.4 | 5.6"}
}
```

Verdicts: `match` (within 0.05), `close` (within 0.5 pp), `mismatch`,
`not_found`, `unclear`.

## Optional: local LLM for claim reading

```bash
export ZAMDATA_OLLAMA_URL=http://localhost:11434
export ZAMDATA_OLLAMA_MODEL=llama3.2
```

Only used when the rule-based reader can't find the value. The model's JSON is
validated against the list of indicators and provinces; numbers in answers
always come from the database.

## Deploy

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/HumphreyChimanya/Zamdata-Explorer)

The repository includes a `Dockerfile` and a Render blueprint (`render.yaml`).

1. On [render.com](https://render.com), choose **New > Blueprint** and pick this repository.
2. Render builds the container. On start it generates the sample bulletins, ingests them and serves the dashboard.

Set `DEMO_DATA=0` and supply real bulletin PDFs in `data/raw/` to run it on real figures.
Any host that runs a Docker container (Railway, Fly.io, a VPS) works the same way; it listens on `$PORT`.

## Design decisions

- **Provenance on every value.** A statistics office cares where a number came
  from more than how it's drawn.
- **Revisions are history, not overwrites.** `observation_revisions` keeps the old value.
- **Reject vs flag.** Impossible values are rejected; surprising ones are stored
  and flagged for a person to check.
- **No CDN.** Chart.js and the fonts are served from `web/` (fetched once by
  `scripts/fetch_assets.py`), so the dashboard works on slow or offline networks.
- **SQLite first.** Zero setup. The schema is plain SQL and moves to PostgreSQL unchanged
  apart from `AUTOINCREMENT` → `GENERATED ALWAYS AS IDENTITY`.

## Next steps

- PostgreSQL + scheduled ingestion (cron / GitHub Actions) that checks for a new bulletin monthly
- Provincial choropleth map (needs a provinces GeoJSON with a clear licence)
- More tables: CPI by item group, labour force, agricultural exports
- SDMX output so the data plugs into international tools

## Licence

Code: MIT. Data: belongs to the Zambia Statistics Agency; follow their terms of use.
Chart.js: MIT (see `web/vendor/chart.js.LICENSE.md`).
