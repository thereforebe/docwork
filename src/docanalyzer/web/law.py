"""국가법령정보 공동활용 API 조회와 SQLite 응답 보관.

브라우저 대신 서버가 호출해 인증 ID(OC)를 숨기고, 본문처럼 판(MST)별로 바뀌지 않는 응답은 계속 재사용한다.
"""
from collections.abc import Callable
from urllib.parse import urlencode
import json
import re
import threading
import time

from .remote import DAY, RemoteCache, RemoteError, as_list, http_fetch

BASE = "https://www.law.go.kr/DRF/"
LawError = RemoteError  # kept for existing imports
MAX_PAGES = 5  # 100 rows each; a one-letter query matches thousands
WATCH_SCHEMA = """
CREATE TABLE IF NOT EXISTS law_watch (
    law_id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '', ministry TEXT NOT NULL DEFAULT '',
    known TEXT NOT NULL DEFAULT '[]', news TEXT NOT NULL DEFAULT '{}', checked REAL NOT NULL DEFAULT 0,
    missing INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL DEFAULT 0, added REAL NOT NULL
);
"""


def flatten(value) -> str:
    """Join paragraph/item/subitem text that the API nests in lists of lists."""
    if isinstance(value, list):
        return "\n".join(filter(None, (flatten(item) for item in value)))
    return str(value or "").strip()


def break_items(text: str) -> str:
    """thdCmp 조내용에는 줄바꿈이 없고 항·호·목 번호 뒤에 공백 두 칸만 있어 그 앞에서 줄을 나눈다."""
    return re.sub(r"(?<=\S)(?=(?:[①-⑳]|(?<![\d의])\d+(?:의\d+)?\.|[가나다라마바사아자차카타파하]\.) {2})", "\n", text)


def article_label(number, branch="") -> str:
    branch = str(branch or "").lstrip("0")
    return f"제{int(number)}조" + (f"의{branch}" if branch else "") if str(number).isdigit() else str(number)


