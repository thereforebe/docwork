"""국가R&D 과제(NTIS)·국회 의안(열린국회정보)·세출 예산(열린재정) 조회."""
from urllib.parse import urlencode
import json
import threading
import time
import xml.etree.ElementTree as ET

from .papers import text_of
from .remote import DAY, RemoteCache, RemoteError, http_fetch, today_kst

NTIS = "https://www.ntis.go.kr/rndopen/openApi/pjtSearch/project"
ASSEMBLY = "https://open.assembly.go.kr/portal/openapi/nzmimeepazxkubdpn"
FISCAL = "https://openapi.openfiscaldata.go.kr/ExpenditureBudgetInit5"
# 총지출 = 총계 − 내부거래 − 기금 여유자금의 자산취득·예치. 2026 보건복지부 확정 137조4,949억(발표치)과 일치 확인(2026-10-11).
INTERNAL_PROGRAMS = {"회계간거래", "기금간거래", "계정간거래", "회계기금간거래"}
ASSET_PROJECTS = {"국채매입", "국채외채권매입", "주식매입", "기타유가증권매입", "국민연금기금 단기자금운용", "한국은행예치", "비통화금융기관예치"}
BILL_SCHEMA = """
CREATE TABLE IF NOT EXISTS bill_watch (
    bill_id TEXT PRIMARY KEY, bill_no TEXT NOT NULL, age TEXT NOT NULL, name TEXT NOT NULL, proposer TEXT NOT NULL DEFAULT '',
    propose_dt TEXT NOT NULL DEFAULT '', committee TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '',
    status_dt TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', checked REAL NOT NULL DEFAULT 0,
    changed INTEGER NOT NULL DEFAULT 0, added REAL NOT NULL
);
"""


def parse_open_api(service: str):
    """열린국회정보·열린재정 공통 형식: {서비스: [{head: [...]}, {row: [...]}]} 또는 {RESULT: {CODE, MESSAGE}}."""
    def parse(data: bytes) -> dict:
        body = json.loads(data)
        if isinstance(body, str):  # 열린재정 wraps the JSON document in a JSON string
            body = json.loads(body)
        if service not in body:
            result = body.get("RESULT", {})
            if result.get("CODE") == "INFO-200":  # no data
                return {"rows": [], "total": 0}
            raise RemoteError(f"응답 오류: {result.get('MESSAGE') or result.get('CODE') or '알 수 없는 응답'}")
        parts = body[service]
        head = parts[0].get("head", []) if parts else []
        total = next((item["list_total_count"] for item in head if "list_total_count" in item), 0)
        rows = parts[1].get("row", []) if len(parts) > 1 else []
        return {"rows": rows, "total": int(total)}
    return parse


def _text(node, path: str) -> str:
    return text_of(node.find(path))


def _ministry(hit) -> str:
    # Live NTIS answers carry a code next to the name inside Ministry ("교육부 P13" when all text is joined).
    node = hit.find("Ministry")
    if node is None:
        return ""
    return _text(node, "Name") or " ".join((node.text or "").split()) or _text(hit, "Ministry")


def parse_ntis(data: bytes) -> dict:
    root = ET.fromstring(data)
    error = _text(root, ".//ERRMSG") or _text(root, ".//ERROR")
    hits = root.findall(".//HIT")
    if error and not hits:
        raise RemoteError(f"NTIS 응답: {error}")
    projects = []
    for hit in hits:
        projects.append({"number": _text(hit, "ProjectNumber"),
                         "title": _text(hit, "ProjectTitle/Korean") or _text(hit, "ProjectTitle"),
                         "year": _text(hit, "ProjectYear"), "ministry": _ministry(hit),
                         "agency": _text(hit, "ResearchAgency/Name") or _text(hit, "LeadAgency") or _text(hit, "ResearchAgency"),
                         "manager": _text(hit, "Manager/Name") or _text(hit, "Manager"),
                         "funds": _text(hit, "GovernmentFunds"), "total_funds": _text(hit, "TotalFunds"),
                         "period": "~".join(filter(None, (_text(hit, "ProjectPeriod/Start"), _text(hit, "ProjectPeriod/End")))),
                         "budget_project": _text(hit, "BudgetProject/Name") or _text(hit, "BudgetProject"),
                         "summary": _text(hit, "Abstract/Teaser") or _text(hit, "Goal/Teaser")})
    return {"projects": projects, "total": int(_text(root, ".//TOTALHITS") or len(projects))}


