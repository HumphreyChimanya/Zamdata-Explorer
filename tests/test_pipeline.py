import os
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from zamdata import api, db  # noqa: E402
from zamdata.ingest import ingest_file  # noqa: E402
from zamdata.parser import Observation, parse_sentences  # noqa: E402
from zamdata.validate import check_consistency, check_observation  # noqa: E402
from zamdata.verify import parse_claim_rules, verify  # noqa: E402


# ---- parser ----------------------------------------------------------------

@pytest.mark.parametrize("text,indicator,period,value", [
    ("Annual inflation for May 2026 was recorded at 6.6 percent from 6.8 percent recorded in April 2026",
     "cpi_annual", "2026-05", 6.6),
    ("Zambia's annual inflation rate declined to 6.2 percent in August 2026, from 6.5 percent",
     "cpi_annual", "2026-08", 6.2),
    ("Annual food inflation for May 2026 was recorded at 6.9 percent compared to 7.3 percent",
     "cpi_food_annual", "2026-05", 6.9),
    ("while non-food inflation for May was recorded at 6.1 percent from 6.0 percent in April, 2026",
     "cpi_nonfood_annual", "2026-05", 6.1),
    ("The overall monthly inflation rate for May 2026 was recorded at 0.2 percent",
     "cpi_monthly", "2026-05", 0.2),
    ("Zambia recorded a K4.1 billion trade surplus in July 2026", "trade_balance", "2026-07", 4.1),
    ("a trade deficit of K1.3 billion in March 2026", "trade_balance", "2026-03", -1.3),
])
def test_sentence_patterns(text, indicator, period, value):
    found = parse_sentences(text, page=1, default_year=2026)
    match = [o for o in found if o.indicator == indicator]
    assert match, f"no {indicator} in {found}"
    assert match[0].period == period and match[0].value == value


def test_food_sentence_is_not_read_as_headline_inflation():
    found = parse_sentences("Annual food inflation for May 2026 was recorded at 6.9 percent", 1, 2026)
    assert [o.indicator for o in found] == ["cpi_food_annual"]


# ---- validation ------------------------------------------------------------

def test_out_of_range_rejected():
    conn = db.connect(":memory:")
    issues = check_observation(conn, Observation("cpi_annual", "Luapula", "2026-06", 85.0, 2, ""))
    assert issues[0].severity == "error" and issues[0].rule == "out_of_range"


def test_trade_identity_warning():
    obs = [Observation("exports", "Zambia", "2026-09", 16.2, 3, ""),
           Observation("imports", "Zambia", "2026-09", 12.6, 3, ""),
           Observation("trade_balance", "Zambia", "2026-09", 5.6, 3, "")]
    assert any(i.rule == "trade_identity" for i in check_consistency(obs))


# ---- end to end on demo PDFs -------------------------------------------------

@pytest.fixture(scope="module")
def loaded(tmp_path_factory):
    out = tmp_path_factory.mktemp("raw")
    subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "make_demo_bulletins.py"), str(out)],
                   check=True, capture_output=True)
    conn = db.connect(":memory:")
    reports = [ingest_file(conn, str(p)) for p in sorted(out.glob("*.pdf"), key=lambda p: p.name)]
    return conn, reports, out


def test_all_bulletins_ingested(loaded):
    conn, reports, _ = loaded
    assert len(reports) == 13
    assert all(r.status == "ok" and r.is_demo for r in reports)
    assert conn.execute("SELECT COUNT(*) FROM observations").fetchone()[0] == 12 * 17 - 1


def test_planted_faults_caught(loaded):
    conn, _, _ = loaded
    rules = {r[0] for r in conn.execute("SELECT rule FROM quality_issues")}
    assert {"out_of_range", "trade_identity", "revision"} <= rules
    assert conn.execute("SELECT COUNT(*) FROM observation_revisions").fetchone()[0] == 1


def test_reingest_is_skipped(loaded):
    conn, _, out = loaded
    again = ingest_file(conn, str(sorted(out.glob("*.pdf"))[0]))
    assert again.status == "skipped"


def test_every_value_has_provenance(loaded):
    conn, _, _ = loaded
    missing = conn.execute("SELECT COUNT(*) FROM observations WHERE page IS NULL OR snippet IS NULL").fetchone()[0]
    assert missing == 0


# ---- verify ----------------------------------------------------------------

def test_claim_parsing():
    c = parse_claim_rules("Inflation in North Western province hit 12% in Sept 2026")
    assert (c.indicator, c.geo, c.period, c.value) == ("cpi_annual", "North-Western", "2026-09", 12.0)
    c = parse_claim_rules("Zambia had a K900 million trade deficit in June 2026")
    assert (c.indicator, c.value) == ("trade_balance", -0.9)


