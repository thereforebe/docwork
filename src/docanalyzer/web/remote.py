"""외부 공개 API 호출과 SQLite 응답 보관(법령·논문·통계 공용).

인증키는 호출 URL에만 넣고 보관 키에는 넣지 않는다. 연결이 끊기면 보관한 응답을 `_stale`로 표시해 돌려준다.
"""
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
from urllib.request import Request, urlopen
import json
from xml.etree import ElementTree
import time

DAY = 86400
KST = timezone(timedelta(hours=9))  # the container runs in UTC; source dates are written in Korean time


def today_kst() -> str:
    return datetime.now(KST).strftime("%Y.%m.%d")


class RemoteError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


def as_list(value) -> list:
    """Public APIs return one item as an object and several as an array."""
    if value is None or value == "":
        return []
    return value if isinstance(value, list) else [value]


def http_fetch(url: str) -> bytes:
    with urlopen(Request(url, headers={"User-Agent": "docwork-web"}), timeout=15) as response:
        return response.read(20 * 1024 * 1024)


class RemoteCache:
    def __init__(self, index, fetch: Callable[[str], bytes] = http_fetch):
        self.index, self.fetch = index, fetch

    def get(self, key: str, url: str, ttl: float | None, parse: Callable[[bytes], dict] = json.loads,
            failure: str = "외부 API에 연결하지 못했습니다. NAS 인터넷 연결과 API 신청 상태를 확인하세요",
            expect: str | None = None) -> dict:
        """expect: the key whose object a real answer has. An API that answers errors with 200 and a notice is not kept
        under it: the kept answer is returned as stale, or the notice itself when there is none."""
        def answered(body) -> bool:
            return not expect or isinstance(body.get(expect), dict)
        with self.index.connection() as db:
            row = db.execute("SELECT fetched_at, body FROM law_cache WHERE key=?", (key,)).fetchone()
        cached = json.loads(row["body"]) if row else None
        if cached is not None and not answered(cached):
            cached = None  # a notice kept before expect existed: fetch again
        if cached is not None and (ttl is None or time.time() - row["fetched_at"] < ttl):
            return cached
        try:
            body = parse(self.fetch(url))
            if not isinstance(body, dict):
                raise ValueError("unexpected response")
        except (OSError, HTTPException, ValueError, ElementTree.ParseError, RemoteError) as error:
            if cached is not None:  # an offline NAS keeps showing what it has already seen
                return {**cached, "_stale": True}
            if isinstance(error, RemoteError):
                raise
            raise RemoteError(failure) from error
        if not answered(body):
            return body if cached is None else {**cached, "_stale": True}
        with self.index.connection() as db:
            db.execute("INSERT OR REPLACE INTO law_cache VALUES(?,?,?)", (key, time.time(), json.dumps(body, ensure_ascii=False)))
        return body
