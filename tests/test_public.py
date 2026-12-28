from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import json

import pytest
pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from docanalyzer.web.app import Settings, create_app
from docanalyzer.web.auth import password_hash
from docanalyzer.web.index import Index
from docanalyzer.web.law import LawClient
from docanalyzer.web.papers import Papers
from docanalyzer.web.public import Public, parse_ntis, parse_open_api
from docanalyzer.web.remote import RemoteError

FIXTURES = Path(__file__).parent / "fixtures" / "public"
STATE = {"bill_changed": False}


def public_fetch(url: str) -> bytes:
    """Synthetic answers shaped like the real admrul/OpenAlex/NTIS/assembly/fiscal responses."""
    parts = urlsplit(url)
    params = {key: values[0] for key, values in parse_qs(parts.query).items()}
    if "law.go.kr" in parts.netloc:
        name = "admrul_search.json" if parts.path.endswith("lawSearch.do") else "admrul_text.json"
    elif "openalex" in parts.netloc:
        name = "openalex.json"
    elif "ntis" in parts.netloc:
        name = "ntis.xml" if params.get("apprvKey") == "virtual-ntis" else "ntis_error.xml"
    elif "assembly" in parts.netloc:
        name = "bill_changed.json" if "BILL_NO" in params and STATE["bill_changed"] else "bills.json"
    else:
        name = {"가상부": "fiscal.json", "없는부": "fiscal_empty.json"}.get(params.get("OFFC_NM"), "fiscal_error.json")
    return (FIXTURES / name).read_bytes()


def test_admrul_search_and_text(tmp_path):
    law = LawClient("virtual-oc", Index(tmp_path), public_fetch)
    rules = law.admrul_search("가상기술")["laws"]
    assert [(r["state"], r["effective"], r["id"]) for r in rules] == [("현행", "20260101", "77001"), ("연혁", "20240101", "77001")]
    text = law.admrul_text("2100000000002")
    assert text["kind"] == "훈령" and text["current"] and len(text["articles"]) == 2
    assert text["appendix"][0].startswith("부칙") and [a["name"] for a in text["attachments"]] == ["[별표 1] 가상 기준.hwp"]


def test_openalex_enrich_fills_only_empty_country(tmp_path):
    from test_research import research_fetch
    papers = Papers(Index(tmp_path), lambda url: public_fetch(url) if "openalex" in url else research_fetch(url))
    project = papers.create("보강")["id"]
    papers.import_(project, "pubmed", "x")
    rows = {r["doi"]: r for r in papers.rows(project)["papers"]}
    papers.update(rows["10.9999/virtual.2"]["id"], {"country": "직접입력"})
    assert papers.enrich(project) == {"with_doi": 2, "matched": 1, "updated": 1, "stale": False}
    rows = {r["doi"]: r for r in papers.rows(project)["papers"]}
    first = rows["10.9999/VIRTUAL.1"]
    assert (first["cited_by"], first["open_access"], first["author_countries"], first["country"]) == (42, "OA", "KR, US", "KR, US")
    assert rows["10.9999/virtual.2"]["country"] == "직접입력"
    assert "cited_by" in papers.csv(project).splitlines()[0]


def test_ntis_parse_and_key():
    data = parse_ntis((FIXTURES / "ntis.xml").read_bytes())
    assert data["total"] == 2 and data["projects"][0]["agency"] == "가상대학교" and data["projects"][0]["period"] == "2023~2027"
    assert data["projects"][1]["summary"] == "가상 목표." and data["projects"][1]["agency"] == ""
    assert [p["ministry"] for p in data["projects"]] == ["가상부", "가상부"]  # the code next to the name is not shown
    with pytest.raises(RemoteError, match="승인되지 않은"):
        parse_ntis((FIXTURES / "ntis_error.xml").read_bytes())


def test_open_api_parser_variants():
    parse = parse_open_api("ExpenditureBudgetInit5")
    assert parse((FIXTURES / "fiscal.json").read_bytes())["total"] == 5  # JSON wrapped in a JSON string
    assert parse((FIXTURES / "fiscal_empty.json").read_bytes()) == {"rows": [], "total": 0}
    with pytest.raises(RemoteError, match="필수 값"):
        parse((FIXTURES / "fiscal_error.json").read_bytes())