def test_verify_match_and_mismatch(loaded):
    conn, _, _ = loaded
    real = conn.execute("SELECT value FROM observations WHERE indicator_code='cpi_annual' "
                        "AND geo='Lusaka' AND period='2026-05'").fetchone()[0]
    assert verify(conn, f"Lusaka inflation was {real}% in May 2026").verdict == "match"
    wrong = verify(conn, f"Lusaka inflation was {real + 5}% in May 2026")
    assert wrong.verdict == "mismatch" and wrong.source["page"] == 2
    assert verify(conn, "Inflation was 5% in May 2019").verdict == "not_found"
    assert verify(conn, "the weather is nice").verdict == "unclear"


# ---- API -------------------------------------------------------------------

def test_api(loaded):
    conn, _, _ = loaded
    api.set_connection(conn)
    client = TestClient(api.app)
    meta = client.get("/api/meta").json()
    assert meta["demo_documents"] == 13
    s = client.get("/api/series/cpi_annual", params={"geo": "Lusaka", "start": "2026-01"}).json()
    assert s["data"][0]["period"] == "2026-01" and s["data"][0]["source"]["page"] == 2
    assert client.get("/api/series/nope").status_code == 404
    assert client.get("/api/series/cpi_annual", params={"geo": "Mars"}).status_code == 404
    prov = client.get("/api/provinces").json()
    assert prov["period"] == "2026-11" and len(prov["data"]) == 10
    csv = client.get("/api/export/cpi_annual.csv").text
    assert csv.startswith("indicator,geo,period,value")
    v = client.post("/api/verify", json={"claim": "Food inflation was 1% in May 2026"}).json()
    assert v["verdict"] == "mismatch"
    assert client.get("/").status_code == 200
    assert client.get("/static/js/app.js").status_code == 200


def test_api_handles_parallel_requests(tmp_path, loaded):
    """The dashboard loads several series at once; each must succeed."""
    import concurrent.futures
    from zamdata.ingest import ingest_file as ingest
    db_path = str(tmp_path / "z.sqlite")
    c = db.connect(db_path)
    _, _, out = loaded
    for pdf in sorted(out.glob("*.pdf"))[:3]:
        ingest(c, str(pdf))
    c.close()
    os.environ["ZAMDATA_DB"] = db_path
    api.set_connection(None)
    try:
        client = TestClient(api.app)
        codes = ["cpi_annual", "cpi_food_annual", "cpi_nonfood_annual", "trade_balance", "exports", "imports"] * 5
        with concurrent.futures.ThreadPoolExecutor(8) as pool:
            statuses = list(pool.map(lambda c: client.get(f"/api/series/{c}").status_code, codes))
        assert statuses == [200] * len(codes)
    finally:
        os.environ.pop("ZAMDATA_DB", None)


def test_dashboard_endpoints(loaded):
    conn, _, _ = loaded
    api.set_connection(conn)
    client = TestClient(api.app)
    periods = client.get("/api/periods").json()
    assert periods[0] == "2025-12" and periods[-1] == "2026-11" and len(periods) == 12
    rows = client.get("/api/observations", params=[("indicator", "cpi_annual"), ("indicator", "cpi_food_annual"),
                                                   ("geo", "Zambia"), ("geo", "Lusaka"), ("start", "2026-01")]).json()
    assert {r["indicator"] for r in rows} == {"cpi_annual", "cpi_food_annual"}
    assert {r["geo"] for r in rows} == {"Zambia", "Lusaka"}   # no food inflation by province, so Lusaka only for annual
    assert all(r["period"] >= "2026-01" and r["source"]["page"] for r in rows)
    csv_text = client.get("/api/observations", params={"indicator": "exports", "format": "csv"}).text
    assert csv_text.splitlines()[0].startswith("indicator,indicator_name,geo,period,value")
    assert len(csv_text.strip().splitlines()) == 13
    assert client.get("/api/observations", params={"indicator": "nope"}).status_code == 404
    assert client.get("/api/observations", params={"indicator": "exports", "start": "2026-13"}).status_code == 422
    m = client.get("/api/matrix").json()
    assert len(m["rows"]) == 10 and len(m["periods"]) == 12 and len(m["national"]) == 12
    luapula = next(r for r in m["rows"] if r["geo"] == "Luapula")
    assert luapula["values"][m["periods"].index("2026-06")] is None   # the rejected 85.0 never reached the grid
    docs = client.get("/api/documents").json()
    assert len(docs) == 13 and sum(d["rejected"] for d in docs) == 1
    meta = client.get("/api/meta").json()
    assert meta["first_period"] == "2025-12" and meta["last_period"] == "2026-11"