class Public:
    def __init__(self, index, fetch=http_fetch, ntis_key: str = "", assembly_key: str = "", fiscal_key: str = ""):
        self.index, self.cache = index, RemoteCache(index, fetch)
        self.ntis_key, self.assembly_key, self.fiscal_key = ntis_key, assembly_key, fiscal_key
        self.checking = threading.Lock()  # the daily check and the user's button do not run side by side
        with index.connection() as db:
            db.executescript(BILL_SCHEMA)

    # ── 국가R&D 과제(NTIS) ─────────────────────────────────────────────
    def rnd(self, query: str, field: str = "BI", year: str = "", limit: int = 50) -> dict:
        if not self.ntis_key:
            raise RemoteError("NTIS 인증키(DOCWORK_NTIS_KEY)가 설정되지 않았습니다", 404)
        params = {"collection": "project", "SRWR": query, "searchFd": field, "displayCnt": str(limit),
                  "startPosition": "1", "searchRnkn": "DATE/DESC", **({"addQuery": f"PY={year}/SAME"} if year else {})}
        body = self.cache.get("ntis:" + urlencode(sorted(params.items())), NTIS + "?" + urlencode({"apprvKey": self.ntis_key, **params}),
                              DAY, parse_ntis, "NTIS에 연결하지 못했습니다. 인증키 승인 상태를 확인하세요")
        return {"projects": body["projects"], "total": body["total"], "stale": body.get("_stale", False)}

    # ── 국회 의안(열린국회정보 국회의원 발의법률안) ──────────────────────
    def _bills(self, params: dict, ttl) -> dict:
        common = {"Type": "json", "pIndex": "1", **params}
        prefix = "assembly:key:" if self.assembly_key else "assembly:sample:"
        return self.cache.get(prefix + urlencode(sorted(common.items())),
                              ASSEMBLY + "?" + urlencode({**({"KEY": self.assembly_key} if self.assembly_key else {}), **common}),
                              ttl, parse_open_api("nzmimeepazxkubdpn"), "열린국회정보에 연결하지 못했습니다")

    @staticmethod
    def _bill(row: dict) -> dict:
        status = row.get("PROC_RESULT") or row.get("LAW_PROC_RESULT_CD") or row.get("CMT_PROC_RESULT_CD") or "계류"
        status_dt = row.get("PROC_DT") or row.get("LAW_PROC_DT") or row.get("CMT_PROC_DT") or ""
        return {"bill_id": row.get("BILL_ID", ""), "bill_no": row.get("BILL_NO", ""), "age": row.get("AGE", ""),
                "name": row.get("BILL_NAME", ""), "proposer": row.get("PROPOSER", ""), "propose_dt": row.get("PROPOSE_DT", ""),
                "committee": row.get("COMMITTEE") or "", "status": status, "status_dt": status_dt,
                "link": row.get("DETAIL_LINK", "")}

    def bills(self, name: str, age: str = "22", limit: int = 100) -> dict:
        body = self._bills({"pSize": str(limit), "AGE": age, "BILL_NAME": name}, DAY / 4)
        bills = [self._bill(row) for row in body["rows"]]
        with self.index.connection() as db:
            watched = {row[0] for row in db.execute("SELECT bill_id FROM bill_watch")}
        for bill in bills:
            bill["watched"] = bill["bill_id"] in watched
        return {"bills": bills, "total": body["total"], "limited": not self.assembly_key and body["total"] > len(bills),
                "stale": body.get("_stale", False)}

    def watch(self, bill: dict) -> dict:
        if not bill.get("bill_id") or not bill.get("bill_no") or not bill.get("name"):
            raise RemoteError("의안 정보가 부족합니다", 400)
        values = {key: str(bill.get(key, ""))[:500] for key in
                  ("bill_id", "bill_no", "age", "name", "proposer", "propose_dt", "committee", "status", "status_dt", "link")}
        if not values["link"].startswith(("http://likms.assembly.go.kr/", "https://likms.assembly.go.kr/")):
            values["link"] = ""
        with self.index.connection() as db:
            db.execute(f"""INSERT OR IGNORE INTO bill_watch({', '.join(values)}, checked, added)
                VALUES({','.join('?' * len(values))}, ?, ?)""", (*values.values(), time.time(), time.time()))
        return {"watched": True}

    def unwatch(self, bill_id: str) -> dict:
        with self.index.connection() as db:
            if not db.execute("DELETE FROM bill_watch WHERE bill_id=?", (bill_id,)).rowcount:
                raise RemoteError("관심 의안이 없습니다", 404)
        return {"deleted": True}

    def watched(self) -> list[dict]:
        with self.index.connection() as db:
            return [dict(row) for row in db.execute("SELECT * FROM bill_watch ORDER BY changed DESC, propose_dt DESC")]

    def refresh(self, trigger: str = "manual") -> dict:
        if not self.checking.acquire(blocking=False):
            raise RemoteError("관심 의안을 확인하는 중입니다. 잠시 뒤에 다시 보세요", 409)
        # An answer that breaks off or changes shape is a failed check too: unrecorded, the daily tick calls again every minute.
        result = {"checked": 0, "changed": 0, "failed": 1}
        try:
            result = self._refresh()
        finally:
            self.checking.release()
            self.index.set_state("bills.check", {"at": time.time(), "trigger": trigger, **result})
        return result

    def _refresh(self) -> dict:
        checked = changed = failed = 0
        for bill in self.watched():
            # Status checks always go to the API; a cached answer would hide the change being tracked.
            try:
                body = self._bills({"pSize": "5", "AGE": bill["age"], "BILL_NO": bill["bill_no"]}, 0)
            except RemoteError:  # one bill the Assembly could not answer does not stop the others
                failed += 1
                continue
            if body.get("_stale"):  # offline: the cached answer is not a check, keep the last success time
                failed += 1
                continue
            row = next((self._bill(r) for r in body["rows"] if r.get("BILL_ID") == bill["bill_id"]), None)
            checked += 1
            if not row:
                continue
            moved = (row["status"], row["status_dt"], row["committee"]) != (bill["status"], bill["status_dt"], bill["committee"])
            changed += moved
            with self.index.connection() as db:
                db.execute("""UPDATE bill_watch SET status=?, status_dt=?, committee=?, checked=?, changed=changed OR ?
                    WHERE bill_id=?""", (row["status"], row["status_dt"], row["committee"], time.time(), int(moved), bill["bill_id"]))
        return {"checked": checked, "changed": changed, "failed": failed}

    def seen(self, bill_id: str) -> dict:
        with self.index.connection() as db:
            db.execute("UPDATE bill_watch SET changed=0 WHERE bill_id=?", (bill_id,))
        return {"ok": True}

    # ── 세출 예산(열린재정 세부사업 예산 편성현황) ────────────────────────
    def budget(self, year: str, office: str, keyword: str = "") -> dict:
        rows, page, available, stale = [], 1, 0, False
        while True:
            params = {"Type": "json", "pIndex": str(page), "pSize": "1000", "FSCL_YY": year, "OFFC_NM": office}
            prefix = "fiscal:key:" if self.fiscal_key else "fiscal:sample:"
            body = self.cache.get(prefix + urlencode(sorted(params.items())),
                                  FISCAL + "?" + urlencode({**({"Key": self.fiscal_key} if self.fiscal_key else {}), **params}),
                                  DAY, parse_open_api("ExpenditureBudgetInit5"), "열린재정에 연결하지 못했습니다")
            rows += body["rows"]
            available = body["total"]
            stale = stale or body.get("_stale", False)
            # Without a key the service returns a 5-row sample per page, so one page is enough to show that.
            if not self.fiscal_key or not body["rows"] or len(rows) >= available or page >= 20:
                break
            page += 1
        needle = keyword.strip()
        picked = []
        for row in rows:
            names = " ".join(str(row.get(key) or "") for key in ("SACTV_NM", "ACTV_NM", "PGM_NM", "SECT_NM", "FLD_NM"))
            if needle and needle not in names:
                continue
            picked.append({"field": row.get("FLD_NM") or "", "sector": row.get("SECT_NM") or "", "program": row.get("PGM_NM") or "",
                           "unit": row.get("ACTV_NM") or "", "project": row.get("SACTV_NM") or "", "account": row.get("FSCL_NM") or "",
                           "kind": row.get("BZ_CLS_NM") or "", "proposed": row.get("Y_YY_MEDI_KCUR_AMT") or 0,
                           "final": row.get("Y_YY_DFN_MEDI_KCUR_AMT") or 0})
            program, project = picked[-1]["program"], picked[-1]["project"]
            picked[-1]["basis"] = "내부거래" if program in INTERNAL_PROGRAMS else "자산취득·예치" if project in ASSET_PROJECTS else "총지출"
        return {"rows": picked, "total": len(rows), "available": available, "limited": len(rows) < available,
                "sum_proposed": sum(int(r["proposed"]) for r in picked), "sum_final": sum(int(r["final"]) for r in picked),
                "spend_proposed": sum(int(r["proposed"]) for r in picked if r["basis"] == "총지출"),
                "spend_final": sum(int(r["final"]) for r in picked if r["basis"] == "총지출"),
                "unit": "천원", "stale": stale,
                "source": f"자료: 기획재정부, 열린재정 세출 예산 편성현황(세부사업, {year}회계연도, {office}), 검색일 {today_kst()}"}
