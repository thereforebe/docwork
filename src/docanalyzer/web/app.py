from collections import defaultdict, deque
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from hashlib import sha256
from ipaddress import ip_address, ip_network
from pathlib import Path
from uuid import uuid4
from urllib.parse import quote, urlsplit
import hmac
import json
import logging
import multiprocessing
import os
import re
import time
import threading

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .auth import Sessions, check_password
from ..parsers.registry import supported_extensions
from .index import DEFERRED_TIMEOUT, MAX_BYTES, MAX_RESULTS, PARSE_TIMEOUT, refresh
from .law import LawClient, LawError, checked, http_fetch
from .papers import Papers, to_csv
from .public import Public
from .remote import KST, RemoteError
from .stats import Stats, ids_from_url
from .storage import Storage, StorageError

IDLE_SECONDS = 300
# The only paths a read token opens (GET): the MCP server searches and reads extracted text.
READ_PATHS = re.compile(r"/api/search|/api/documents/[0-9a-f]{64}/text")


@dataclass
class Settings:
    documents: Path
    data: Path
    password_hash: str
    static: Path | None = None
    secure_cookie: bool = False
    law_oc: str = ""
    kosis_key: str = ""
    ntis_key: str = ""
    assembly_key: str = ""
    fiscal_key: str = ""
    openalex_mailto: str = ""
    kci_key: str = ""
    ncbi_email: str = ""
    ncbi_key: str = ""
    auto_index_window: str = "off"  # "HH-HH" in Korean time; environment() turns the nightly pass on by default
    auto_watch: bool = False  # daily check of watched bills and laws; on in environment()
    read_token_hash: str = ""  # SHA-256 hex of the read token; set together with read_token_allow
    read_token_allow: str = ""  # the one network (CIDR) a read token may come from

    @classmethod
    def environment(cls):
        return cls(Path(os.environ["DOCWORK_DOCUMENTS_DIR"]), Path(os.environ["DOCWORK_DATA_DIR"]),
                   os.environ["DOCWORK_PASSWORD_HASH"], Path(os.environ.get("DOCWORK_STATIC_DIR", "/app/static")),
                   os.environ.get("DOCWORK_SECURE_COOKIE", "0") == "1",
                   *(os.environ.get(f"DOCWORK_{name}", "").strip() for name in ("LAW_OC", "KOSIS_KEY", "NTIS_KEY", "ASSEMBLY_KEY", "FISCAL_KEY",
                                                                      "OPENALEX_MAILTO", "KCI_KEY", "NCBI_EMAIL", "NCBI_KEY")),
                   auto_index_window=os.environ.get("DOCWORK_AUTO_INDEX_WINDOW", "").strip() or "02-06", auto_watch=True,
                   read_token_hash=os.environ.get("DOCWORK_READ_TOKEN_HASH", "").strip(),
                   read_token_allow=os.environ.get("DOCWORK_READ_TOKEN_ALLOW", "").strip())


def auto_index_window(value: str) -> tuple[int, int] | None:
    """'HH-HH' in Korean time, past midnight too (22-04). 'off' turns the nightly pass off, and so does a wrong value."""
    match = re.fullmatch(r"(\d{1,2})-(\d{1,2})", value)
    if match and int(match[1]) < 24 and int(match[2]) < 24 and int(match[1]) != int(match[2]):
        return int(match[1]), int(match[2])
    if value != "off":
        logging.getLogger(__name__).error("DOCWORK_AUTO_INDEX_WINDOW=%r is not HH-HH; the nightly index refresh is off", value)
    return None


def window_start(window: tuple[int, int], now: datetime) -> datetime | None:
    """Start of the window that now falls in, or None outside it."""
    start, end = window
    if not (start <= now.hour < end if start < end else now.hour >= start or now.hour < end):
        return None
    begin = now.replace(hour=start, minute=0, second=0, microsecond=0)
    return begin if begin <= now else begin - timedelta(days=1)


