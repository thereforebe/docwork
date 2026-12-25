from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import csv
import io
import json

import pytest
pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from docanalyzer.web.app import Settings, create_app
from docanalyzer.web.auth import password_hash
from docanalyzer.web.index import Index
from docanalyzer.web.papers import Papers, parse_kci, parse_pubmed, to_csv
from docanalyzer.web.remote import RemoteError
from docanalyzer.web.stats import Stats, ids_from_url

FIXTURES = Path(__file__).parent / "fixtures" / "research"


def research_fetch(url: str) -> bytes:
    """Synthetic PubMed/KCI/KOSIS answers shaped like the real responses."""
    parts = urlsplit(url)
    params = {key: values[0] for key, values in parse_qs(parts.query).items()}
    if parts.path.endswith("esearch.fcgi"):
        name = "esearch.json"
    elif parts.path.endswith("efetch.fcgi"):
        name = "efetch.xml"
    elif "kci.go.kr" in parts.netloc:
        name = "kci.xml" if params.get("key") == "virtual-kci" else "kci_error.xml"
    else:
        assert params["apiKey"] == "virtual-kosis"
        if params["tblId"] == "DT_VIRTUAL_BIG":  # too many cells unless narrowed
            name = "kosis_a.json" if params["objL1"] == "00" else "kosis_big.json"
        elif params["tblId"] == "DT_VIRTUAL_TWO":  # needs objL1 and objL2
            name = "kosis_a.json" if "objL2" in params else "kosis_objl.json"
        else:
            name = {"DT_VIRTUAL_A": "kosis_a.json", "DT_VIRTUAL_B": "kosis_b.json"}.get(params["tblId"], "kosis_error.json")
    return (FIXTURES / name).read_bytes()


def test_parse_pubmed_and_kci():
    pubmed = parse_pubmed((FIXTURES / "efetch.xml").read_bytes())["records"]
    assert [r["doi"] for r in pubmed] == ["10.9999/VIRTUAL.1", "10.9999/virtual.2"]  # reference DOIs ignored
    assert pubmed[0]["abstract"] == "BACKGROUND: Virtual background.\nRESULTS: Virtual results."
    assert pubmed[0]["authors"] == "Kim A; Virtual Group" and pubmed[1]["year"] == "2024"
    assert pubmed[1]["title"] == "Training grants and retention: a virtual cohort"
    kci = parse_kci((FIXTURES / "kci.xml").read_bytes())
    assert kci["total"] == 2 and kci["records"][0]["journal"] == "가상 정책학회지" and kci["records"][0]["source_id"] == "ART0000001"
    assert kci["records"][1]["url"].endswith("ART0000002")
    with pytest.raises(RemoteError, match="등록되지 않은 key"):
        parse_kci((FIXTURES / "kci_error.xml").read_bytes())


def test_import_dedupes_and_records_screening(tmp_path):
    papers = Papers(Index(tmp_path), research_fetch, kci_key="virtual-kci")
    project = papers.create("가상 의사과학자")["id"]
    assert papers.import_(project, "pubmed", "physician scientist") == {"found": 2, "added": 2, "duplicates": 0, "stale": False}
    # KCI record 1 has the same DOI as PubMed record 1 (case differs), so only one new row is added.
    assert papers.import_(project, "kci", "의사과학자") == {"found": 2, "added": 1, "duplicates": 1, "stale": False}
    rows = papers.rows(project)["papers"]
    first = next(r for r in rows if r["source_id"] == "900001")
    updated = papers.update(first["id"], {"decision": "include", "stage": "원문검토", "country": "가상국", "title": "무시"})
    assert updated["decision"] == "include" and updated["country"] == "가상국" and updated["title"] != "무시"
    assert len(papers.rows(project, decision="include")["papers"]) == 1
    assert papers.rows(project)["counts"] == {"": 2, "include": 1}
    with pytest.raises(RemoteError):
        papers.update(first["id"], {"decision": "yes"})
    with pytest.raises(RemoteError):
        Papers(Index(tmp_path), research_fetch).import_(project, "kci", "x")  # no KCI key


def test_csv_bom_and_formula_guard():
    text = to_csv(("title", "value"), [{"title": "=HYPERLINK(1)", "value": "-1.5"}, {"title": "@x", "value": "+3"}])
    assert text.startswith("﻿")
    rows = list(csv.reader(io.StringIO(text[1:])))
    assert rows[1] == ["'=HYPERLINK(1)", "-1.5"] and rows[2] == ["'@x", "+3"]


