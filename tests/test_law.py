from http.client import IncompleteRead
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


def test_cache_reuse_and_offline_fallback(law):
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


def test_error_notice_is_not_kept_without_expiry(law):
    # A used-up quota or an unapproved key answers 200 with a notice; versions kept forever must not keep it.
    real, notice = law.fetch, json.dumps({"result": "가상 오류 안내"}, ensure_ascii=False).encode("utf-8")
    law.fetch = lambda url: notice
    with pytest.raises(LawError) as missing:
        law.text("1001", "20260101")
    assert missing.value.status == 404 and law.compare("1001")["rows"] == []
    law.fetch = real
    assert law.text("1001", "20260101")["name"] == "가상기술 진흥법" and law.compare("1001")["rows"]
    with law.index.connection() as db:  # a notice kept before this fix is fetched again, and is no offline fallback
        db.execute("UPDATE law_cache SET body=? WHERE key LIKE '%eflaw%'", (notice.decode("utf-8"),))
    def offline(url):
        raise OSError("offline")
    law.fetch = offline
    with pytest.raises(LawError) as failed:
        law.text("1001", "20260101")
    assert failed.value.status == 502
    law.fetch = real
    assert law.text("1001", "20260101")["name"] == "가상기술 진흥법"


def test_search_notice_is_an_error_and_keeps_the_last_answer(law):
    real, notice = law.fetch, json.dumps({"result": "가상 오류 안내"}, ensure_ascii=False).encode("utf-8")
    law.fetch = lambda url: notice
    for ask in (law.search, law.admrul_search, law.delegated):
        with pytest.raises(LawError):  # not "0 laws" or "nothing delegated"
            ask("900001")
    law.fetch = lambda url: b'{"Law": "none"}'
    assert law.delegated("900001")["articles"] == {}
    law.fetch = real
    found = law.search("가상기술 진흥법")
    assert len(found["laws"]) == 3 and not found["stale"]
    with law.index.connection() as db:
        db.execute("UPDATE law_cache SET fetched_at=0")
    law.fetch = lambda url: notice
    kept = law.search("가상기술 진흥법")
    assert kept["laws"] == found["laws"] and kept["stale"] is True
    law.fetch = real
    assert not law.search("가상기술 진흥법")["stale"]


def test_search_reads_every_page_and_tells_when_some_are_left_out(law):
    total = 126
    def fetch(url):
        params = {key: values[0] for key, values in parse_qs(urlsplit(url).query).items()}
        law.calls.append(params)
        rows = [{"법령ID": "1", "법령일련번호": str(i), "법령명한글": "가상법", "시행일자": str(19000101 + i * 10000)} for i in range(total)]
        start = (int(params.get("page", "1")) - 1) * 100
        return json.dumps({"LawSearch": {"totalCnt": str(total), "law": rows[start:start + 100]}}).encode()
    law.fetch = fetch
    found = law.search("가상법")
    assert [call.get("page") for call in law.calls] == [None, "2"]
    assert len({row["mst"] for row in found["laws"]}) == found["total"] == 126
    with law.index.connection() as db:  # only the first page is fetched again, and by then one version more is out
        db.execute("UPDATE law_cache SET fetched_at=0 WHERE key NOT LIKE '%page=%'")
    total = 127
    found = law.search("가상법")
    assert found["total"] == 127 and len(found["laws"]) == 126
    total = 2000
    found = law.search("법")
    assert len(found["laws"]) == 500 and found["total"] == 2000


def test_admrul_in_force_flag_is_checked_again_after_a_day(law):
    flag = "Y"
    law.fetch = lambda url: json.dumps({"AdmRulService": {"행정규칙기본정보": {"행정규칙명": "가상 고시", "현행여부": flag}}}).encode()
    assert law.admrul_text("9001")["current"] is True
    flag = "N"
    assert law.admrul_text("9001")["current"] is True  # kept for the day
    with law.index.connection() as db:
        db.execute("UPDATE law_cache SET fetched_at=fetched_at-90000")
    assert law.admrul_text("9001")["current"] is False
    with law.index.connection() as db:
        db.execute("UPDATE law_cache SET fetched_at=0")
    def offline(url):
        raise OSError("offline")
    law.fetch = offline
    assert law.admrul_text("9001")["stale"] is True


def test_broken_off_answer_falls_back_to_the_last_one(law):
    found = law.search("가상기술 진흥법")
    with law.index.connection() as db:
        db.execute("UPDATE law_cache SET fetched_at=0")
    def broken(url):
        raise IncompleteRead(b"{", 100)
    law.fetch = broken
    assert law.search("가상기술 진흥법") == {**found, "stale": True}
    with pytest.raises(LawError):
        law.search("가상기술 진흥법 시행령")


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


def watch_fetch(rows: dict):
    """Answers watch checks (LID searches) from `rows`, law ID → list of (MST, state, effective); other calls as fake_fetch."""
    def fetch(url):
        params = {key: values[0] for key, values in parse_qs(urlsplit(url).query).items()}
        if "LID" not in params:
            return fake_fetch(url)
        assert params["nw"] == "2,3" and "query" not in params  # current and upcoming only, by ID so renames still match
        if rows.get(params["LID"]) is None:
            raise OSError("offline")
        if isinstance(rows[params["LID"]], dict):  # an answer without the search result, e.g. an error notice
            return json.dumps(rows[params["LID"]], ensure_ascii=False).encode("utf-8")
        law = [{"법령ID": params["LID"], "법령일련번호": mst, "현행연혁코드": state, "시행일자": effective, "공포일자": "20260601",
                "법령명한글": "가상기술 진흥법"} for mst, state, effective in rows[params["LID"]]]
        return json.dumps({"LawSearch": {"law": law}}, ensure_ascii=False).encode("utf-8")
    return fetch