def test_bills_watch_and_refresh(tmp_path):
    STATE["bill_changed"] = False
    public = Public(Index(tmp_path), public_fetch)
    found = public.bills("가상")
    assert found["limited"] is True and found["total"] == 25  # no key: sample rows only
    first, second = found["bills"]
    assert first["status"] == "계류" and second["status"] == "원안가결"
    public.watch(first)
    public.watch(second)
    assert [b["link"] for b in public.watched()].count("") == 1  # non-likms links are dropped
    assert public.bills("가상")["bills"][0]["watched"] is True
    assert public.refresh() == {"checked": 2, "changed": 0, "failed": 0}
    STATE["bill_changed"] = True
    assert public.refresh()["changed"] == 1
    changed = next(b for b in public.watched() if b["bill_id"] == "PRC_VIRTUAL_1")
    assert changed["status"] == "수정가결" and changed["changed"] == 1
    public.seen("PRC_VIRTUAL_1")
    assert next(b for b in public.watched() if b["bill_id"] == "PRC_VIRTUAL_1")["changed"] == 0
    public.unwatch("PRC_VIRTUAL_2")
    with pytest.raises(RemoteError):
        public.unwatch("PRC_VIRTUAL_2")
    STATE["bill_changed"] = False


def test_today_is_korean_time(monkeypatch):
    from datetime import datetime, timezone
    import docanalyzer.web.remote as remote

    class Fixed(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 10, 10, 16, 52, tzinfo=timezone.utc).astimezone(tz)
    monkeypatch.setattr(remote, "datetime", Fixed)
    assert remote.today_kst() == "2026.10.11"  # 16:52 UTC is 01:52 the next day in Korea


def test_budget_filter_sum_source(tmp_path):
    public = Public(Index(tmp_path), public_fetch)
    data = public.budget("2026", "가상부", "인력양성")
    assert [r["project"] for r in data["rows"]] == ["의사과학자 양성", "연구중심병원"]
    assert (data["sum_proposed"], data["sum_final"], data["total"]) == (4000, 3700, 5)
    assert data["limited"] is False
    every = public.budget("2026", "가상부")
    assert (every["sum_final"], every["spend_final"]) == (13400, 3700)  # internal transfer and stock purchase excluded
    assert {r["project"]: r["basis"] for r in every["rows"]}["주식매입"] == "자산취득·예치"
    assert data["source"].startswith("자료: 기획재정부, 열린재정 세출 예산 편성현황(세부사업, 2026회계연도, 가상부)")
    assert public.budget("2026", "없는부")["rows"] == []


def test_public_api(tmp_path):
    root = tmp_path / "docs"
    root.mkdir()
    with TestClient(create_app(Settings(root, tmp_path / "state", password_hash("virtual-password"), law_oc="virtual-oc"),
                               remote_fetch=public_fetch)) as client:
        csrf = {"X-CSRF-Token": client.post("/api/login", json={"password": "virtual-password"}).json()["csrf"]}
        session = client.get("/api/session").json()
        assert (session["ntis"], session["assembly_key"]) == (False, False)
        assert client.get("/api/law/admrul/search?q=가상").json()["laws"]
        assert client.get("/api/law/admrul/text?id=abc").status_code == 400
        assert client.get("/api/rnd/search?q=x").status_code == 404
        bill = client.get("/api/bills/search?q=가상").json()["bills"][0]
        assert client.get("/api/bills/search?q=가상&age=x").status_code == 400
        assert client.post("/api/bills/watch", json=bill, headers=csrf).json() == {"watched": True}
        assert client.post("/api/bills/watch/refresh", headers=csrf).json()["checked"] == 1
        assert client.delete(f"/api/bills/watch/{bill['bill_id']}", headers=csrf).json() == {"deleted": True}
        assert client.get("/api/budget?year=2026&office=가상부&q=의사과학자").json()["sum_final"] == 1200
        assert client.get("/api/budget?year=26").status_code == 400
        text = client.get("/api/budget.csv?year=2026&office=가상부").content.decode("utf-8-sig")
        assert "'-5" not in text and ",-5," in text and "열린재정" in text


@pytest.mark.live
def test_live_public_sources(tmp_path):
    """Real calls without keys: admrul (public sample OC), OpenAlex, assembly sample, fiscal sample. NTIS needs a key."""
    import os
    index = Index(tmp_path)
    law = LawClient(os.environ.get("DOCWORK_LAW_OC", "test"), index)
    rule = law.admrul_search("연구개발사업")["laws"][0]
    assert law.admrul_text(rule["mst"])["articles"]
    public = Public(index, ntis_key=os.environ.get("DOCWORK_NTIS_KEY", ""), assembly_key=os.environ.get("DOCWORK_ASSEMBLY_KEY", ""),
                    fiscal_key=os.environ.get("DOCWORK_FISCAL_KEY", ""))
    assert public.bills("보건")["bills"]
    budget = public.budget("2026", "보건복지부")
    assert budget["rows"] and budget["available"] > 100
    assert budget["limited"] is (not os.environ.get("DOCWORK_FISCAL_KEY"))  # keyless calls get a 5-row sample
    if public.ntis_key:
        assert public.rnd("의사과학자")["projects"]
    works = json.loads(__import__("docanalyzer.web.remote", fromlist=["http_fetch"]).http_fetch(
        "https://api.openalex.org/works?filter=doi:10.1371/journal.pone.0000217&select=doi,cited_by_count"))
    assert works["results"][0]["cited_by_count"] > 0


