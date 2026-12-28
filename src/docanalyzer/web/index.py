from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
import errno
import json
import multiprocessing
import os
import re

import regex as rx
import sqlite3
import time
import traceback
import unicodedata

from ..parsers.registry import supported_extensions

MAX_BYTES = 100 * 1024 * 1024
# shortcut: one fixed limit for every file; make it configurable if large legitimate files time out on the NAS.
PARSE_TIMEOUT = 120
# Large or slow files wait in a queue that runs only while nobody is using the server.
LARGE_BYTES = 50 * 1024 * 1024
DEFERRED_BYTES = 1024 * 1024 * 1024
DEFERRED_TIMEOUT = 1800
DEFERRED_NOTE = "대용량·장시간 문서: 서버 유휴 시 색인 예정"
EMPTY_PDF_NOTE = "추출 본문 없음(스캔 이미지 문서일 수 있음)·OCR 확인 필요"
INDEX_VERSION = 2  # of the text rules; an older index re-reads the formats they changed
# An unchanged file in one of these states is not parsed again.
SETTLED = frozenset({"ready", "empty", "error", "deferred"})
MAX_RESULTS = 200
# The columns searches filter, sort and show, and the last two characters of the body (no index term starts with those).
LISTED = "id,path,name,size,status,indexed_at,mtime,fts_rowid,substr(search_text,-2) AS tail"
LISTING_BATCH = 100
ADVANCED_TIMEOUT = 60
SORTS = {"name": "d.name COLLATE NOCASE", "path": "d.path", "size": "d.size", "mtime": "d.mtime"}
# In-Python order for regex/word/case results, matching SORTS.
RESULT_KEYS = {"name": lambda r: (r["name"].casefold(), r["path"]), "path": lambda r: r["path"],
               "size": lambda r: (r["size"], r["path"]), "mtime": lambda r: (r["mtime"], r["path"])}
# Synology recycle bin, thumbnail and snapshot folders are not user documents.
SKIP_DIRS = frozenset({".git", ".venv", "__pycache__", "#recycle", "@eaDir", "#snapshot"})


def normalized(text: str) -> str:
    # NUL (some PDFs, a TXT in a broken encoding) goes: the full-text index and SQLite's substr stop at it.
    return " ".join(unicodedata.normalize("NFC", text).casefold().replace("\0", "").split())


def storable(path: str) -> bool:
    """False for a name whose bytes are not UTF-8 (old CP949 copies): neither SQLite nor a JSON answer can hold it."""
    try:
        path.encode("utf-8")
        return True
    except UnicodeEncodeError:
        return False


def printable(path: str) -> str:
    return path.encode("utf-8", "surrogateescape").decode("utf-8", "replace")


def document_id(path: str) -> str:
    return sha256(path.encode("utf-8")).hexdigest()