class LawClient:
    def __init__(self, oc: str, index, fetch: Callable[[str], bytes] = http_fetch):
        self.oc, self.index, self.cache = oc, index, RemoteCache(index, fetch)
        self.checking = threading.Lock()  # the daily check and the user's button do not run side by side
        with index.connection() as db:
            db.executescript(WATCH_SCHEMA)

    @property
    def fetch(self):
        return self.cache.fetch

    @fetch.setter
    def fetch(self, value):
        self.cache.fetch = value

    def _get(self, service: str, params: dict, ttl: float | None, expect: str | None = None) -> dict:
        params = {"target": params.pop("target"), "type": "JSON", **params}
        return self.cache.get(service + "?" + urlencode(sorted(params.items())),
                              BASE + service + "?" + urlencode({"OC": self.oc, **params}), ttl,
                              failure="법령 API에 연결하지 못했습니다. NAS 인터넷 연결과 OPEN API 신청 상태를 확인하세요",
                              expect=expect)

    def _search(self, params: dict, key: str, item: str) -> tuple[list[dict], dict]:
        """All result pages. A version missing from the rows would make another one look in force, so `total` tells
        the page when some were left out."""
        rows, total, stale = [], 0, False
        for page in range(1, MAX_PAGES + 1):
            body = self._get("lawSearch.do", {**params, "display": "100", **({"page": str(page)} if page > 1 else {})}, DAY, key)
            answer = body.get(key)
            if not isinstance(answer, dict):  # a key not approved or a used-up quota answers 200 with a notice
                raise LawError("법령 API가 검색 결과 대신 안내를 보냈습니다. OPEN API 신청 상태와 하루 한도를 확인하세요")
            found = as_list(answer.get(item))
            rows += found
            stale = stale or body.get("_stale", False)
            count = str(answer.get("totalCnt", ""))
            total = max(total, int(count) if count.isdigit() else 0)  # pages kept on different days may disagree
            if not found or len(rows) >= total:
                break
        return rows, {"total": max(total, len(rows)), "stale": stale}

    def search(self, query: str) -> dict:
        rows, state = self._search({"target": "eflaw", "query": query, "nw": "1,2,3"}, "LawSearch", "law")
        laws = [{"id": law.get("법령ID", ""), "mst": law.get("법령일련번호", ""), "name": law.get("법령명한글", ""),
                 "kind": law.get("법령구분명", ""), "state": law.get("현행연혁코드", ""), "effective": law.get("시행일자", ""),
                 "promulgated": law.get("공포일자", ""), "change": law.get("제개정구분명", ""),
                 "ministry": law.get("소관부처명", "")}
                for law in rows]
        laws.sort(key=lambda law: (law["name"], law["effective"]), reverse=True)
        return {"laws": laws, **state}

    # ── 관심 법령: 새 판의 공포(시행예정)와 시행을 하루 한 번 확인 ─────────────
    def watch(self, law: dict) -> dict:
        law_id = str(law.get("id", ""))
        if not re.fullmatch(r"\d{1,12}", law_id) or not law.get("name"):
            raise LawError("법령 정보가 부족합니다", 400)
        with self.index.connection() as db:
            added = db.execute("INSERT OR IGNORE INTO law_watch(law_id, name, kind, ministry, added) VALUES(?,?,?,?,?)",
                               (law_id, *(str(law.get(key, ""))[:500] for key in ("name", "kind", "ministry")), time.time())).rowcount
        if added:
            try:  # the versions out at watch time are the baseline; if the API is down, the first later check sets it
                self._check(self.watched(law_id)[0])
            except LawError:
                pass
        return {"watched": True}

    def unwatch(self, law_id: str) -> dict:
        with self.index.connection() as db:
            if not db.execute("DELETE FROM law_watch WHERE law_id=?", (law_id,)).rowcount:
                raise LawError("관심 법령이 없습니다", 404)
        return {"deleted": True}

    def watched(self, law_id: str = "") -> list[dict]:
        with self.index.connection() as db:
            rows = db.execute("SELECT * FROM law_watch WHERE ?='' OR law_id=? ORDER BY changed DESC, name", (law_id, law_id))
            return [{**dict(row), "known": json.loads(row["known"]), "news": json.loads(row["news"])} for row in rows]

    def seen(self, law_id: str) -> dict:
        with self.index.connection() as db:
            db.execute("UPDATE law_watch SET changed=0 WHERE law_id=?", (law_id,))
        return {"ok": True}

    def refresh(self, trigger: str = "manual") -> dict:
        if not self.checking.acquire(blocking=False):
            raise LawError("관심 법령을 확인하는 중입니다. 잠시 뒤에 다시 보세요", 409)
        # Recorded even when a check breaks off, so the daily tick does not call the API again every minute.
        result = {"checked": 0, "changed": 0, "failed": 1, "missing": 0}
        try:
            counts = {"checked": 0, "changed": 0, "failed": 0, "missing": 0}
            for law in self.watched():
                try:
                    outcome = self._check(law)
                except LawError:  # one law the API could not answer does not stop the others
                    outcome = "failed"
                counts["checked" if outcome != "failed" else "failed"] += 1
                if outcome in ("changed", "missing"):
                    counts[outcome] += 1
            result = counts
        finally:
            self.checking.release()
            self.index.set_state("laws.check", {"at": time.time(), "trigger": trigger, **result})
        return result

    def _check(self, law: dict) -> str:
        # By law ID rather than name, so a renamed law still matches; nw=2,3 asks for upcoming and current versions only.
        body = self._get("lawSearch.do", {"target": "eflaw", "LID": law["law_id"], "nw": "2,3", "display": "100"}, 0, "LawSearch")
        if body.get("_stale"):  # offline: the cached answer is not a check, keep the last success time
            return "failed"
        search = body.get("LawSearch")
        if not isinstance(search, dict):  # an error notice (key not approved, quota used up) says nothing about repeal
            return "failed"
        versions = {f"{row.get('법령일련번호')}:{row.get('현행연혁코드')}:{row.get('시행일자')}": row
                    for row in as_list(search.get("law"))
                    if row.get("법령ID") == law["law_id"] and row.get("현행연혁코드") in ("현행", "시행예정")}
        if not versions:
            with self.index.connection() as db:
                db.execute("UPDATE law_watch SET missing=1, checked=? WHERE law_id=?", (time.time(), law["law_id"]))
            return "missing"
        # A version promulgated (시행예정) and the same version taking effect (현행) are each news once.
        new = [row for key, row in versions.items() if key not in law["known"]] if law["known"] else []
        if new:
            row = max(new, key=lambda row: row.get("시행일자", ""))
            law["news"] = {"mst": row.get("법령일련번호", ""), "state": row.get("현행연혁코드", ""),
                           "effective": row.get("시행일자", ""), "promulgated": row.get("공포일자", "")}
        with self.index.connection() as db:
            db.execute("UPDATE law_watch SET known=?, news=?, missing=0, checked=?, changed=changed OR ? WHERE law_id=?",
                       (json.dumps(sorted(versions), ensure_ascii=False), json.dumps(law["news"], ensure_ascii=False),
                        time.time(), int(bool(new)), law["law_id"]))
        return "changed" if new else "checked"

    def text(self, mst: str, effective: str) -> dict:
        # A numbered version (MST) at a given effective date never changes, so it is kept without expiry.
        body = self._get("lawService.do", {"target": "eflaw", "MST": mst, "efYd": effective}, None, "법령").get("법령")
        if not body:
            raise LawError("법령 본문이 없습니다", 404)
        info = body.get("기본정보", {})
        articles = []
        for unit in as_list(body.get("조문", {}).get("조문단위")):
            lines = [unit.get("조문내용", "")]
            for paragraph in as_list(unit.get("항")):
                lines.append(paragraph.get("항내용", ""))
                for item in as_list(paragraph.get("호")):
                    lines.append(item.get("호내용", ""))
                    lines += [sub.get("목내용", "") for sub in as_list(item.get("목"))]
            articles.append({"number": unit.get("조문번호", ""), "branch": unit.get("조문가지번호", ""),
                             "label": article_label(unit.get("조문번호", ""), unit.get("조문가지번호", "")),
                             "title": unit.get("조문제목", ""), "heading": unit.get("조문여부") != "조문",
                             "effective": unit.get("조문시행일자", ""), "note": flatten(unit.get("조문참고자료")),
                             "text": "\n".join(filter(None, (flatten(line) for line in lines)))})
        return {"id": info.get("법령ID", ""), "mst": mst, "name": info.get("법령명_한글", ""),
                "kind": info.get("법종구분", {}).get("content", "") if isinstance(info.get("법종구분"), dict) else "",
                "effective": info.get("시행일자", effective), "promulgated": info.get("공포일자", ""),
                "articles": articles}

    def delegated(self, law_id: str) -> dict:
        body = self._get("lawService.do", {"target": "lsDelegated", "ID": law_id}, DAY, "lsDelegated")
        if "lsDelegated" not in body and "result" in body:  # the notice of a refused call, not "nothing delegated"
            raise LawError("법령 API가 위임법령 대신 안내를 보냈습니다")
        by_article: dict[str, list] = {}
        for entry in as_list(body.get("lsDelegated", {}).get("법령", {}).get("위임조문정보")):
            article = entry.get("조정보", {})
            label = article_label(article.get("조문번호", ""), article.get("조문가지번호", ""))
            for group in as_list(entry.get("위임정보")):
                titles, kinds = as_list(group.get("위임법령제목")), as_list(group.get("위임구분"))
                # Several cited laws share one detail list, so a link to one specific law would be a guess.
                law = titles[0] if len(titles) == 1 else " · ".join(titles)
                for detail in as_list(group.get("위임법령조문정보")):
                    number = detail.get("위임법령조문번호", "0")
                    by_article.setdefault(label, []).append({
                        "kind": kinds[0] if len(set(kinds)) == 1 else "인용법령", "law": law,
                        "article": "" if number in ("", "0") else article_label(number, detail.get("위임법령조문가지번호", "")),
                        "title": detail.get("위임법령조문제목", ""), "ref": detail.get("조항호목", ""),
                        "line": detail.get("라인텍스트", "")})
        return {"articles": by_article, "stale": body.get("_stale", False)}

    def compare(self, mst: str) -> dict:
        body = self._get("lawService.do", {"target": "thdCmp", "MST": mst, "knd": "2"}, None, "LspttnThdCmpLawXService")
        root = body.get("LspttnThdCmpLawXService", {})
        rows = []
        for article in as_list(root.get("위임조문삼단비교", {}).get("법률조문")):
            lower = {kind: [{"law": item.get("법령명", ""), "title": item.get("조제목", ""), "text": break_items(item.get("조내용", ""))}
                            for item in as_list(article.get(f"{kind}조문"))] for kind in ("시행령", "시행규칙")}
            if lower["시행령"] or lower["시행규칙"]:
                rows.append({"title": article.get("조제목", ""), "text": break_items(article.get("조내용", "")),
                             "decree": lower["시행령"], "rule": lower["시행규칙"]})
        return {"name": root.get("기본정보", {}).get("법령명", ""), "rows": rows}


    def admrul_search(self, query: str) -> dict:
        rows, state = self._search({"target": "admrul", "query": query}, "AdmRulSearch", "admrul")
        rules = [{"id": rule.get("행정규칙ID", ""), "mst": rule.get("행정규칙일련번호", ""), "name": rule.get("행정규칙명", ""),
                  "kind": rule.get("행정규칙종류", ""), "state": rule.get("현행연혁구분", ""),
                  "effective": rule.get("시행일자", ""), "promulgated": rule.get("발령일자", ""),
                  "change": rule.get("제개정구분명", ""), "ministry": rule.get("소관부처명", "")}
                 for rule in rows]
        return {"laws": rules, **state}

    def admrul_text(self, serial: str) -> dict:
        # The text of one issued version never changes, but the answer also says whether it is still in force.
        body = self._get("lawService.do", {"target": "admrul", "ID": serial}, DAY, "AdmRulService")
        stale, body = body.get("_stale", False), body.get("AdmRulService")
        if not body:
            raise LawError("행정규칙 본문이 없습니다", 404)
        info = body.get("행정규칙기본정보", {})
        files = body.get("첨부파일", {}) or {}
        attachments = [{"name": name, "url": url} for name, url in
                       zip(as_list(files.get("첨부파일명")), as_list(files.get("첨부파일링크")))
                       if str(url).startswith(("http://law.go.kr/", "https://law.go.kr/", "http://www.law.go.kr/", "https://www.law.go.kr/"))]
        appendix = [flatten(item.get("부칙내용")) for item in as_list(body.get("부칙"))]
        return {"name": info.get("행정규칙명", ""), "kind": info.get("행정규칙종류", ""), "mst": serial,
                "effective": info.get("시행일자", ""), "promulgated": info.get("발령일자", ""),
                "number": info.get("발령번호", ""), "ministry": info.get("소관부처명", ""),
                "department": info.get("담당부서기관명", ""), "current": info.get("현행여부", "") == "Y", "stale": stale,
                "articles": [flatten(line) for line in as_list(body.get("조문내용")) if flatten(line)],
                "appendix": [text for text in appendix if text], "attachments": attachments}


def checked(value: str, pattern: str, name: str) -> str:
    if not re.fullmatch(pattern, value):
        raise LawError(f"{name} 값을 확인하세요", 400)
    return value