def test_offline_bill_refresh_is_not_a_check(tmp_path):
    state = {"online": True}
    payload = json.dumps({"nzmimeepazxkubdpn": [
        {"head": [{"list_total_count": 1}]},
        {"row": [{"BILL_ID": "B1", "BILL_NO": "1", "AGE": "22", "BILL_NAME": "가상", "PROC_RESULT": "계류"}]}]}).encode()

    def fetch(url):
        if not state["online"]:
            raise OSError("offline")
        return payload

    public = Public(Index(tmp_path), fetch)
    public.watch(public.bills("가상")["bills"][0])
    public.refresh()
    with public.index.connection() as db:
        db.execute("UPDATE bill_watch SET checked=1")
    state["online"] = False
    assert public.refresh() == {"checked": 0, "changed": 0, "failed": 1}
    assert public.watched()[0]["checked"] == 1


def test_enrich_skips_row_whose_id_was_reused(tmp_path):
    papers = Papers(Index(tmp_path))
    project = papers.create("old")["id"]
    record = lambda doi, title: dict(source="PubMed", source_id=title, doi=doi, title=title, authors="", journal="",
                                     year="2026", url="", abstract="")
    papers._pubmed = lambda *args: ([record("10.9999/old", "old")], False)
    papers.import_(project, "pubmed", "old")

    def late_response(url):  # the project is replaced while OpenAlex answers
        papers.delete_project(project)
        papers._pubmed = lambda *args: ([record("10.9999/new", "new")], False)
        papers.import_(papers.create("new")["id"], "pubmed", "new")
        return json.dumps({"results": [dict(doi="https://doi.org/10.9999/old", cited_by_count=987,
                                             open_access={"is_oa": True}, authorships=[{"countries": ["ZZ"]}])]}).encode()
    papers.cache.fetch = late_response
    assert papers.enrich(project)["updated"] == 0
    row = papers.rows(project)["papers"][0]
    assert row["doi"] == "10.9999/new" and row["cited_by"] in (None, "") and row["country"] == ""


@pytest.mark.parametrize("limited,stale", [(True, False), (False, True), (True, True), (False, False)])
def test_budget_csv_footer_marks_partial_and_stale(tmp_path, monkeypatch, limited, stale):
    """리뷰 3: CSV만 열어도 일부 조회(전체 100건 중 1건)·이전 저장 결과인지 보인다."""
    import csv, io
    rows = [{"field": "보건", "program": "가상, 쉼표 사업", "project": "인력양성", "proposed": 10, "final": 12}] if limited else []
    data = {"rows": rows, "total": 1 if limited else 0, "available": 100 if limited else 0, "limited": limited, "stale": stale,
            "unit": "천원", "source": "자료: 기획재정부, 열린재정 세출 예산 편성현황(가상부)"}
    monkeypatch.setattr(Public, "budget", lambda self, *args: data)
    root = tmp_path / "docs"
    root.mkdir()
    with TestClient(create_app(Settings(root, tmp_path / "state", password_hash("virtual-password")),
                               remote_fetch=public_fetch)) as client:
        client.post("/api/login", json={"password": "virtual-password"})
        text = client.get("/api/budget.csv?year=2026&office=가상부").content.decode("utf-8-sig")
    table = list(csv.reader(io.StringIO(text)))
    assert table[0] == ["field", "sector", "program", "unit", "project", "account", "kind", "basis", "proposed", "final"]
    assert table[1:1 + len(rows)] == [["보건", "", "가상, 쉼표 사업", "", "인력양성", "", "", "", "10", "12"]][:len(rows)]
    footer = table[1 + len(rows):]
    assert footer[0] == [] and footer[1] == [data["source"]] and footer[2] == ["금액 단위: 천원"]
    assert (["주의: 전체 100건 중 1건만 조회한 일부 결과입니다"] in footer) is limited
    assert (["주의: 열린재정 연결 실패로 이전에 저장한 결과입니다"] in footer) is stale
    assert len(footer) == 3 + limited + stale


def test_rnd_reports_stale_cache(tmp_path):
    """리뷰 4: NTIS 연결 실패로 보관 결과를 쓰면 R&D 응답에 stale=true가 실리고, 다음 정상 조회에서 풀린다."""
    online = {"up": True}

    def fetch(url):
        if not online["up"]:
            raise OSError("offline")
        return public_fetch(url)

    public = Public(Index(tmp_path), fetch, ntis_key="virtual-ntis")
    fresh = public.rnd("가상")
    assert fresh["stale"] is False and fresh["projects"] and "_stale" not in fresh

    def expire():
        with public.index.connection() as db:
            db.execute("UPDATE law_cache SET fetched_at=0")

    expire()
    online["up"] = False
    stale = public.rnd("가상")
    assert stale["stale"] is True and stale["projects"] == fresh["projects"] and "_stale" not in stale
    online["up"] = True
    expire()
    assert public.rnd("가상")["stale"] is False