class Index:
    def __init__(self, data_dir: Path):
        data_dir.mkdir(parents=True, exist_ok=True)
        self.path = data_dir / "index.sqlite3"
        with self.connection() as db:
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS documents (
                    id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                    hash TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'pending', text TEXT NOT NULL DEFAULT '',
                    search_text TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
                    indexed_at REAL NOT NULL DEFAULT 0
                );
                CREATE VIRTUAL TABLE IF NOT EXISTS document_fts
                    USING fts5(id UNINDEXED, body, tokenize='trigram');
                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires REAL NOT NULL
                );
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY, state TEXT NOT NULL, progress TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS law_cache (
                    key TEXT PRIMARY KEY, fetched_at REAL NOT NULL, body TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS app_state (
                    key TEXT PRIMARY KEY, value TEXT NOT NULL, updated REAL NOT NULL
                );
            """)
            db.execute("BEGIN IMMEDIATE")  # all or nothing: a table left without its triggers would miss an older app's writes
            # Additive column for sorting by modification time; older databases gain it in place.
            columns = {row[1] for row in db.execute("PRAGMA table_info(documents)")}
            if "mtime" not in columns:
                db.execute("ALTER TABLE documents ADD COLUMN mtime REAL NOT NULL DEFAULT 0")
            # The full-text row of each document, so it is deleted by rowid: the FTS id column is UNINDEXED and
            # deleting by it scanned every body (28 s per save over 22,756 NAS documents, 2026-10-14). One scan maps
            # the existing rows; full-text rows no document points to are dropped.
            if "fts_rowid" not in columns:
                db.execute("ALTER TABLE documents ADD COLUMN fts_rowid INTEGER")
                db.execute("UPDATE documents SET fts_rowid=f.rowid FROM (SELECT rowid, id FROM document_fts) f WHERE f.id=documents.id")
                db.execute("DELETE FROM document_fts WHERE rowid NOT IN (SELECT fts_rowid FROM documents WHERE fts_rowid IS NOT NULL)")
            # Counting by status otherwise reads every row with its text (about 69 MB for 25,000 NAS documents).
            db.execute("CREATE INDEX IF NOT EXISTS documents_status ON documents(status)")
            # Grouping by hash for duplicates() would otherwise read every row the same way.
            db.execute("CREATE INDEX IF NOT EXISTS documents_hash ON documents(hash)")
            # Reading mtime from documents walks past both texts of the row: a file-name search took 7 s over 25,000 NAS
            # documents (median, 2026-12). Triggers keep this copy without the texts; fill_listing() adds the older rows.
            db.execute(f"CREATE TABLE IF NOT EXISTS listing AS SELECT {LISTED} FROM documents WHERE 0")
            db.execute("CREATE UNIQUE INDEX IF NOT EXISTS listing_id ON listing(id)")
            names = [row[1] for row in db.execute("PRAGMA table_info(listing)")]
            new = [f"NEW.{name}" for name in names[:-1]] + ["substr(NEW.search_text,-2)"]
            db.execute(f"CREATE TRIGGER IF NOT EXISTS listing_insert AFTER INSERT ON documents BEGIN "
                       f"INSERT INTO listing VALUES({','.join(new)}); END")
            db.execute(f"CREATE TRIGGER IF NOT EXISTS listing_update AFTER UPDATE ON documents BEGIN "
                       f"UPDATE listing SET ({','.join(names)})=({','.join(new)}) WHERE id=NEW.id; END")
            db.execute("CREATE TRIGGER IF NOT EXISTS listing_delete AFTER DELETE ON documents BEGIN "
                       "DELETE FROM listing WHERE id=OLD.id; END")
            # The terms of the full-text index with their documents, for words shorter than its three-character terms.
            db.execute("CREATE VIRTUAL TABLE IF NOT EXISTS document_terms USING fts5vocab(document_fts, instance)")
            # Older versions marked slow files 'timeout'; they now wait in the idle queue.
            db.execute(f"UPDATE documents SET status='deferred', error='{DEFERRED_NOTE}' WHERE status='timeout'")

    def listed(self) -> bool:
        return self.get_state("index.listing") is not None

    def fill_listing(self, stop):
        """Copies the rows of an older index into the listing in short transactions: one statement over the whole NAS
        index at startup has filled the container's /tmp and rolled a deploy back. Until it is done, searches read documents."""
        after = 0
        while not self.listed() and not stop.wait(0.05):  # the pause lets a waiting save or login write
            with self.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                last = db.execute("SELECT max(rowid) FROM (SELECT rowid FROM documents WHERE rowid>? ORDER BY rowid LIMIT ?)",
                                  (after, LISTING_BATCH)).fetchone()[0]
                for id, fts_rowid, text in db.execute("""SELECT id, fts_rowid, text FROM documents
                        WHERE rowid>? AND rowid<=? AND instr(search_text,char(0))""", (after, last)).fetchall():
                    text = normalized(text)  # indexed before NUL was dropped
                    db.execute("UPDATE document_fts SET body=? WHERE rowid=?", (text, fts_rowid))
                    db.execute("UPDATE documents SET search_text=? WHERE id=?", (text, id))
                db.execute(f"INSERT OR IGNORE INTO listing SELECT {LISTED} FROM documents WHERE rowid>? AND rowid<=?", (after, last))
            if last is None:
                self.set_state("index.listing", {"filled_at": time.time()})
            after = last

    @contextmanager
    def connection(self):
        db = sqlite3.connect(self.path, timeout=30)
        db.row_factory = sqlite3.Row
        db.create_function("docwork_norm", 1, normalized, deterministic=True)
        try:
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def register(self, path: str, size: int = 0, mtime: float = 0, db=None) -> dict:
        # size·mtime are the index basis (a file is re-indexed only when they change), so an existing
        # row keeps them; only an unset value is filled. Listings show the file's current values themselves.
        if db is None:
            with self.connection() as connection:
                return self.register(path, size, mtime, connection)
        row = db.execute("SELECT * FROM documents WHERE path=?", (path,)).fetchone()
        if row and (row["size"] or not size) and (row["mtime"] or not mtime):
            return dict(row)  # nothing to fill: no write
        db.execute("""INSERT INTO documents(id,path,name,size,mtime) VALUES(?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET size=CASE WHEN size=0 THEN excluded.size ELSE size END,
            mtime=CASE WHEN mtime=0 THEN excluded.mtime ELSE mtime END""",
                   (document_id(path), path, Path(path).name, size, mtime))
        return dict(db.execute("SELECT * FROM documents WHERE path=?", (path,)).fetchone())

    def get(self, id: str) -> dict | None:
        with self.connection() as db:
            row = db.execute("SELECT * FROM documents WHERE id=?", (id,)).fetchone()
            return dict(row) if row else None

    def text_slice(self, id: str, offset: int, limit: int) -> dict | None:
        """Part of the extracted text in characters, without loading the whole row."""
        with self.connection() as db:
            row = db.execute("""SELECT path, name, status, error, mtime, indexed_at,
                instr(text, char(0)) AS has_nul, length(text) AS total,
                CASE WHEN instr(text, char(0)) THEN text ELSE substr(text, ?, ?) END AS text
                FROM documents WHERE id=?""", (offset + 1, limit, id)).fetchone()
            if not row:
                return None
            result = dict(row)
            if result.pop("has_nul"):
                clean = result["text"].replace("\0", "")
                result["total"] = len(clean)
                result["text"] = clean[offset:offset + limit]
            return result

    def upsert(self, path: str, digest: str, size: int, text: str,
               status: str = "ready", error: str = "", db=None, mtime: float = 0):
        if db is None:
            with self.connection() as connection:
                return self.upsert(path, digest, size, text, status, error, connection, mtime)
        id = document_id(path)
        text = text.replace("\0", "")
        search_text = normalized(text) if status == "ready" else ""
        db.execute("""INSERT INTO documents(id,path,name,hash,size,status,text,search_text,error,indexed_at,mtime)
            VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
            hash=excluded.hash,size=excluded.size,status=excluded.status,text=excluded.text,
            search_text=excluded.search_text,error=excluded.error,indexed_at=excluded.indexed_at,
            mtime=CASE WHEN excluded.mtime>0 THEN excluded.mtime ELSE documents.mtime END""",
            (id, path, Path(path).name, digest, size, status, text, search_text, error, time.time(), mtime))
        self.drop_text(db, id)
        if status == "ready":
            db.execute("INSERT INTO document_fts(id,body) VALUES(?,?)", (id, search_text))
            db.execute("UPDATE documents SET fts_rowid=last_insert_rowid() WHERE id=?", (id,))

    @staticmethod
    def drop_text(db, id: str):
        db.execute("DELETE FROM document_fts WHERE rowid=(SELECT fts_rowid FROM documents WHERE id=?)", (id,))
        db.execute("UPDATE documents SET fts_rowid=NULL WHERE id=?", (id,))

    def search(self, query: str, folder: str = ".", *, regex: bool = False, word: bool = False,
               case: bool = False, path: bool = False, sort: str = "name", desc: bool = False,
               content: bool = True, exts: tuple = (), mtime_from: float | None = None, mtime_to: float | None = None,
               offset: int = 0, limit: int = MAX_RESULTS) -> dict:
        """`limit` results from `offset`. exts ("hwp", ...) and the indexed mtime range narrow the folder scope."""
        if sort not in SORTS:
            raise ValueError("정렬 기준을 확인하세요")
        scope = (folder, tuple(exts), mtime_from, mtime_to)
        if not content:
            return self._names(query, scope, regex, word, case, path, sort, desc, offset, limit)
        if regex or word or case:
            return self._advanced(query, scope, regex, word, case, path, sort, desc, offset, limit)
        terms = list(dict.fromkeys(normalized(query).split()))
        if not terms:
            return self._page(0, [], offset)
        where, args = self._literal_filter(terms, scope, path)
        order = f"{SORTS[sort]} {'DESC' if desc else 'ASC'}, d.path"
        source = self._listing()
        with self.connection() as db:
            rows = db.execute(f"SELECT d.*, count(*) OVER () AS total FROM {source} d WHERE {where} ORDER BY {order} LIMIT ? OFFSET ?",
                              args + [limit, offset]).fetchall()
            ids = [row["fts_rowid"] for row in rows if row["fts_rowid"] is not None]
            bodies = dict(db.execute(f"SELECT rowid, body FROM document_fts WHERE rowid IN ({','.join('?' * len(ids))})",
                                     ids).fetchall()) if ids else {}
        total = rows[0]["total"] if rows else 0
        results = []
        for row in rows:
            text = bodies.get(row["fts_rowid"], "")
            contexts = []
            for term in terms:
                position = text.find(term)
                if position >= 0:
                    contexts.append(text[max(0, position - 80):position + len(term) + 120])
            results.append(self._result(row, contexts))
        return self._page(total, results, offset)

    @staticmethod
    def _page(total: int, results: list, offset: int) -> dict:
        more = total > offset + len(results)
        return {"total": total, "results": results, "limited": more, "offset": offset,
                "next_offset": offset + len(results) if more else None}

    def _listing(self) -> str:
        """What a search reads as `d`: the listing, or the same columns of documents until fill_listing() is done."""
        return "listing" if self.listed() else f"(SELECT {LISTED} FROM documents)"

    def _names(self, query, scope, regex, word, case, path, sort, desc, offset, limit) -> dict:
        """File-name search (or full path with `path`): reads no document text, so it stays fast."""
        column = "d.path" if path else "d.name"
        source = self._listing()
        if not (regex or word or case):
            terms = list(dict.fromkeys(normalized(query).split()))
            if not terms:
                return self._page(0, [], offset)
            where = " AND ".join(f"instr(docwork_norm({column}),?)>0" for _ in terms)
            order = f"{SORTS[sort]} {'DESC' if desc else 'ASC'}, d.path"
            with self.connection() as db:
                rows = db.execute(f"""SELECT d.*, count(*) OVER () AS total FROM {source} d
                    WHERE {where}{self._scope_sql(scope)} ORDER BY {order} LIMIT ? OFFSET ?""",
                                  terms + self._scope_args(scope) + [limit, offset]).fetchall()
            total = rows[0]["total"] if rows else 0
            return self._page(total, [self._result(row, []) for row in rows], offset)
        flags = 0 if case else rx.IGNORECASE
        if regex:
            if not query.strip() or len(query) > 300:
                raise ValueError("정규식은 1~300자로 입력하세요")
            sources = [rf"\b(?:{query})\b" if word else query]
        else:
            terms = list(dict.fromkeys(unicodedata.normalize("NFC", query).split()))
            if not terms:
                return self._page(0, [], offset)
            sources = [self._word_source(term) if word else re.escape(term) for term in terms]
        try:
            patterns = [rx.compile(source, flags) for source in sources]
        except rx.error as error:
            raise ValueError(f"정규식 오류: {error}") from error
        deadline = time.monotonic() + ADVANCED_TIMEOUT
        matches = []
        with self.connection() as db:
            for row in db.execute(f"SELECT d.* FROM {source} d WHERE 1{self._scope_sql(scope)}",
                                  self._scope_args(scope)):
                left = deadline - time.monotonic()
                try:
                    if left <= 0:
                        raise TimeoutError
                    name = unicodedata.normalize("NFC", row["path"] if path else row["name"])
                    found = all(pattern.search(name, timeout=left, concurrent=True) for pattern in patterns)
                except TimeoutError as error:
                    raise TimeoutError("검색 시간이 초과되었습니다. 검색 범위나 조건을 좁히세요") from error
                if found:
                    matches.append(self._result(row, []))
        matches.sort(key=RESULT_KEYS[sort], reverse=desc)
        return self._page(len(matches), matches[offset:offset + limit], offset)

    @staticmethod
    def _scope_sql(scope) -> str:
        folder, exts, start, end = scope
        sql = "" if folder == "." else " AND substr(d.path,1,?)=?"
        if exts:  # ASCII LIKE ignores case; '%.hwp' does not match '.hwpx'
            sql += " AND (" + " OR ".join("d.name LIKE ?" for _ in exts) + ")"
        # A row never listed or refreshed since mtime was added has 0 and falls outside any range.
        return sql + (" AND d.mtime>=?" if start is not None else "") + (" AND d.mtime>0 AND d.mtime<?" if end is not None else "")

    @staticmethod
    def _scope_args(scope) -> list:
        folder, exts, start, end = scope
        prefix = folder.rstrip("/") + "/"
        return (([] if folder == "." else [len(prefix), prefix]) + [f"%.{ext}" for ext in exts]
                + [value for value in (start, end) if value is not None])

    def _literal_filter(self, terms: list[str], scope, path: bool) -> tuple[str, list]:
        where, args = [], []
        for term in terms:
            if len(term) >= 3:  # a phrase of the trigram index is an exact substring of the body
                body = "d.fts_rowid IN (SELECT rowid FROM document_fts WHERE document_fts MATCH ?)"
                term_args = ['"' + term.replace('"', '""') + '"']
            else:
                body = "(d.fts_rowid IN (SELECT doc FROM document_terms WHERE term>=? AND term<=?) OR instr(d.tail,?)>0)"
                term_args = [term, term + "\U0010ffff", term]
            if path:  # documents without extracted text can still match on their path
                body = f"({body} OR instr(docwork_norm(d.path),?)>0)"
                term_args.append(term)
            where.append(body)
            args += term_args
        return " AND ".join(where) + self._scope_sql(scope), args + self._scope_args(scope)

    @staticmethod
    def _word_source(term: str) -> str:
        # Only attach \b where the term starts or ends with a word character so '(주)', 'C++', '100%' still match.
        left = r"\b" if rx.match(r"\w", term[0]) else ""
        right = r"\b" if rx.match(r"\w", term[-1]) else ""
        return f"{left}{re.escape(term)}{right}"

    @staticmethod
    def _result(row, contexts: list[str]) -> dict:
        result = {key: row[key] for key in ("id", "path", "name", "size", "status", "indexed_at", "mtime")}
        result["contexts"] = contexts
        return result

    def _advanced(self, query, scope, regex, word, case, path, sort, desc, offset, limit) -> dict:
        flags = 0 if case else rx.IGNORECASE
        # Whole-word literal search without case sensitivity can check the casefolded FTS body,
        # which avoids reading every candidate's original text.
        light = word and not case and not regex
        if regex:
            if not query.strip() or len(query) > 300:
                raise ValueError("정규식은 1~300자로 입력하세요")
            sources = [rf"\b(?:{query})\b" if word else query]
        else:
            words = normalized(query) if light else unicodedata.normalize("NFC", query)
            terms = list(dict.fromkeys(words.split()))
            if not terms:
                return self._page(0, [], offset)
            sources = [self._word_source(term) if word else re.escape(term) for term in terms]
        try:
            patterns = [rx.compile(source, flags) for source in sources]
        except rx.error as error:
            raise ValueError(f"정규식 오류: {error}") from error
        if regex:
            status = "1" if path else "d.status='ready'"
            sql = f"""SELECT d.id,d.path,d.name,d.size,d.status,d.indexed_at,d.mtime,d.text FROM documents d
                WHERE {status}{self._scope_sql(scope)}"""
            args = self._scope_args(scope)
        else:
            # Case-insensitive literal prefilter, then exact verification on the original text.
            terms = list(dict.fromkeys(normalized(query).split()))
            where, args = self._literal_filter(terms, scope, path)
            text = "coalesce(f.body,'')" if light else "t.text"
            join = "document_fts f ON f.rowid=d.fts_rowid" if light else "documents t ON t.id=d.id"
            sql = f"SELECT d.*, {text} AS text FROM {self._listing()} d LEFT JOIN {join} WHERE {where}"
        deadline = time.monotonic() + ADVANCED_TIMEOUT
        matches = []
        with self.connection() as db:
            for row in db.execute(sql, args):
                left = deadline - time.monotonic()
                if left <= 0:
                    raise TimeoutError("검색 시간이 초과되었습니다. 검색 범위나 조건을 좁히세요")
                text = row["text"] if light else unicodedata.normalize("NFC", row["text"])
                text = text if row["status"] == "ready" else ""
                name = normalized(row["path"]) if light else unicodedata.normalize("NFC", row["path"])
                haystack = text + "\n" + name if path else text
                # The time limit also stops a single backtracking match, and concurrent=True releases the GIL
                # so other requests keep being served meanwhile.
                try:
                    found = [pattern.search(haystack, timeout=left, concurrent=True) for pattern in patterns]
                except TimeoutError as error:
                    raise TimeoutError("검색 시간이 초과되었습니다. 검색 범위나 조건을 좁히세요") from error
                if all(found):
                    contexts = [" ".join(haystack[max(0, m.start() - 80):m.end() + 120].split()) for m in found]
                    matches.append(self._result(row, contexts))
        matches.sort(key=RESULT_KEYS[sort], reverse=desc)
        return self._page(len(matches), matches[offset:offset + limit], offset)

    def set_job(self, id: str, state: str, progress: dict):
        with self.connection() as db:
            db.execute("INSERT INTO jobs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,progress=excluded.progress",
                       (id, state, json.dumps(progress, ensure_ascii=False)))

    def get_state(self, key: str) -> dict | None:
        """Small records that outlive restarts (finished jobs are cleared at startup), such as the last full refresh."""
        with self.connection() as db:
            row = db.execute("SELECT value FROM app_state WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else None

    def set_state(self, key: str, value: dict):
        with self.connection() as db:
            db.execute("INSERT INTO app_state VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated=excluded.updated",
                       (key, json.dumps(value, ensure_ascii=False), time.time()))

    def summary(self) -> dict:
        with self.connection() as db:
            counts = {row[0]: row[1] for row in db.execute("SELECT status, count(*) FROM documents GROUP BY status")}
            reasons = [{"error": row[0], "count": row[1]} for row in db.execute(
                "SELECT error, count(*) c FROM documents WHERE status='error' GROUP BY error ORDER BY c DESC, error LIMIT 10")]
        return {"counts": counts, "total": sum(counts.values()), "reasons": reasons, "last_full": self.get_state("index.full")}

    def problems(self) -> dict:
        """Documents not searchable by content, grouped by status."""
        # shortcut: the first 500 only, with the total; add paging if the list is ever needed past that.
        with self.connection() as db:
            total = db.execute("SELECT count(*) FROM documents WHERE status!='ready'").fetchone()[0]
            rows = db.execute("SELECT id,path,name,status,error,size,mtime FROM documents WHERE status!='ready' "
                              "ORDER BY status, path LIMIT 500").fetchall()
        return {"total": total, "items": [dict(row) for row in rows]}

    def duplicates(self) -> dict:
        """Documents whose original has the same SHA-256 as another, as of their last indexing, one group after another.
        Rows without a hash (queued, never read) are left out."""
        # shortcut: the first 500 only, like problems().
        with self.connection() as db:
            groups, total = db.execute("SELECT count(*), coalesce(sum(n), 0) FROM (SELECT count(*) n FROM documents "
                                       "WHERE hash!='' GROUP BY hash HAVING n>1)").fetchone()
            rows = db.execute("SELECT id,path,name,size,mtime,hash FROM documents WHERE hash IN (SELECT hash FROM documents "
                              "WHERE hash!='' GROUP BY hash HAVING count(*)>1) ORDER BY hash, path LIMIT 500").fetchall()
        return {"groups": groups, "total": total, "items": [dict(row) for row in rows]}

    def job(self, id: str) -> dict | None:
        with self.connection() as db:
            row = db.execute("SELECT * FROM jobs WHERE id=?", (id,)).fetchone()
        return {"id": id, "state": row["state"], **json.loads(row["progress"])} if row else None


class ParseTimeout(Exception):
    pass


class Cancelled(Exception):
    pass


class TimedParser:
    """Parses in one reusable child process that is killed when a file exceeds the limit."""

    def __init__(self, function, timeout, cancel=None):
        self.function, self.timeout, self.cancel, self.pool = function, timeout, cancel, None

    def text(self, path: Path) -> str:
        if self.pool is None:
            self.pool = multiprocessing.get_context("spawn").Pool(1)
        result = self.pool.apply_async(self.function, (str(path),))
        deadline = time.monotonic() + self.timeout
        while True:
            try:
                return result.get(timeout=1)
            except multiprocessing.TimeoutError:
                if self.cancel is not None and self.cancel.is_set():
                    self.close()
                    raise Cancelled
                if time.monotonic() > deadline:
                    self.close()
                    raise ParseTimeout

    def close(self):
        if self.pool is not None:
            self.pool.terminate()
            self.pool.join()
            self.pool = None


class EmptyLibrary(Exception):
    pass


def folder_of(error: OSError, root: Path) -> str:
    """The unreadable folder relative to the library, or "" when the error does not name one inside it."""
    try:
        name = Path(error.filename).relative_to(root).as_posix()
    except (TypeError, ValueError):
        return ""
    return "" if name == "." else name


def refresh(documents_dir: str, data_dir: str, job_id: str, cancel=None, timeout=PARSE_TIMEOUT, parser=None,
            deferred: bool = False, trigger: str = "manual"):
    """Index every document, or with deferred=True only the queued large and slow ones.
    trigger="scheduled" is the nightly pass: it runs at lower CPU priority and is recorded as such."""
    from .storage import Storage, StorageError, validated_text
    if trigger == "scheduled":
        os.nice(10)  # before the parse worker starts, so it inherits it: the NAS stays responsive during the nightly pass
    parse = TimedParser(parser or validated_text, timeout, cancel)
    storage = Storage(Path(documents_dir), Path(data_dir))
    index = storage.index
    progress = {"processed": 0, "updated": 0, "skipped": 0, "errors": 0, "deferred": 0, "kind": "deferred" if deferred else "full"}
    limit = DEFERRED_BYTES if deferred else MAX_BYTES
    seen = set()
    enumeration_errors, unreadable = [], []

    def stamp(relative: str):
        # inode and ctime too: a replacement keeping size and a restored mtime still changes one of them.
        stat = (storage.root / relative).stat()
        return stat.st_size, stat.st_mtime_ns, stat.st_ino, stat.st_ctime_ns

    def hash_now(relative: str):
        """Hash outside the write lock: a 1 GiB file held it for about 30 s and logins failed with 'database is locked'.
        Inside the lock, unchanged() compares size, times and inode instead of hashing again."""
        before = stamp(relative)
        return storage.hash_path(relative, limit)[1], before

    def unchanged(relative: str, before) -> bool:
        try:
            return stamp(relative) == before
        except OSError:
            return False

    def locked_hash(relative: str, digest, before):
        """Inside the lock: the hash taken outside, or a fresh one if a save replaced the file meanwhile (rare, so hashing
        under the lock is acceptable there). The fresh hash lets the caller see that the save already indexed the file."""
        if unchanged(relative, before):
            return digest
        try:
            return storage.hash_path(relative, limit)[1]
        except Exception:
            return None

    def index_file(relative: str, old: dict | None):
        size, digest, mtime = 0, "", 0

        def failed(status: str, note: str, counter: str):
            # A save that finished while this version was parsing already indexed the newer file; keep it.
            try:
                now, before = hash_now(relative)
            except Exception:
                now, before = None, None
            with index.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                if now is not None:
                    now = locked_hash(relative, now, before)
                row = db.execute("SELECT hash FROM documents WHERE id=?", (document_id(relative),)).fetchone()
                if now is not None and now != digest and row and row[0] == now:
                    progress["skipped"] += 1
                    return
                index.upsert(relative, digest, size, "", status, note, db=db, mtime=mtime)
                progress[counter] += 1

        try:
            mtime = (storage.root / relative).stat().st_mtime
            size, digest = storage.hash_path(relative, limit)
            if not deferred and old and old["hash"] == digest and old["status"] in SETTLED:
                if old["mtime"] != mtime or old["size"] != size:
                    with index.connection() as db:
                        db.execute("UPDATE documents SET mtime=?, size=? WHERE id=?", (mtime, size, document_id(relative)))
                progress["skipped"] += 1
                return
            text = parse.text(storage.root / relative)
            # External edits while parsing must not produce a mixed snapshot.
            current_hash, before = hash_now(relative)
            with index.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                current_hash = locked_hash(relative, current_hash, before)
                if current_hash != digest:
                    current = db.execute("SELECT hash FROM documents WHERE id=?", (document_id(relative),)).fetchone()
                    if not current or current[0] != current_hash:
                        index.upsert(relative, "", 0, "", "pending", "색인 도중 외부 변경·새로고침 필요", db=db)
                    progress["skipped"] += 1
                else:
                    index.upsert(relative, digest, size, text,
                                 "ready" if text.strip() else "empty",
                                 "" if text.strip() or not relative.lower().endswith(".pdf") else EMPTY_PDF_NOTE, db=db, mtime=mtime)
                    progress["updated"] += 1
        except ParseTimeout:
            # Keep the hash so the unchanged file is not parsed again by the next full refresh.
            if deferred:
                failed("error", f"본문 추출 시간 초과({timeout // 60}분)·한/글에서 확인 필요", "errors")
            else:
                failed("deferred", DEFERRED_NOTE, "deferred")
        except StorageError as error:
            failed("error", str(error), "errors")
        except Cancelled:
            raise
        except Exception:
            failed("error", "읽기 실패(파일 잠금·권한·저장 장치 확인 필요)", "errors")

    index.set_job(job_id, "running", progress)
    started = time.time()

    def finish(state: str):
        if not deferred:  # the last full refresh, for the index summary and the nightly schedule
            finished = time.time()
            index.set_state("index.full", {"state": state, "trigger": trigger, "started_at": started, "finished_at": finished,
                                           **progress})
            if state == "completed":  # a cancelled night pass must not count as today's refresh
                index.set_state("index.completed", {"finished_at": finished, "trigger": trigger})
        index.set_job(job_id, state, progress)  # last, so a client that sees the job end reads the new summary

    if not deferred:
        index.set_state("index.full", {"state": "running", "trigger": trigger, "started_at": started})
    current = ""
    try:
        # Also remove hidden entries indexed before the exclusion rule, including queued files.
        with index.connection() as db:
            for row in db.execute("SELECT id,path FROM documents").fetchall():
                if any(part.startswith(".") for part in Path(row["path"]).parts):
                    index.drop_text(db, row["id"])
                    db.execute("DELETE FROM documents WHERE id=?", (row["id"],))
        if deferred:
            with index.connection() as db:
                # Also files a folder listing registered as 'pending' since the last full pass.
                queued = [row["path"] for row in db.execute(
                    "SELECT path FROM documents WHERE status IN ('deferred','pending') ORDER BY size")]
            for relative in queued:
                if cancel is not None and cancel.is_set():
                    raise Cancelled
                current = relative
                index_file(relative, None)
                progress["processed"] += 1
                index.set_job(job_id, "running", progress)
            index.set_job(job_id, "completed", progress)
            return
        # One read of the index basis for the whole pass, and progress written at most once a second: a row lookup
        # (with its text) and a commit per file took about 8 ms each on the NAS, minutes over 21,000 unchanged files.
        with index.connection() as db:
            known = {row["path"]: dict(row) for row in db.execute("SELECT path,hash,size,mtime,status,indexed_at FROM documents")}
            version = db.execute("PRAGMA user_version").fetchall()[0][0]
        if version < INDEX_VERSION:
            # Version 1 keeps 묶음·고정폭 빈칸 as spaces in HWP·HWPX text, version 2 tabs and line breaks in DOCX·PPTX, so this
            # pass re-reads those files: their hash and, for large ones, size are dropped from the basis here. Not by an UPDATE at startup: rewriting 25,017 NAS rows
            # filled the container's /tmp with SQLite's journal, the app did not start and the 2026-12-08 deploy rolled back.
            # A row indexed after the first migration pass started was already read with the new rules, so a pass that
            # resumes after a cancel or failure re-reads only the rest.
            migration = index.get_state(f"index.migration.{INDEX_VERSION}")
            if not migration:
                migration = {"started_at": started}
                index.set_state(f"index.migration.{INDEX_VERSION}", migration)
            outdated = (".docx", ".pptx") if version == 1 else (".hwp", ".hwpx", ".docx", ".pptx")
            for relative, row in known.items():
                if relative.lower().endswith(outdated) and row["indexed_at"] < migration["started_at"]:
                    row["hash"], row["size"] = "", -1 if row["size"] > LARGE_BYTES else row["size"]
        reported = time.monotonic()
        for directory, dirs, files in os.walk(storage.root, followlinks=False, onerror=enumeration_errors.append):
            try:
                dirs[:] = [name for name in dirs if name not in SKIP_DIRS and not name.startswith(".")
                           and not (Path(directory) / name).is_symlink()]
            except PermissionError:
                enumeration_errors.append(PermissionError(errno.EACCES, "Permission denied", directory))
                dirs.clear()
                continue
            for name in sorted(files):
                if cancel is not None and cancel.is_set():
                    raise Cancelled
                path = Path(directory) / name
                if path.suffix.lower() not in supported_extensions() or name.startswith("."):
                    continue
                relative = path.relative_to(storage.root).as_posix()
                try:
                    if path.is_symlink():
                        continue
                except FileNotFoundError:
                    continue
                except PermissionError:
                    enumeration_errors.append(PermissionError(errno.EACCES, "Permission denied", directory))
                    break
                if not storable(relative):
                    unreadable.append(printable(relative))
                    continue
                current = relative
                try:
                    info = path.stat()
                except FileNotFoundError:
                    continue  # Deleted since os.walk listed its folder; the first pass that reads every folder drops its row.
                except PermissionError:
                    enumeration_errors.append(PermissionError(errno.EACCES, "Permission denied", directory))
                    break
                seen.add(relative)
                old = known.get(relative)
                if info.st_size > LARGE_BYTES:
                    # Size and time stand in for the hash so a large file is not read during the full pass.
                    if old and old["size"] == info.st_size and old["mtime"] == info.st_mtime and old["status"] in SETTLED:
                        progress["skipped"] += 1
                    else:
                        index.upsert(relative, "", info.st_size, "", "deferred", DEFERRED_NOTE, mtime=info.st_mtime)
                        progress["deferred"] += 1
                elif old and old["hash"] and old["size"] == info.st_size and old["mtime"] == info.st_mtime and old["status"] in SETTLED:
                    # Same size and time as the indexed version: skipped without reading (an edit that keeps both is
                    # missed until the file changes again). A row without a hash was never read, so it is retried.
                    progress["skipped"] += 1
                else:
                    index.register(relative, info.st_size, info.st_mtime)
                    index_file(relative, old)
                progress["processed"] += 1
                if time.monotonic() - reported >= 1:
                    index.set_job(job_id, "running", progress)
                    reported = time.monotonic()
        if any(SKIP_DIRS.isdisjoint(Path(name).parts) for name in known) and not seen and not unreadable and not any(
                not entry.name.startswith(".") and entry.name not in SKIP_DIRS for entry in storage.root.iterdir()):
            # An unmounted share looks like this, sometimes with a system folder left in it. Dropping the rows would cost a
            # full re-read of the library. An unreadable root raises here and ends as failed too.
            raise EmptyLibrary("문서 폴더가 비어 있어 색인을 그대로 두었습니다. 공유 폴더 연결과 경로를 확인하세요. 문서를 모두 지운 것이면 새 폴더를 하나 만든 뒤 다시 갱신하세요")
        # A folder that could not be read keeps its rows; without its name nothing is known to be gone.
        folders = [folder_of(error, storage.root) for error in enumeration_errors]
        unreadable = [printable(name) for name in folders if name] + unreadable
        progress["errors"] += len(enumeration_errors) + len(unreadable) - sum(1 for name in folders if name)
        if unreadable:
            progress["unreadable"], progress["unreadable_count"] = unreadable[:20], len(unreadable)
        if all(folders):
            kept = tuple(name + "/" for name in folders)
            with index.connection() as db:
                for row in db.execute("SELECT id,path FROM documents").fetchall():
                    if row["path"] not in seen and not row["path"].startswith(kept):
                        try:
                            if storage.resolve(row["path"]).is_file():
                                continue  # A file can be created after os.walk captured this folder's entries.
                        except Exception:
                            pass
                        index.drop_text(db, row["id"])
                        db.execute("DELETE FROM documents WHERE id=?", (row["id"],))
        if version < INDEX_VERSION and not enumeration_errors:  # files in an unreadable folder still need the re-read
            with index.connection() as db:
                db.execute(f"PRAGMA user_version={INDEX_VERSION}")
        finish("completed")
    except Cancelled:
        finish("cancelled")
    except EmptyLibrary as error:
        progress["message"] = str(error)
        finish("failed")
    except Exception as error:
        # The job record shows the exception type and the document being indexed (relative, as the list shows it);
        # the full trace goes to the container log.
        progress["errors"] += 1
        progress["message"] = type(error).__name__ + (f" · {current}" if current else "")
        traceback.print_exc()
        finish("failed")
    finally:
        parse.close()