def create_app(settings: Settings | None = None, remote_fetch=http_fetch) -> FastAPI:
    settings = settings or Settings.environment()
    os.umask(0o077)
    if not settings.password_hash.startswith("scrypt$"):
        raise ValueError("scrypt 비밀번호 해시를 설정하세요")
    read_network = None
    if settings.read_token_hash or settings.read_token_allow:
        if not (settings.read_token_hash and settings.read_token_allow):
            raise ValueError("읽기 토큰 해시와 허용 주소를 함께 설정하세요")
        if not re.fullmatch(r"[0-9a-f]{64}", settings.read_token_hash):
            raise ValueError("읽기 토큰 해시는 SHA-256 16진수 64자로 설정하세요")
        read_network = ip_network(settings.read_token_allow)  # ValueError for a bad CIDR or host bits set
    storage = Storage(settings.documents, settings.data)
    sessions = Sessions(storage.index)
    law = LawClient(settings.law_oc, storage.index, remote_fetch) if settings.law_oc else None
    papers = Papers(storage.index, remote_fetch, settings.kci_key, settings.ncbi_email, settings.ncbi_key, settings.openalex_mailto)
    public = Public(storage.index, remote_fetch, settings.ntis_key, settings.assembly_key, settings.fiscal_key)
    stats = Stats(storage.index, settings.kosis_key, remote_fetch) if settings.kosis_key else None
    process, cancel = None, None
    current_job = ""
    job_lock = threading.Lock()
    failures = defaultdict(deque)
    # The idle queue (the nightly full pass, then queued large files) runs only after IDLE_SECONDS without user requests
    # and yields to the next one.
    idle = {"last": time.time(), "background": False, "stop": threading.Event()}

    def user_active():
        idle["last"] = time.time()
        if idle["background"]:
            cancel.set()
    window = auto_index_window(settings.auto_index_window)

    @asynccontextmanager
    async def lifespan(app):
        with storage.index.connection() as db:
            # Nothing reads a finished job after a restart, and a law search older than 30 days is fetched again anyway
            # (its cache lasts a day). Law texts and the other sources stay: they are the offline copy.
            db.execute("DELETE FROM jobs WHERE state!='running'")
            db.execute("UPDATE jobs SET state='interrupted' WHERE state='running'")
            db.execute("DELETE FROM law_cache WHERE key LIKE 'lawSearch.do?%' AND fetched_at<?", (time.time() - 30 * 86400,))
        last = storage.index.get_state("index.full")
        if last and last["state"] == "running":
            storage.index.set_state("index.full", {**last, "state": "interrupted"})
        watcher = threading.Thread(target=idle_loop, daemon=True)
        watcher.start()
        yield
        idle["stop"].set()
        if process is not None and process.is_alive():
            cancel.set()
            await run_in_threadpool(process.join, 4)
            if process.is_alive():
                process.terminate()
                await run_in_threadpool(process.join, 2)

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(StorageError)
    @app.exception_handler(LawError)
    async def status_error(request, error):
        return JSONResponse({"detail": str(error)}, status_code=error.status)

    def law_client() -> LawClient:
        if law is None:
            raise LawError("법령 API 인증 ID(DOCWORK_LAW_OC)가 설정되지 않았습니다", 404)
        return law

    @app.get("/api/law/search")
    def law_search(q: str):
        return law_client().search(checked(q.strip(), r".{1,100}", "법령명"))

    @app.get("/api/law/text")
    def law_text(mst: str, efYd: str):
        return law_client().text(checked(mst, r"\d{1,12}", "법령일련번호"), checked(efYd, r"\d{8}", "시행일자"))

    @app.get("/api/law/delegated")
    def law_delegated(id: str):
        return law_client().delegated(checked(id, r"\d{1,12}", "법령ID"))

    @app.get("/api/law/admrul/search")
    def admrul_search(q: str):
        return law_client().admrul_search(checked(q.strip(), r".{1,100}", "행정규칙명"))

    @app.get("/api/law/admrul/text")
    def admrul_text(id: str):
        return law_client().admrul_text(checked(id, r"\d{1,20}", "행정규칙일련번호"))

    @app.get("/api/law/compare")
    def law_compare(mst: str):
        return law_client().compare(checked(mst, r"\d{1,12}", "법령일련번호"))

    @app.get("/api/law/watch")
    def law_watched():
        return law_client().watched()

    @app.post("/api/law/watch")
    async def law_watch(request: Request):
        return await run_in_threadpool(law_client().watch, await small_json(request))  # its first check waits on the API

    @app.post("/api/law/watch/refresh")
    def law_refresh():
        return law_client().refresh()

    @app.get("/api/law/watch/status")
    def law_check_status():
        law_client()
        return storage.index.get_state("laws.check") or {}

    @app.post("/api/law/watch/{law_id}/seen")
    def law_seen(law_id: str):
        return law_client().seen(checked(law_id, r"\d{1,12}", "법령ID"))

    @app.delete("/api/law/watch/{law_id}")
    def law_unwatch(law_id: str):
        return law_client().unwatch(checked(law_id, r"\d{1,12}", "법령ID"))

    def csv_response(text: str, name: str) -> Response:
        return Response(text.encode("utf-8"), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": "attachment; filename*=UTF-8''" + quote(name)})

    @app.get("/api/papers/projects")
    def paper_projects():
        return papers.projects()

    @app.post("/api/papers/projects")
    async def paper_create(request: Request):
        body = await small_json(request)
        name = str(body.get("name", "")).strip()
        if not 1 <= len(name) <= 100:
            raise LawError("프로젝트 이름은 1~100자로 입력하세요", 400)
        return papers.create(name, str(body.get("query", ""))[:300], str(body.get("note", ""))[:1000])

    @app.get("/api/papers/projects/{project}")
    def paper_rows(project: int, decision: str | None = None, stage: str | None = None):
        return papers.rows(project, decision, stage)

    @app.post("/api/papers/projects/{project}/import")
    async def paper_import(project: int, request: Request):
        body = await small_json(request)
        source, field = body.get("source"), body.get("field", "title")
        query = str(body.get("query", "")).strip()
        limit = body.get("max", 100)
        if source not in ("pubmed", "kci") or field not in ("title", "keyword", "abstract") \
                or not 1 <= len(query) <= 300 or type(limit) is not int or not 1 <= limit <= (200 if source == "pubmed" else 100):
            raise LawError("출처·검색식·건수를 확인하세요(PubMed 200건, KCI 100건까지)", 400)
        return await run_in_threadpool(papers.import_, project, source, query, field, limit)

    @app.delete("/api/papers/projects/{project}")
    def paper_project_delete(project: int):
        return papers.delete_project(project)

    @app.delete("/api/papers/{paper}")
    def paper_delete(paper: int):
        return papers.delete_paper(paper)

    @app.delete("/api/stats/tables/{table}")
    def stat_delete(table: int):
        return stats_client().delete(table)

    @app.patch("/api/papers/{paper}")
    async def paper_update(paper: int, request: Request):
        return papers.update(paper, await small_json(request))

    @app.get("/api/papers/projects/{project}/export.csv")
    def paper_csv(project: int):
        return csv_response(papers.csv(project), f"선별표-{project}.csv")

    @app.post("/api/papers/projects/{project}/enrich")
    def paper_enrich(project: int):
        return papers.enrich(project)

    @app.get("/api/rnd/search")
    def rnd_search(q: str, field: str = "BI", year: str = "", limit: int = 50):
        if field not in ("BI", "TI", "KW", "OA", "RN") or not re.fullmatch(r"(\d{4})?", year) or not 1 <= limit <= 100:
            raise LawError("검색 필드·연도·건수를 확인하세요", 400)
        return public.rnd(checked(q.strip(), r".{1,100}", "검색어"), field, year, limit)

    @app.get("/api/rnd/search.csv")
    def rnd_csv(q: str, field: str = "BI", year: str = "", limit: int = 50):
        data = rnd_search(q, field, year, limit)
        return csv_response(to_csv(("number", "title", "year", "ministry", "agency", "manager", "funds", "total_funds",
                                    "period", "budget_project", "summary"), data["projects"]), "국가RnD과제.csv")

    @app.get("/api/bills/search")
    def bill_search(q: str, age: str = "22", limit: int = 100):
        if not re.fullmatch(r"\d{2}", age) or not 1 <= limit <= 1000:
            raise LawError("대수·건수를 확인하세요", 400)
        return public.bills(checked(q.strip(), r".{1,100}", "법률안명"), age, limit)

    @app.get("/api/bills/watch")
    def bill_watched():
        return public.watched()

    @app.post("/api/bills/watch")
    async def bill_watch(request: Request):
        return public.watch(await small_json(request))

    @app.post("/api/bills/watch/refresh")
    def bill_refresh():
        return public.refresh()

    @app.get("/api/bills/watch/status")
    def bill_check_status():
        return storage.index.get_state("bills.check") or {}

    @app.post("/api/bills/watch/{bill_id}/seen")
    def bill_seen(bill_id: str):
        return public.seen(bill_id)

    @app.delete("/api/bills/watch/{bill_id}")
    def bill_unwatch(bill_id: str):
        return public.unwatch(bill_id)

    def budget_args(year: str, office: str, q: str):
        if not re.fullmatch(r"\d{4}", year) or not 1 <= len(office.strip()) <= 50 or len(q) > 100:
            raise LawError("연도·소관·검색어를 확인하세요", 400)
        return year, office.strip(), q

    @app.get("/api/budget")
    def budget(year: str, office: str = "보건복지부", q: str = ""):
        return public.budget(*budget_args(year, office, q))

    @app.get("/api/budget.csv")
    def budget_csv(year: str, office: str = "보건복지부", q: str = ""):
        data = public.budget(*budget_args(year, office, q))
        # 파일만 받아도 출처·단위·일부 조회·이전 저장 결과 여부를 알 수 있게 끝에 한 칸짜리 행으로 덧붙인다.
        notes = [data["source"], f"금액 단위: {data['unit']}"]
        if data["limited"]:
            notes.append(f"주의: 전체 {data['available']}건 중 {data['total']}건만 조회한 일부 결과입니다")
        if data["stale"]:
            notes.append("주의: 열린재정 연결 실패로 이전에 저장한 결과입니다")
        return csv_response(to_csv(("field", "sector", "program", "unit", "project", "account", "kind", "basis", "proposed", "final"),
                                   data["rows"], notes), f"세출예산-{year}.csv")

    def stats_client() -> Stats:
        if stats is None:
            raise LawError("KOSIS 인증키(DOCWORK_KOSIS_KEY)가 설정되지 않았습니다", 404)
        return stats

    @app.get("/api/stats/tables")
    def stat_tables():
        return stats_client().tables()

    @app.post("/api/stats/tables")
    async def stat_register(request: Request):
        body = await small_json(request)
        org_id, tbl_id = ids_from_url(str(body.get("url", "")))
        periods = body.get("periods", 5)
        return stats_client().register(str(body.get("name", "")).strip()[:100], str(body.get("org_name", "")).strip()[:100],
                                       org_id or str(body.get("org_id", "")).strip(), tbl_id or str(body.get("tbl_id", "")).strip(),
                                       str(body.get("prd_se", "Y")), periods if type(periods) is int else 0,
                                       str(body.get("obj", "ALL")).strip() or "ALL", str(body.get("itm", "ALL")).strip() or "ALL",
                                       str(body.get("note", ""))[:1000])

    @app.get("/api/stats/tables/{table}/rows")
    def stat_rows(table: int):
        return stats_client().rows(table)

    def table_ids(ids: str) -> list[int]:
        if not re.fullmatch(r"\d{1,9}(,\d{1,9}){0,9}", ids):
            raise LawError("통계표를 1~10개 선택하세요", 400)
        return [int(i) for i in ids.split(",")]

    @app.get("/api/stats/evidence")
    def stat_evidence(ids: str):
        return stats_client().evidence(table_ids(ids))

    @app.get("/api/stats/evidence.csv")
    def stat_csv(ids: str):
        return csv_response(stats_client().csv(table_ids(ids)), "근거표.csv")

    @app.exception_handler(OSError)
    async def filesystem_error(request, error):
        print(f"filesystem error on {request.method} {request.url.path}: {error!r}", flush=True)  # cause for the container log
        return JSONResponse({"detail": "파일 처리 실패: 저장 공간·폴더 권한을 확인하세요"}, status_code=503)

    def read_allowed(request: Request, path: str, authorization: str) -> bool:
        if read_network is None or request.method != "GET" or not READ_PATHS.fullmatch(path):
            return False
        try:  # uvicorn runs with --no-proxy-headers: client.host is the peer that connected
            if request.client is None or ip_address(request.client.host) not in read_network:
                return False
        except ValueError:
            return False
        scheme, _, token = authorization.partition(" ")
        return scheme == "Bearer" and bool(token) and hmac.compare_digest(
            sha256(token.encode()).hexdigest(), settings.read_token_hash)

    @app.middleware("http")
    async def boundary(request: Request, call_next):
        path = request.url.path
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origin = request.headers.get("origin")
            if origin and urlsplit(origin).netloc != request.headers.get("host"):
                return JSONResponse({"detail": "다른 출처의 요청은 허용하지 않습니다"}, status_code=403)
        if path.startswith(("/api/", "/rhwp/", "/hancom-fonts/")):
            authorization = request.headers.get("authorization")
            if read_network is not None and authorization is not None:
                # A token request never falls through to the cookie session: every failure ends here.
                if not read_allowed(request, path, authorization):
                    return JSONResponse({"detail": "읽기 토큰을 확인하세요"}, status_code=401,
                                        headers={"WWW-Authenticate": "Bearer"})
            elif path != "/api/login":
                csrf = await run_in_threadpool(sessions.get, request.cookies.get("docwork_session", ""))
                if not csrf:
                    return JSONResponse({"detail": "로그인이 필요합니다"}, status_code=401)
                request.state.csrf = csrf
                if request.method not in {"GET", "HEAD", "OPTIONS"} and not hmac.compare_digest(
                        request.headers.get("x-csrf-token", ""), csrf):
                    return JSONResponse({"detail": "CSRF 검사에 실패했습니다"}, status_code=403)
            # Requests that passed the checks above pause the idle queue, except progress polling (not user work)
            # and the login, which counts only once the password is right.
            if path != "/api/login" and not (request.method == "GET" and path.startswith("/api/index/")):
                user_active()
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; font-src 'self' blob:; connect-src 'self'; "
            "frame-src 'self' blob:; frame-ancestors 'self'; worker-src 'self' blob:; object-src 'self' blob:")
        if path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif "/assets/" not in path:
            # Pages and unhashed files are revalidated (ETag, 304) so a deployment shows at once; Vite's
            # content-hashed bundles under assets/ keep the browser's default caching.
            response.headers["Cache-Control"] = "no-cache"
        return response

    @app.get("/health")
    def health():
        with storage.index.connection() as db:
            db.execute("SELECT 1")
        # The commit the image was built from (Docker build argument DOCWORK_REVISION); empty when the build did not say.
        return {"status": "ok", "revision": os.environ.get("DOCWORK_REVISION", "")}

    @app.post("/api/login")
    async def login(request: Request):
        key = request.client.host if request.client else "local"
        queue = failures[key]
        while queue and queue[0] < time.time() - 60:
            queue.popleft()
        if len(queue) >= 10:
            raise StorageError("로그인 시도가 많습니다. 1분 후 다시 시도하세요", 429)
        # Counted before the slow check so concurrent guesses cannot all pass the limit above.
        queue.append(time.time())
        body = await small_json(request)
        password = body.get("password")
        if not isinstance(password, str) or not await run_in_threadpool(check_password, password, settings.password_hash):
            raise StorageError("비밀번호가 올바르지 않습니다", 401)
        queue.clear()
        user_active()
        token, csrf = await run_in_threadpool(sessions.create)
        response = JSONResponse({"csrf": csrf})
        response.set_cookie("docwork_session", token, max_age=86400, httponly=True,
                            secure=settings.secure_cookie, samesite="strict")
        return response

    @app.get("/api/session")
    def session(request: Request):
        # A reloaded page resumes progress display and cancel for the running refresh.
        running = process is not None and process.is_alive()
        return {"csrf": request.state.csrf, "job": current_job if running else "", "law": law is not None,
                "kci": bool(settings.kci_key), "stats": stats is not None, "ntis": bool(settings.ntis_key),
                "assembly_key": bool(settings.assembly_key), "fiscal_key": bool(settings.fiscal_key),
                "auto_index": "{}-{}".format(*window) if window else ""}

    @app.post("/api/logout")
    def logout(request: Request):
        sessions.remove(request.cookies.get("docwork_session", ""))
        response = JSONResponse({"logged_out": True})
        response.delete_cookie("docwork_session")
        return response

    @app.get("/api/folders")
    def folders(path: str = ".", sort: str = "name", desc: bool = False):
        return storage.folder(path, sort, desc)

    @app.post("/api/folders")
    def make_folder(path: str, name: str):
        return storage.make_folder(path, name)

    @app.get("/api/search")
    def search(q: str, folder: str = ".", regex: bool = False, word: bool = False, case: bool = False,
               path: bool = False, sort: str = "name", desc: bool = False, content: bool = False, offset: int = 0,
               limit: int = MAX_RESULTS, ext: str = "", modified_from: str = "", modified_to: str = ""):
        if len(q) > 1000:
            raise StorageError("검색어는 1000자까지 지원합니다")
        exts = tuple(dict.fromkeys(filter(None, ext.split(","))))
        if not set(exts) <= {ext[1:] for ext in supported_extensions()} or not 0 <= offset <= 100_000 \
                or not 1 <= limit <= MAX_RESULTS:
            raise StorageError("검색 형식·위치·개수를 확인하세요")
        try:  # dates are Korean days: modified_to includes its whole day
            start = datetime.strptime(modified_from, "%Y-%m-%d").replace(tzinfo=KST).timestamp() if modified_from else None
            end = (datetime.strptime(modified_to, "%Y-%m-%d").replace(tzinfo=KST) + timedelta(days=1)).timestamp() \
                if modified_to else None
        except ValueError as error:
            raise StorageError("수정일은 YYYY-MM-DD로 입력하세요") from error
        if start is not None and end is not None and start >= end:
            raise StorageError("수정일 범위를 확인하세요")
        directory = storage.resolve(folder, directory=True).relative_to(storage.root).as_posix()
        try:
            # File names by default; document text only when asked (it is the slow part on a large library).
            return storage.index.search(q, directory, regex=regex, word=word, case=case, path=path, sort=sort,
                                        desc=desc, content=content, exts=exts, mtime_from=start, mtime_to=end,
                                        offset=offset, limit=limit)
        except ValueError as error:
            raise StorageError(str(error)) from error
        except TimeoutError as error:
            raise StorageError(str(error), 408) from error

    def start_job(kind: str = "full") -> str:
        """kind: "full" (the user's), or the idle queue's "scheduled" full pass and "deferred" large files."""
        nonlocal process, cancel, current_job
        background, deferred = kind != "full", kind == "deferred"
        with job_lock:
            if process is not None and process.is_alive():
                if background:
                    return ""
                # A finished or yielding idle job may still be shutting down its parse worker.
                if idle["background"] or (storage.index.job(current_job) or {}).get("state") != "running":
                    process.join(10)
                if process.is_alive():
                    raise StorageError("색인 갱신이 이미 실행 중입니다", 409)
            job = uuid4().hex
            context = multiprocessing.get_context("spawn")
            cancel = context.Event()
            storage.index.set_job(job, "running", {"processed": 0, "updated": 0, "skipped": 0, "errors": 0, "deferred": 0,
                                                   "kind": "deferred" if deferred else "full"})
            timeout = DEFERRED_TIMEOUT if deferred else PARSE_TIMEOUT
            # Not daemonic: it owns the parse worker.
            process = context.Process(target=refresh, args=(str(storage.root), str(storage.data_dir), job, cancel, timeout),
                                      kwargs={"deferred": deferred, "trigger": "scheduled" if kind == "scheduled" else "manual"})
            process.start()
            current_job, idle["background"] = job, background
            return job

    def scheduled_due() -> bool:
        """Inside the window, once per night: not after a full refresh completed since the window opened, and not within
        an hour of the last start, so a pass the user's requests cancelled or that failed is tried again later."""
        now = datetime.now(KST)
        begin = window and window_start(window, now)
        if not begin:
            return False
        completed = (storage.index.get_state("index.completed") or {}).get("finished_at", 0)
        started = (storage.index.get_state("index.full") or {}).get("started_at", 0)
        return completed < begin.timestamp() and started < now.timestamp() - 3600

    def idle_tick() -> str:
        if time.time() - idle["last"] < IDLE_SECONDS:
            return ""
        if scheduled_due():
            return start_job("scheduled")
        with storage.index.connection() as db:
            # 'pending': a file a folder listing found since the last pass (copied in over SMB), searchable in minutes.
            if not db.execute("SELECT 1 FROM documents WHERE status IN ('deferred','pending') LIMIT 1").fetchone():
                return ""
        return start_job("deferred")

    def watch_tick(key: str, watcher) -> dict | None:
        """Watched bills or laws once a day, or an hour after a check that could not reach the API for some of them."""
        if not settings.auto_watch or watcher is None:
            return None
        last = storage.index.get_state(key) or {}
        if time.time() - last.get("at", 0) < (3600 if last.get("failed") else 86400) or not watcher.watched():
            return None
        try:
            return watcher.refresh("auto")
        except RemoteError as error:
            if error.status != 409:  # 409: the user's own check is running and records its time
                raise
            return None

    def bills_tick() -> dict | None:
        return watch_tick("bills.check", public)

    def laws_tick() -> dict | None:
        return watch_tick("laws.check", law)

    def listing_tick():
        storage.index.fill_listing(idle["stop"])

    def idle_loop():
        # shortcut: a queue that keeps failing retries every minute while idle; add backoff if the log below repeats.
        while not idle["stop"].wait(60):
            for tick in (listing_tick, idle_tick, bills_tick, laws_tick):
                try:
                    tick()
                except Exception:
                    logging.getLogger(__name__).exception("idle queue tick failed")

    app.state.idle, app.state.idle_tick, app.state.bills_tick, app.state.laws_tick = idle, idle_tick, bills_tick, laws_tick

    @app.post("/api/index")
    def start_index():
        return {"id": start_job()}

    # Registered before /api/index/{job}, which would take "summary" for a job id.
    @app.get("/api/index/summary")
    def index_summary():
        return storage.index.summary()

    @app.get("/api/index/problems")
    def index_problems():
        return storage.index.problems()

    @app.get("/api/index/duplicates")
    def index_duplicates():
        return storage.index.duplicates()

    @app.get("/api/index/{job}")
    def index_status(job: str):
        record = storage.index.job(job)
        if not record:
            raise StorageError("작업을 찾을 수 없습니다", 404)
        if record["state"] == "running" and process is not None and not process.is_alive():
            record["state"] = "interrupted"
        return record

    @app.post("/api/index/{job}/cancel")
    def cancel_index(job: str):
        if storage.index.job(job) is None:
            raise StorageError("작업을 찾을 수 없습니다", 404)
        if job == current_job:
            cancel.set()
        return {"requested": True}

    def content_response(data, name, digest, inline=False):
        return Response(data, media_type="application/pdf" if name.lower().endswith(".pdf") else "application/octet-stream",
                        headers={"ETag": '"' + digest + '"', "Content-Disposition":
                                 ("inline" if inline else "attachment") + "; filename*=UTF-8''" + quote(name)})

    @app.get("/api/documents/{id}/content")
    def read(id: str, request: Request):
        path, record = storage.path_for_id(id)
        data, digest = storage.read_path(record["path"])
        if request.headers.get("if-none-match") == '"' + digest + '"':
            return Response(status_code=304, headers={"ETag": '"' + digest + '"'})
        return content_response(data, path.name, digest, inline=True)

    @app.get("/api/documents/{id}/text")
    def text(id: str, offset: int = 0, limit: int = 20_000):
        if not re.fullmatch(r"[0-9a-f]{64}", id) or not 0 <= offset <= 100_000_000 or not 1 <= limit <= 20_000:
            raise StorageError("위치·길이를 확인하세요")
        record = storage.index.text_slice(id, offset, limit)
        if not record:
            raise StorageError("문서를 찾을 수 없습니다", 404)
        if not storage.resolve(record["path"]).is_file():
            raise StorageError("원본 파일이 없습니다. 색인을 새로고침하세요", 404)
        text = record["text"] if record["status"] == "ready" else ""
        end = offset + len(text)
        return {"id": id, **{key: record[key] for key in ("path", "name", "status", "error", "mtime", "indexed_at")},
                "total_chars": record["total"], "offset": offset, "text": text,
                "next_offset": end if text and end < record["total"] else None}

    @app.post("/api/documents")
    async def create(request: Request, path: str):
        data = await bounded_body(request)
        return await run_in_threadpool(storage.save, path, data, report=export_report(request))

    @app.post("/api/uploads")
    async def upload(request: Request, path: str):
        data = await bounded_body(request)
        return await run_in_threadpool(storage.save, path, data, upload=True)

    @app.put("/api/documents/{id}/content")
    async def save(id: str, request: Request):
        _, record = await run_in_threadpool(storage.path_for_id, id)
        expected = expected_hash(request)
        report = export_report(request)
        data = await bounded_body(request)
        return await run_in_threadpool(storage.save, record["path"], data, expected, report)

    @app.delete("/api/documents/{id}")
    def delete(id: str, request: Request):
        return storage.delete(id, expected_hash(request))

    @app.get("/api/deleted-documents")
    def deleted():
        return storage.deleted()

    @app.get("/api/documents/{id}/versions")
    def versions(id: str):
        return storage.versions(id)

    @app.get("/api/documents/{id}/versions/{version}/content")
    def version_content(id: str, version: str):
        data, record = storage.version(id, version)
        return content_response(data, Path(record["path"]).name, record["hash"])

    @app.post("/api/documents/{id}/versions/{version}/restore")
    def restore(id: str, version: str, request: Request):
        # A deleted document has no current hash: If-None-Match: * restores it only where no file exists (409 otherwise).
        expected = None if request.headers.get("if-none-match") == "*" else expected_hash(request)
        data, record = storage.version(id, version)
        return storage.save(record["path"], data, expected, restoring=True)

    # 개인 글꼴은 이미지·Git 밖의 기존 데이터 마운트에 둔다.
    fonts = settings.data / "hancom-fonts"
    if fonts.is_dir():
        app.mount("/hancom-fonts", StaticFiles(directory=fonts), name="personal-fonts")

    if settings.static and settings.static.is_dir():
        app.mount("/rhwp", StaticFiles(directory=settings.static / "rhwp", html=True), name="rhwp")
        app.mount("/assets", StaticFiles(directory=settings.static / "assets"), name="assets")

        @app.get("/")
        def home():
            return FileResponse(settings.static / "index.html")
    return app


async def bounded_body(request: Request, limit=MAX_BYTES) -> bytes:
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > limit:
            raise StorageError("요청 크기가 허용 한도를 초과합니다", 413)
        data.extend(chunk)
    return bytes(data)


async def small_json(request: Request) -> dict:
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        raise StorageError("JSON 요청이 필요합니다", 415)
    try:
        body = json.loads(await bounded_body(request, 8192))
        if isinstance(body, dict):
            return body
    except ValueError:  # UnicodeError is a ValueError
        pass
    raise StorageError("잘못된 JSON 요청입니다")


def expected_hash(request: Request) -> str:
    value = request.headers.get("if-match", "")
    if not re.fullmatch(r'"[0-9a-f]{64}"', value):
        raise StorageError("원본 버전 If-Match가 필요합니다", 428)
    return value[1:-1]


def export_report(request: Request) -> dict | None:
    value = request.headers.get("x-export-report", "")
    if len(value) > 8192:
        raise StorageError("내보내기 보고가 너무 큽니다", 422)
    try:
        return json.loads(value)
    except ValueError:
        return None