def test_stats_rows_evidence_and_checks(tmp_path):
    stats = Stats(Index(tmp_path), "virtual-kosis", research_fetch)
    assert ids_from_url("https://kosis.kr/statHtml/statHtml.do?orgId=999&tblId=DT_VIRTUAL_A&conn_path=I2") == ("999", "DT_VIRTUAL_A")
    a = stats.register("의사 수", "가상기관", "999", "DT_VIRTUAL_A")
    b = stats.register("연구비", "", "998", "DT_VIRTUAL_B", prd_se="Q", periods=4)
    rows = stats.rows(a["id"])["rows"]
    assert rows[0]["classification"] == "전국 > 남자" and rows[0]["unit"] == "명" and rows[1]["value"] == "-1.5"
    evidence = stats.evidence([a["id"], b["id"]])
    assert evidence["sources"][0].startswith("자료: 가상기관, 「가상 의사 수」, KOSIS(최종수정 2025-06-30, 검색일 ")
    assert "작성기관 미기재" in evidence["sources"][1]
    assert any("단위" in c for c in evidence["checks"]) and any("주기" in c for c in evidence["checks"])
    assert any("마지막 시점" in c for c in evidence["checks"])
    csv_text = stats.csv([a["id"], b["id"]])
    assert "'=SUM(A1)" in csv_text and ",-1.5," in csv_text and "자료: 가상기관" in csv_text
    notes = [r for r in csv.reader(io.StringIO(csv_text)) if r and r[0].startswith(("자료", "확인"))]
    assert notes and all(len(r) == 1 for r in notes), notes
    bad = stats.register("오류", "", "1", "DT_MISSING")
    with pytest.raises(RemoteError, match="필수요청변수"):
        stats.rows(bad["id"])
    with pytest.raises(RemoteError):
        stats.register("x", "", "../1", "T")
    two = stats.register("2단 분류", "", "999", "DT_VIRTUAL_TWO")
    assert stats.rows(two["id"])["rows"] and stats.table(two["id"])["levels"] == 2
    big = stats.register("큰 표", "", "999", "DT_VIRTUAL_BIG")
    with pytest.raises(RemoteError, match="분류·항목 코드"):
        stats.rows(big["id"])
    assert stats.rows(stats.register("좁힌 표", "", "999", "DT_VIRTUAL_BIG", obj="00", itm="T1+T2")["id"])["rows"]


def test_research_api(tmp_path):
    root = tmp_path / "docs"
    root.mkdir()

    def app(**keys):
        return TestClient(create_app(Settings(root, tmp_path / "state", password_hash("virtual-password"), **keys),
                                     remote_fetch=research_fetch))

    with app() as client:
        csrf = {"X-CSRF-Token": client.post("/api/login", json={"password": "virtual-password"}).json()["csrf"]}
        assert client.get("/api/session").json()["stats"] is False
        assert client.get("/api/stats/tables").status_code == 404
        project = client.post("/api/papers/projects", json={"name": "가상"}, headers=csrf).json()["id"]
        url = f"/api/papers/projects/{project}/import"
        assert client.post(url, json={"source": "pubmed", "query": "x", "max": 500}, headers=csrf).status_code == 400
        assert client.post(url, json={"source": "pubmed", "query": "x"}, headers=csrf).json()["added"] == 2
        paper = client.get(f"/api/papers/projects/{project}").json()["papers"][0]["id"]
        changed = client.patch(f"/api/papers/{paper}", json={"decision": "exclude", "reason": "가상"}, headers=csrf)
        assert changed.json()["decision"] == "exclude"
        assert client.delete(f"/api/papers/{paper}", headers=csrf).json()["deleted"] is True
        assert client.delete(f"/api/papers/{paper}", headers=csrf).status_code == 404
        assert len(client.get(f"/api/papers/projects/{project}").json()["papers"]) == 1
        assert client.delete(f"/api/papers/projects/{project}").status_code == 403  # CSRF required
        exported = client.get(f"/api/papers/projects/{project}/export.csv")
        assert exported.headers["content-type"].startswith("text/csv") and exported.content.startswith("﻿".encode())
    with app(kosis_key="virtual-kosis", kci_key="virtual-kci") as client:
        csrf = {"X-CSRF-Token": client.post("/api/login", json={"password": "virtual-password"}).json()["csrf"]}
        session = client.get("/api/session").json()
        assert (session["law"], session["kci"], session["stats"]) == (False, True, True)
        table = client.post("/api/stats/tables", headers=csrf, json={
            "url": "https://kosis.kr/statHtml/statHtml.do?orgId=999&tblId=DT_VIRTUAL_A", "org_name": "가상기관"}).json()
        assert client.get(f"/api/stats/evidence?ids={table['id']}").json()["rows"]
        assert client.get("/api/stats/evidence?ids=1,x").status_code == 400
        assert "가상 의사 수" in client.get(f"/api/stats/evidence.csv?ids={table['id']}").content.decode("utf-8-sig")
        assert client.delete(f"/api/stats/tables/{table['id']}", headers=csrf).json()["deleted"] is True
        assert client.get("/api/stats/tables").json() == []
        project = client.post("/api/papers/projects", json={"name": "삭제"}, headers=csrf).json()["id"]
        client.post(f"/api/papers/projects/{project}/import", json={"source": "pubmed", "query": "x"}, headers=csrf)
        assert client.delete(f"/api/papers/projects/{project}", headers=csrf).json() == {"deleted": True, "papers": 2}
        assert client.get(f"/api/papers/projects/{project}").status_code == 404