def test_bill_check_goes_on_past_a_failed_bill_and_records_the_check(tmp_path):
    def fetch(url):
        if "BILL_NO=2" in url:
            raise OSError("no answer")
        return public_fetch(url)

    public = Public(Index(tmp_path), fetch)
    for number in ("1", "2"):
        public.watch({"bill_id": f"PRC_VIRTUAL_{number}", "bill_no": number, "age": "22", "name": "가상"})
    result = public.refresh("auto")  # before: the OSError stopped the whole check
    assert (result["checked"], result["failed"]) == (1, 1)
    check = public.index.get_state("bills.check")
    assert check["trigger"] == "auto" and check["failed"] == 1 and check["at"] > 0
    public.checking.acquire()
    with pytest.raises(RemoteError) as busy:
        public.refresh()
    assert busy.value.status == 409
    public.checking.release()


def test_bill_check_that_breaks_off_is_still_recorded(tmp_path):
    # Without a record of the attempt the daily tick would call again every minute.
    def fetch(url):
        if "BILL_NO=1" in url:
            raise RuntimeError("virtual")  # not a connection error, so nothing turns it into a failed bill
        return public_fetch(url)

    public = Public(Index(tmp_path), fetch)
    public.watch({"bill_id": "PRC_VIRTUAL_1", "bill_no": "1", "age": "22", "name": "가상"})
    with pytest.raises(RuntimeError):
        public.refresh("auto")
    check = public.index.get_state("bills.check")
    assert check["failed"] and check["at"] > 0 and check["trigger"] == "auto"
    assert public.checking.acquire(blocking=False)


def test_daily_bill_check_runs_only_when_due(tmp_path):
    (tmp_path / "docs").mkdir()
    settings = Settings(tmp_path / "docs", tmp_path / "data", password_hash("virtual-password"), auto_watch=True)
    with TestClient(create_app(settings, public_fetch)) as client:
        tick, index = client.app.state.bills_tick, Index(tmp_path / "data")
        assert tick() is None and index.get_state("bills.check") is None  # nothing watched: no request, no record
        client.post("/api/login", json={"password": "virtual-password"})
        csrf = client.get("/api/session").json()["csrf"]
        bill = client.get("/api/bills/search?q=가상").json()["bills"][0]
        client.post("/api/bills/watch", json=bill, headers={"x-csrf-token": csrf})
        assert tick() == {"checked": 1, "changed": 0, "failed": 0}
        assert tick() is None  # checked today already
        index.set_state("bills.check", {"at": 1, "failed": 1})
        assert tick() is not None  # a failed check is tried again an hour later
        assert client.get("/api/bills/watch/status").json()["trigger"] == "auto"


def test_public_cache_separates_sample_and_keyed_responses(tmp_path):
    def fetch(url):
        if "nzmimeepazxkubdpn" in url:
            count = 10 if "KEY=real-key" in url else 5
            rows = [{"BILL_ID": f"B{i}", "BILL_NO": str(i), "AGE": "22", "BILL_NAME": f"법안{i}"} for i in range(count)]
            return json.dumps({"nzmimeepazxkubdpn": [{"head": [{"list_total_count": 10}, {"RESULT": {"CODE": "INFO-000"}}]}, {"row": rows}]}).encode()
        if "ExpenditureBudgetInit5" in url:
            count = 10 if "Key=real-key" in url else 5
            rows = [{"SACTV_NM": f"사업{i}", "Y_YY_MEDI_KCUR_AMT": 100, "Y_YY_DFN_MEDI_KCUR_AMT": 100} for i in range(count)]
            return json.dumps({"ExpenditureBudgetInit5": [{"head": [{"list_total_count": 10}, {"RESULT": {"CODE": "INFO-000"}}]}, {"row": rows}]}).encode()
        raise AssertionError(url)

    index = Index(tmp_path)
    no_key = Public(index, fetch)
    assert len(no_key.bills("법안")["bills"]) == 5 and no_key.bills("법안")["limited"] is True
    assert len(no_key.budget("2026", "과기부")["rows"]) == 5 and no_key.budget("2026", "과기부")["limited"] is True
    with_key = Public(index, fetch, assembly_key="real-key", fiscal_key="real-key")
    assert len(with_key.bills("법안")["bills"]) == 10 and with_key.bills("법안")["limited"] is False
    assert len(with_key.budget("2026", "과기부")["rows"]) == 10 and with_key.budget("2026", "과기부")["limited"] is False
