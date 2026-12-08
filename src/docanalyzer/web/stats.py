"""공공통계 근거표: 등록한 KOSIS 통계표의 수치를 단위·시점·최종수정일과 함께 모으고 출처 문구를 만든다."""
from urllib.parse import urlencode
import json
import re
import time

from .papers import to_csv
from .remote import DAY, RemoteCache, RemoteError, http_fetch, today_kst

KOSIS = "https://kosis.kr/openapi/Param/statisticsParameterData.do"
PERIODS = {"Y": "년", "H": "반기", "Q": "분기", "M": "월"}
COLUMNS = ("table", "classification", "item", "unit", "period", "value", "updated")
SCHEMA = """
CREATE TABLE IF NOT EXISTS stat_tables (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, org_name TEXT NOT NULL DEFAULT '', org_id TEXT NOT NULL,
    tbl_id TEXT NOT NULL, obj TEXT NOT NULL DEFAULT 'ALL', itm TEXT NOT NULL DEFAULT 'ALL', prd_se TEXT NOT NULL DEFAULT 'Y',
    periods INTEGER NOT NULL DEFAULT 5, note TEXT NOT NULL DEFAULT '', created REAL NOT NULL
);
"""


def parse_kosis(data: bytes) -> dict:
    body = json.loads(data)
    if isinstance(body, dict):  # errors come back as {"err": "...", "errMsg": "..."}
        message = str(body.get('errMsg') or body.get('err') or '알 수 없는 오류').strip()
        if "40,000" in message:
            message += " 통계표를 삭제하고 분류·항목 코드나 최근 시점 수를 줄여 다시 등록하세요"
        raise RemoteError(f"KOSIS 응답: {message}")
    return {"rows": body}


def ids_from_url(text: str) -> tuple[str, str]:
    org = re.search(r"orgId=([\w]+)", text)
    tbl = re.search(r"tblId=([\w]+)", text)
    return (org.group(1), tbl.group(1)) if org and tbl else ("", "")