@pytest.mark.live
def test_live_research_sources(tmp_path):
    """Real calls: PubMed always (no key); KCI/KOSIS only when their keys are in the environment."""
    import os
    papers = Papers(Index(tmp_path), kci_key=os.environ.get("DOCWORK_KCI_KEY", ""))
    project = papers.create("live")["id"]
    assert papers.import_(project, "pubmed", "physician-scientist training", limit=5)["added"] >= 1
    if papers.kci_key:
        assert papers.import_(project, "kci", "의사과학자", limit=5)["found"] >= 1
    if os.environ.get("DOCWORK_KOSIS_KEY"):
        stats = Stats(Index(tmp_path), os.environ["DOCWORK_KOSIS_KEY"])
        table = stats.register("인구", "통계청", "101", "DT_1B04005N", periods=2, obj="00")
        assert stats.rows(table["id"])["rows"]


def test_import_into_deleted_project_is_refused(tmp_path):
    # Deleting the project during the fetch frees its id; a new project reusing it must not get the old results.
    papers = Papers(Index(tmp_path))
    original = papers.create("ORIGINAL")
    replacement = {}

    def fetch(query, limit):
        papers.delete_project(original["id"])
        replacement.update(papers.create("NEW"))
        return [{"source": "PubMed", "source_id": "1", "doi": "10.1/x", "title": "OLD_RESULT", "authors": "",
                 "journal": "", "year": "2025", "url": "", "abstract": ""}], False

    papers._pubmed = fetch
    with pytest.raises(RemoteError, match="삭제"):
        papers.import_(original["id"], "pubmed", "OLD_QUERY")
    rows = papers.rows(replacement["id"])
    assert rows["project"]["query"] == "" and rows["papers"] == []


def test_stats_csv_keeps_screen_checks(tmp_path):
    stats = Stats(Index(tmp_path), "synthetic", lambda url: b"")
    table = stats.register("SYNTHETIC", "가상기관", "100", "TABLE")
    stats.cache.fetch = lambda url: json.dumps([{"TBL_NM": "가상통계표", "UNIT_NM": "명", "PRD_DE": "2025",
                                                 "PRD_SE": "Y", "DT": "1", "LST_CHN_DE": "20260101"}]).encode()
    stats.rows(table["id"])
    with stats.index.connection() as db:
        db.execute("UPDATE law_cache SET fetched_at=0")

    def offline(url):
        raise OSError("offline")

    stats.cache.fetch = offline
    exported = stats.csv([table["id"]])
    assert "확인: 연결 실패로 저장된 결과" in exported and "확인: 모집단" in exported


def test_pubmed_error_text_is_an_error(tmp_path):
    index = Index(tmp_path)
    for answer in (b'{"error": "API rate limit exceeded"}', b'{"esearchresult": {"ERROR": "Search Backend failed"}}'):
        papers = Papers(index, lambda url: answer)
        project = papers.create("가상 프로젝트")["id"]
        with pytest.raises(RemoteError, match="rate limit|Backend"):  # not "0 found", kept for a day
            papers.import_(project, "pubmed", "virtual")
    papers = Papers(index, research_fetch)
    assert papers.import_(project, "pubmed", "virtual")["found"] > 0


def test_import_and_enrich_report_stale_cache_per_request(tmp_path):
    """리뷰 4: 기간이 지난 캐시를 연결 실패로 다시 쓰면 그 요청의 응답만 stale=true다(배치 하나만 실패해도)."""
    down = set()  # 실패시킬 호출 경로 조각

    def fetch(url):
        if any(part in url for part in down):
            raise OSError("offline")
        if "openalex" in url:
            return json.dumps({"results": [dict(doi="https://doi.org/10.9999/virtual.1", cited_by_count=3,
                                                 open_access={"is_oa": False}, authorships=[])]}).encode()
        return research_fetch(url)

    papers = Papers(Index(tmp_path), fetch, kci_key="virtual-kci")
    project = papers.create("가상")["id"]

    def expire():
        with papers.index.connection() as db:
            db.execute("UPDATE law_cache SET fetched_at=0")

    assert papers.import_(project, "pubmed", "q")["stale"] is False
    assert papers.import_(project, "kci", "q")["stale"] is False
    assert papers.enrich(project)["stale"] is False
    expire()
    down.update({"efetch.fcgi", "kci.go.kr", "openalex"})  # esearch는 새로 받고 efetch만 보관본(혼합)
    mixed = papers.import_(project, "pubmed", "q")
    assert mixed["stale"] is True and mixed["found"] == 2  # 캐시를 써서 결과는 그대로
    assert papers.import_(project, "kci", "q")["stale"] is True
    assert papers.enrich(project)["stale"] is True
    down.clear()
    expire()
    assert papers.import_(project, "pubmed", "q")["stale"] is False  # 다음 요청은 정상 복구
    assert papers.enrich(project)["stale"] is False