def test_law_watch_alerts_on_promulgation_and_on_enforcement(tmp_path):
    rows = {"900001": [("1001", "현행", "20260101")]}
    law = LawClient("virtual-oc", Index(tmp_path), watch_fetch(rows))
    law.watch({"id": "900001", "name": "가상기술 진흥법", "kind": "법률", "ministry": "가상부"})
    assert law.refresh() == {"checked": 1, "changed": 0, "failed": 0, "missing": 0}  # versions known at watch time are no news
    rows["900001"].append(("1002", "시행예정", "20270101"))
    assert law.refresh()["changed"] == 1
    [row] = law.watched()
    assert row["changed"] and row["news"] == {"mst": "1002", "state": "시행예정", "effective": "20270101", "promulgated": "20260601"}
    law.seen("900001")
    assert law.refresh()["changed"] == 0 and not law.watched()[0]["changed"]
    rows["900001"] = [("1002", "현행", "20270101")]  # the same version taking effect is the second alert
    assert law.refresh()["changed"] == 1 and law.watched()[0]["news"]["state"] == "현행"
    assert law.index.get_state("laws.check")["trigger"] == "manual"


def test_law_watch_tells_missing_from_failed(tmp_path):
    rows = {"900001": [("1001", "현행", "20260101")], "900002": [("2001", "현행", "20260101")], "900003": None}
    law = LawClient("virtual-oc", Index(tmp_path), watch_fetch(rows))
    for law_id in rows:
        law.watch({"id": law_id, "name": f"가상법 {law_id}"})
    checked_at = {row["law_id"]: row["checked"] for row in law.watched()}
    rows["900002"] = []  # repealed or no longer answered under this ID
    rows["900001"] = None  # connection lost: the answer kept from the watch-time check comes back stale
    result = law.refresh()
    assert result == {"checked": 1, "changed": 0, "failed": 2, "missing": 1}  # one law failing does not stop the others
    watched = {row["law_id"]: row for row in law.watched()}
    assert watched["900002"]["missing"] and not watched["900002"]["changed"]
    assert watched["900001"]["checked"] == checked_at["900001"]  # a stale answer is not a check
    rows["900002"] = [("2001", "현행", "20260101")]
    law.refresh()
    assert not any(row["changed"] for row in law.watched())  # coming back after a miss is not news either
    law.checking.acquire()
    with pytest.raises(LawError) as busy:
        law.refresh()
    assert busy.value.status == 409
    law.checking.release()


def test_law_watch_error_answer_is_a_failed_check(tmp_path):
    # A key not yet approved or a used-up quota still answers 200, without LawSearch: that says nothing about repeal.
    rows = {"900001": [("1001", "현행", "20260101")]}
    law = LawClient("virtual-oc", Index(tmp_path), watch_fetch(rows))
    law.watch({"id": "900001", "name": "가상기술 진흥법"})
    rows["900001"] = {"result": "가상 오류 안내"}
    assert law.refresh() == {"checked": 0, "changed": 0, "failed": 1, "missing": 0}
    assert not law.watched()[0]["missing"]
    rows["900001"] = {"LawSearch": "가상 오류 안내"}
    assert law.refresh()["failed"] == 1 and law.index.get_state("laws.check")["failed"] == 1
    law._check = lambda row: {}["unexpected"]  # a check that breaks off is still recorded, so the tick waits an hour
    with pytest.raises(KeyError):
        law.refresh("auto")
    assert law.index.get_state("laws.check")["trigger"] == "auto" and law.checking.acquire(blocking=False)


def test_law_watch_routes(tmp_path):
    root = tmp_path / "docs"; root.mkdir()
    rows = {"900001": [("1001", "현행", "20260101")]}
    def app(oc):
        settings = Settings(root, tmp_path / "state", password_hash("virtual-password"), law_oc=oc, auto_watch=True)
        return TestClient(create_app(settings, remote_fetch=watch_fetch(rows)))
    with app("") as client:
        client.post("/api/login", json={"password": "virtual-password"})
        assert client.get("/api/law/watch").status_code == 404
        assert client.app.state.laws_tick() is None
    with app("virtual-oc") as client:
        assert client.get("/api/law/watch").status_code == 401
        client.post("/api/login", json={"password": "virtual-password"})
        headers = {"x-csrf-token": client.get("/api/session").json()["csrf"]}
        assert client.post("/api/law/watch", json={"id": "abc", "name": "x"}, headers=headers).status_code == 400
        assert client.post("/api/law/watch", json={"id": "900001", "name": "가상기술 진흥법"}, headers=headers).json() == {"watched": True}
        tick = client.app.state.laws_tick
        assert tick() == {"checked": 1, "changed": 0, "failed": 0, "missing": 0}
        assert tick() is None  # checked today already
        assert client.get("/api/law/watch/status").json()["trigger"] == "auto"
        rows["900001"].append(("1002", "시행예정", "20270101"))
        assert client.post("/api/law/watch/refresh", headers=headers).json()["changed"] == 1
        assert client.get("/api/law/watch").json()[0]["changed"]
        client.post("/api/law/watch/900001/seen", headers=headers)
        assert not client.get("/api/law/watch").json()[0]["changed"]
        assert client.delete("/api/law/watch/900001", headers=headers).json() == {"deleted": True}
        assert client.delete("/api/law/watch/900001", headers=headers).status_code == 404