class Stats:
    def __init__(self, index, key: str, fetch=http_fetch):
        self.index, self.key, self.cache = index, key, RemoteCache(index, fetch)
        with index.connection() as db:
            db.executescript(SCHEMA)
            # Additive column: how many classification levels (objL1..objL8) the table needs.
            if "levels" not in {row[1] for row in db.execute("PRAGMA table_info(stat_tables)")}:
                db.execute("ALTER TABLE stat_tables ADD COLUMN levels INTEGER NOT NULL DEFAULT 1")

    def tables(self) -> list[dict]:
        with self.index.connection() as db:
            return [dict(row) for row in db.execute("SELECT * FROM stat_tables ORDER BY name")]

    def register(self, name: str, org_name: str, org_id: str, tbl_id: str, prd_se: str = "Y", periods: int = 5,
                 obj: str = "ALL", itm: str = "ALL", note: str = "") -> dict:
        if not re.fullmatch(r"\w{1,20}", org_id) or not re.fullmatch(r"\w{1,40}", tbl_id):
            raise RemoteError("기관ID·통계표ID를 확인하세요(KOSIS 통계표 주소를 붙여 넣어도 됩니다)", 400)
        if prd_se not in PERIODS or not 1 <= periods <= 60:
            raise RemoteError("주기·시점 수를 확인하세요", 400)
        if not re.fullmatch(r"[\w+]{1,200}", obj) or not re.fullmatch(r"[\w+ ]{1,200}", itm):
            raise RemoteError("분류·항목 코드를 확인하세요", 400)
        with self.index.connection() as db:
            cursor = db.execute("""INSERT INTO stat_tables(name,org_name,org_id,tbl_id,obj,itm,prd_se,periods,note,created)
                VALUES(?,?,?,?,?,?,?,?,?,?)""", (name or tbl_id, org_name, org_id, tbl_id, obj, itm, prd_se, periods, note, time.time()))
        return self.table(cursor.lastrowid)

    def table(self, table_id: int) -> dict:
        with self.index.connection() as db:
            row = db.execute("SELECT * FROM stat_tables WHERE id=?", (table_id,)).fetchone()
        if not row:
            raise RemoteError("통계표가 없습니다", 404)
        return dict(row)

    def rows(self, table_id: int) -> dict:
        table = self.table(table_id)
        levels = table["levels"]
        while True:
            # Tables with several classifications need every objLn; the count is learned from KOSIS's error and kept.
            params = {"method": "getList", "orgId": table["org_id"], "tblId": table["tbl_id"], "objL1": table["obj"],
                      **{f"objL{n}": "ALL" for n in range(2, levels + 1)},
                      "itmId": table["itm"], "prdSe": table["prd_se"], "newEstPrdCnt": str(table["periods"]),
                      "format": "json", "jsonVD": "Y"}
            try:
                body = self.cache.get("kosis:" + urlencode(sorted(params.items())), KOSIS + "?" + urlencode({"apiKey": self.key, **params}),
                                      DAY, parse_kosis, "KOSIS에 연결하지 못했습니다. NAS 인터넷 연결과 인증키를 확인하세요")
                break
            except RemoteError as error:
                if "objL" not in str(error) or levels >= 8:
                    raise
                levels += 1
        if levels != table["levels"]:
            with self.index.connection() as db:
                db.execute("UPDATE stat_tables SET levels=? WHERE id=?", (levels, table_id))
        rows = []
        for raw in body["rows"]:
            classes = [raw.get(f"C{level}_NM", "") for level in range(1, 9)]
            rows.append({"table": raw.get("TBL_NM", table["name"]), "classification": " > ".join(c for c in classes if c),
                         "item": raw.get("ITM_NM", ""), "unit": raw.get("UNIT_NM", ""), "period": raw.get("PRD_DE", ""),
                         "period_type": raw.get("PRD_SE", table["prd_se"]), "value": raw.get("DT", ""),
                         "updated": raw.get("LST_CHN_DE", "")})
        return {"table": table, "rows": rows, "stale": body.get("_stale", False)}

    def evidence(self, table_ids: list[int]) -> dict:
        if not 1 <= len(table_ids) <= 10:
            raise RemoteError("통계표를 1~10개 선택하세요", 400)
        results = [self.rows(table_id) for table_id in table_ids]
        rows = [row for result in results for row in result["rows"]]
        today = today_kst()
        sources, checks = [], []
        for result in results:
            table, data = result["table"], result["rows"]
            name = data[0]["table"] if data else table["name"]
            updated = max((row["updated"] for row in data), default="")
            sources.append(f"자료: {table['org_name'] or '작성기관 미기재'}, 「{name}」, KOSIS"
                           f"({f'최종수정 {updated}, ' if updated else ''}검색일 {today})")
        units = {row["unit"] for row in rows if row["unit"]}
        if len(units) > 1:
            checks.append("단위가 서로 다릅니다: " + ", ".join(sorted(units)))
        kinds = {result["table"]["prd_se"] for result in results}
        if len(kinds) > 1:
            checks.append("수록 주기가 서로 다릅니다: " + ", ".join(PERIODS[k] for k in sorted(kinds)))
        latest = {result["table"]["name"]: max((row["period"] for row in result["rows"]), default="") for result in results}
        if len(set(latest.values())) > 1:
            checks.append("마지막 시점이 서로 다릅니다: " + ", ".join(f"{name} {period}" for name, period in latest.items()))
        if any(result["stale"] for result in results):
            checks.append("연결 실패로 저장된 결과를 표시했습니다. 최신 값인지 확인하세요")
        checks.append("모집단·정의·기준연도가 같은지 각 통계의 설명자료로 확인하세요")
        return {"rows": rows, "sources": sources, "checks": checks}

    def delete(self, table_id: int) -> dict:
        with self.index.connection() as db:
            if not db.execute("DELETE FROM stat_tables WHERE id=?", (table_id,)).rowcount:
                raise RemoteError("통계표가 없습니다", 404)
        return {"deleted": True}

    def csv(self, table_ids: list[int]) -> str:
        data = self.evidence(table_ids)
        # The screen's checks (connection failure, unit/period mismatch) travel with the exported rows.
        notes = data["sources"] + ["확인: " + check for check in data["checks"]]
        return to_csv(COLUMNS, data["rows"]) + "\n" + "\n".join(notes) + "\n"
