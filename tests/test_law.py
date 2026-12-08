from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import json

import pytest
pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from docanalyzer.web.app import Settings, create_app
from docanalyzer.web.auth import password_hash
from docanalyzer.web.index import Index
from docanalyzer.web.law import LawClient, LawError, break_items

FIXTURES = json.loads((Path(__file__).parent / "fixtures" / "law.json").read_text(encoding="utf-8"))


def fake_fetch(url: str) -> bytes:
    """Answers DRF requests from synthetic fixtures shaped like the real JSON responses."""
    params = {key: values[0] for key, values in parse_qs(urlsplit(url).query).items()}
    assert params["OC"] == "virtual-oc" and params["type"] == "JSON"
    name = params["target"]
    if name == "eflaw":
        name = "eflaw_text" if "MST" in params else ("eflaw_search_single" if "시행령" in params["query"] else "eflaw_search")
    return json.dumps(FIXTURES[name], ensure_ascii=False).encode("utf-8")


@pytest.fixture
def law(tmp_path):
    calls = []
    def fetch(url):
        calls.append(url)
        return fake_fetch(url)
    client = LawClient("virtual-oc", Index(tmp_path), fetch)
    client.calls = calls
    return client


def test_search_versions_and_single_item(law):
    laws = law.search("가상기술 진흥법")["laws"]
    assert sorted((l["state"], l["effective"]) for l in laws) == [("시행예정", "20270101"), ("연혁", "20240101"), ("현행", "20260101")]
    assert {l["id"] for l in laws} == {"900001"}
    single = law.search("가상기술 진흥법 시행령")["laws"]
    assert len(single) == 1 and single[0]["kind"] == "대통령령"


def test_text_flattens_paragraphs_and_keeps_article_dates(law):
    text = law.text("1001", "20260101")
    articles = {a["label"]: a for a in text["articles"] if not a["heading"]}
    assert text["name"] == "가상기술 진흥법" and text["kind"] == "법률"
    assert "가. 시험용 기술" in articles["제2조"]["text"] and articles["제2조"]["note"] == "[전문개정 2025.7.1]"
    assert "제2조의2" in articles and articles["제5조"]["effective"] == "20270101"
    assert text["articles"][0]["heading"]


def test_delegated_groups_by_article(law):
    articles = law.delegated("900001")["articles"]
    assert articles["제2조"][0] == {"kind": "시행령", "law": "가상기술 진흥법 시행령", "article": "제2조", "title": "분야",
                                    "ref": "제2조제2항", "line": "대통령령으로 정한다"}
    assert articles["제2조"][1]["law"] == "가상 기본법 · 가상 육성법" and articles["제2조"][1]["article"] == ""
    assert articles["제5조"][0]["article"] == "제3조의2"


def test_compare_keeps_only_delegated_rows(law):
    rows = law.compare("1001")["rows"]
    assert [r["title"] for r in rows] == ["제2조(정의)", "제5조(지원사업)"]
    assert rows[1]["decree"][0]["title"] == "제3조의2(지원 절차)" and rows[1]["rule"][0]["law"] == "가상기술 진흥법 시행규칙"
    assert rows[0]["text"].split("\n") == ["①  가상기술이란 시험용 기술을 말한다.", "②  구체적인 분야는 대통령령으로 정한다."]


def test_break_items_splits_only_before_numbers():
    text = ("①  용어의 뜻은 다음과 같다.<개정 2024. 1. 16.>1.  “가상기술”이란 다음 각 목을 말한다."
            "가.  시험용 기술나.  검증용 기술②  구체적인 분야는 대통령령으로 정한다.")
    assert break_items(text).split("\n") == ["①  용어의 뜻은 다음과 같다.<개정 2024. 1. 16.>",
                                         "1.  “가상기술”이란 다음 각 목을 말한다.", "가.  시험용 기술",
                                         "나.  검증용 기술", "②  구체적인 분야는 대통령령으로 정한다."]

    assert break_items("11.  첫째12의3.  둘째") == "11.  첫째\n12의3.  둘째"


def test_cache_reuse_and_offline_fallback(law, monkeypatch):
    law.text("1001", "20260101"); law.text("1001", "20260101")
    assert len(law.calls) == 1  # numbered versions are cached without expiry
    law.search("가상기술 진흥법")
    with law.index.connection() as db:
        db.execute("UPDATE law_cache SET fetched_at=0")
    def offline(url):
        raise OSError("offline")
    law.fetch = offline
    assert law.search("가상기술 진흥법")["stale"] is True
    with pytest.raises(LawError):
        law.delegated("900001")


def test_api_requires_setting_and_validates(tmp_path):
    root = tmp_path / "docs"; root.mkdir()
    def app(oc):
        return TestClient(create_app(Settings(root, tmp_path / "state", password_hash("virtual-password"), law_oc=oc), remote_fetch=fake_fetch))
    with app("") as client:
        client.post("/api/login", json={"password": "virtual-password"})
        assert client.get("/api/session").json()["law"] is False
        assert client.get("/api/law/search?q=x").status_code == 404
    with app("virtual-oc") as client:
        client.post("/api/login", json={"password": "virtual-password"})
        assert client.get("/api/session").json()["law"] is True
        assert len(client.get("/api/law/search?q=가상기술 진흥법").json()["laws"]) == 3
        assert client.get("/api/law/text?mst=1001&efYd=20260101").json()["articles"]
        assert client.get("/api/law/text?mst=1001&efYd=2026").status_code == 400
        assert client.get("/api/law/delegated?id=abc").status_code == 400
        assert client.get("/api/law/compare?mst=1001").json()["rows"]


@pytest.mark.live
def test_live_law_api_shapes(tmp_path):
    """Real DRF call (free, no LLM). Uses DOCWORK_LAW_OC or the public sample ID."""
    import os
    law = LawClient(os.environ.get("DOCWORK_LAW_OC", "test"), Index(tmp_path))
    current = next(l for l in law.search("보건의료기술 진흥법")["laws"] if l["state"] == "현행" and l["kind"] == "법률")
    text = law.text(current["mst"], current["effective"])
    assert any(a["label"] == "제2조" and "보건의료기술" in a["text"] for a in text["articles"])
    assert any(item["kind"] == "시행령" for items in law.delegated(current["id"])["articles"].values() for item in items)
    assert law.compare(current["mst"])["rows"]
