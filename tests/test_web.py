from hashlib import sha256
from html.parser import HTMLParser
from io import BytesIO
from pathlib import Path
import errno
import json
import os
import re
import sqlite3
import time
import zipfile

import pytest
pytest.importorskip("fastapi")
pytest.importorskip("httpx")
from fastapi.testclient import TestClient

from docanalyzer.parsers.registry import supported_extensions
from docanalyzer.web.app import Settings, create_app
from docanalyzer.web.auth import password_hash
from docanalyzer.web.index import LARGE_BYTES, Index, refresh, document_id
from docanalyzer.web.storage import Storage, StorageError


def hwpx(text="가상 정책 연구자료", split=False):
    stream = BytesIO()
    runs = "<hp:run><hp:t>보건</hp:t></hp:run><hp:run><hp:t>의료</hp:t></hp:run>" if split else f"<hp:run><hp:t>{text}</hp:t></hp:run>"
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr(zipfile.ZipInfo("Contents/section0.xml", date_time=(2020, 1, 1, 0, 0, 0)), '<hp:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"><hp:p>' + runs + '</hp:p></hp:sec>')
    return stream.getvalue()


REPORT = {"schemaVersion": 1, "outputFormat": "hwpx", "count": 0, "losses": []}


def assert_listing_matches(index):
    """The searched listing always equals the documents."""
    from docanalyzer.web.index import LISTED
    with index.connection() as db:
        assert [tuple(r) for r in db.execute("SELECT * FROM listing ORDER BY id")] == [
            tuple(r) for r in db.execute(f"SELECT {LISTED} FROM documents ORDER BY id")]


@pytest.fixture
def storage(tmp_path):
    root = tmp_path / "docs"
    root.mkdir()
    storage = Storage(root, tmp_path / "state")
    yield storage
    assert_listing_matches(storage.index)


@pytest.fixture
def client(storage):
    with TestClient(create_app(Settings(storage.root, storage.data_dir, password_hash("virtual-password")))) as client:
        yield client


def login(client):
    response = client.post("/api/login", json={"password": "virtual-password"})
    assert response.status_code == 200
    return {"X-CSRF-Token": response.json()["csrf"]}


def test_health_reports_the_built_revision(client, monkeypatch):
    monkeypatch.delenv("DOCWORK_REVISION", raising=False)
    assert client.get("/health").json() == {"status": "ok", "revision": ""}
    monkeypatch.setenv("DOCWORK_REVISION", "0123abc")
    assert client.get("/health").json()["revision"] == "0123abc"


def test_search_and_incremental_refresh(storage):
    for folder in ["a", "b"]:
        (storage.root / folder).mkdir()
        (storage.root / folder / "same.hwpx").write_bytes(hwpx('보건의료 R&amp;D 100% [가] 법 정책'))
    (storage.root / "split.hwpx").write_bytes(hwpx(split=True))
    (storage.root / "broken.hwpx").write_bytes(b"bad")
    refresh(str(storage.root), str(storage.data_dir), "first")
    assert storage.index.job("first")["errors"] == 1
    for query, total in [("보건의료", 3), ("법", 2), ("정책 법", 2), ("100%", 2), ("[가]", 2), ("R&D", 2), ("없는단어", 0)]:
        assert storage.index.search(query)["total"] == total
    assert storage.index.search("법", "a")["total"] == 1
    refresh(str(storage.root), str(storage.data_dir), "second")
    assert storage.index.job("second")["skipped"] == 4  # the unchanged broken file is not parsed again
    (storage.root / "a/same.hwpx").write_bytes(hwpx("새 본문"))
    (storage.root / "b/same.hwpx").unlink()  # synthetic fixture only
    refresh(str(storage.root), str(storage.data_dir), "third")
    assert storage.index.search("법")["total"] == 0
    assert storage.index.search("새")["total"] == 1


def test_search_defaults_to_file_names_and_content_is_an_option(storage, client):
    (storage.root / "보고").mkdir()
    (storage.root / "보고/예산 계획.hwpx").write_bytes(hwpx("연구개발 본문"))
    (storage.root / "회의록.hwpx").write_bytes(hwpx("예산 논의"))
    (storage.root / "Budget Plan.hwpx").write_bytes(b"bad")  # not indexed: still found by its name
    refresh(str(storage.root), str(storage.data_dir), "names")
    login(client)
    names = lambda query: sorted(r["name"] for r in client.get(f"/api/search?q={query}").json()["results"])
    assert names("예산") == ["예산 계획.hwpx"]  # the body of 회의록 is not read by default
    assert names("연구개발") == [] and names("보고") == []
    assert names("보고&path=true") == ["예산 계획.hwpx"]
    assert names("예산&content=true") == ["회의록.hwpx"]
    assert names("예산&content=true&path=true") == ["예산 계획.hwpx", "회의록.hwpx"]
    assert names("budget") == ["Budget Plan.hwpx"] and names("budget&case=true") == []
    assert names("Plan&word=true") == ["Budget Plan.hwpx"] and names("Pla&word=true") == []
    assert names("%5E회의&regex=true") == ["회의록.hwpx"]
    assert client.get("/api/search?q=(&regex=true").status_code == 400


def test_pages_revalidate_and_hashed_bundles_keep_default_caching(storage, tmp_path):
    static = tmp_path / "static"
    for name in ("index.html", "assets/index-abc.js", "rhwp/index.html", "rhwp/assets/app-abc.js", "rhwp/fonts/a.woff2"):
        (static / name).parent.mkdir(parents=True, exist_ok=True)
        (static / name).write_text("x")
    with TestClient(create_app(Settings(storage.root, storage.data_dir, password_hash("virtual-password"), static))) as client:
        login(client)
        # A deployment must show at once: pages and unhashed files are revalidated, content-hashed bundles are not.
        for page in ("/", "/rhwp/", "/rhwp/fonts/a.woff2"):
            assert client.get(page).headers.get("cache-control") == "no-cache", page
        for bundle in ("/assets/index-abc.js", "/rhwp/assets/app-abc.js"):
            assert "cache-control" not in client.get(bundle).headers, bundle


def test_failed_refresh_records_the_cause(storage, monkeypatch, capsys):
    (storage.root / "a.hwpx").write_bytes(hwpx())
    def register(*args, **kwargs):
        raise RuntimeError("synthetic failure")
    monkeypatch.setattr("docanalyzer.web.index.Index.register", register)
    refresh(str(storage.root), str(storage.data_dir), "broken")
    job = storage.index.job("broken")
    assert job["state"] == "failed" and job["errors"] == 1 and job["message"] == "RuntimeError · a.hwpx"
    assert "synthetic failure" in capsys.readouterr().err  # the full trace reaches the container log


def test_upload_during_refresh_survives_cleanup(storage, monkeypatch):
    def walk(*args, **kwargs):
        yield str(storage.root), [], []
        storage.save("during.hwpx", hwpx("색인 중 생성"), report=REPORT)
    monkeypatch.setattr("docanalyzer.web.index.os.walk", walk)
    refresh(str(storage.root), str(storage.data_dir), "concurrent")
    assert storage.index.search("생성")["total"] == 1
    assert storage.path_for_id(document_id("during.hwpx"))[0].is_file()


def test_refresh_goes_on_when_a_listed_file_is_gone(storage, monkeypatch):
    storage.save("b.hwpx", hwpx("지울 본문"), report=REPORT)
    (storage.root / "c.hwpx").write_bytes(hwpx("뒤에 읽을 본문"))
    listed = os.walk

    def walk(*args, **kwargs):
        for entry in listed(*args, **kwargs):
            (storage.root / "b.hwpx").unlink(missing_ok=True)  # deleted over SMB after its folder was listed
            yield entry
    monkeypatch.setattr("docanalyzer.web.index.os.walk", walk)
    refresh(str(storage.root), str(storage.data_dir), "gone")
    assert storage.index.job("gone")["state"] == "completed"
    assert storage.index.search("뒤에 읽을")["total"] == 1 and storage.index.search("지울")["total"] == 0


def save_during_parse(path):  # runs in the parse worker; saves a newer version mid-refresh
    from docanalyzer.web.storage import validated_text
    text = validated_text(path)
    worker = Storage(Path(path).parent, Path(os.environ["DOCWORK_TEST_STATE"]))
    worker.checked_text = lambda staged: validated_text(str(staged))  # a pool worker cannot start its own worker
    worker.save("race.hwpx", hwpx("새 본문"), os.environ["DOCWORK_TEST_HASH"], REPORT)
    return text


def test_save_during_parse_keeps_new_index(storage, monkeypatch):
    first = storage.save("race.hwpx", hwpx("옛 본문"), report=REPORT)
    # Force this worker to reparse while the application completes a newer save.
    storage.index.upsert("race.hwpx", "", 0, "", "pending")
    monkeypatch.setenv("DOCWORK_TEST_STATE", str(storage.data_dir))
    monkeypatch.setenv("DOCWORK_TEST_HASH", first["hash"])
    refresh(str(storage.root), str(storage.data_dir), "race", parser=save_during_parse)
    assert storage.index.search("새 본문")["total"] == 1
    assert storage.index.search("옛")["total"] == 0


def test_save_between_hash_and_lock_keeps_new_index(storage, monkeypatch):
    # A save that lands after refresh hashed the parsed file but before it takes the write lock already indexed the file.
    first = storage.save("late.hwpx", hwpx("옛 본문"), report=REPORT)
    storage.index.upsert("late.hwpx", "", 0, "", "pending")
    original = Storage.hash_path
    calls = []

    def hash_path(self, relative, *args, **kwargs):
        result = original(self, relative, *args, **kwargs)
        calls.append(relative)
        if relative == "late.hwpx" and len(calls) == 2:  # the re-hash after parsing
            storage.save("late.hwpx", hwpx("새 본문"), first["hash"], REPORT)
        return result
    monkeypatch.setattr(Storage, "hash_path", hash_path)
    refresh(str(storage.root), str(storage.data_dir), "late")
    assert storage.index.search("새 본문")["total"] == 1
    assert storage.index.search("옛")["total"] == 0


def test_save_backup_restore_conflict(storage):
    first = storage.save("new.hwpx", hwpx("처음"), report=REPORT)
    with pytest.raises(StorageError) as duplicate:
        storage.save("new.hwpx", hwpx(), upload=True)
    assert duplicate.value.status == 409
    second = storage.save("new.hwpx", hwpx("수정"), first["hash"], REPORT)
    versions = storage.versions(first["id"])
    assert len(versions) == 1
    original, _ = storage.version(first["id"], versions[0]["id"])
    assert original == hwpx("처음")
    with pytest.raises(StorageError) as conflict:
        storage.save("new.hwpx", hwpx("잘못"), first["hash"], REPORT)
    assert conflict.value.status == 412
    storage.save("new.hwpx", original, second["hash"], restoring=True)
    assert len(storage.versions(first["id"])) == 2
    assert storage.read_path("new.hwpx")[0] == original


@pytest.mark.parametrize("report", [None, {}, {**REPORT, "count": 1, "losses": [{}]}, {**REPORT, "outputFormat": "hwp"}])
def test_missing_or_lossy_report_preserves_original(storage, report):
    first = storage.save("doc.hwpx", hwpx(), report=REPORT)
    before = storage.read_path("doc.hwpx")[0]
    with pytest.raises(StorageError):
        storage.save("doc.hwpx", hwpx("변경"), first["hash"], report)
    assert storage.read_path("doc.hwpx")[0] == before


@pytest.mark.parametrize("method", ["_backup", "_write"])
def test_disk_or_backup_failure_preserves_original(storage, monkeypatch, method):
    first = storage.save("doc.hwpx", hwpx(), report=REPORT)
    before = storage.read_path("doc.hwpx")[0]
    def fail(*args):
        raise OSError("synthetic disk failure")
    monkeypatch.setattr(storage, method, fail)
    with pytest.raises(OSError):
        storage.save("doc.hwpx", hwpx("수정"), first["hash"], REPORT)
    assert storage.read_path("doc.hwpx")[0] == before


def test_external_change_after_backup_preserved(storage, monkeypatch):
    first = storage.save("doc.hwpx", hwpx(), report=REPORT)
    real_backup = storage._backup
    external = hwpx("외부 수정")
    def backup(*args):
        result = real_backup(*args)
        (storage.root / "doc.hwpx").write_bytes(external)
        return result
    monkeypatch.setattr(storage, "_backup", backup)
    with pytest.raises(StorageError) as conflict:
        storage.save("doc.hwpx", hwpx("앱 수정"), first["hash"], REPORT)
    assert conflict.value.status == 412
    assert storage.read_path("doc.hwpx")[0] == external


def test_index_failure_is_saved(storage, monkeypatch):
    first = storage.save("doc.hwpx", hwpx(), report=REPORT)
    def fail(*args, **kwargs):
        raise RuntimeError("synthetic index failure")
    monkeypatch.setattr(storage.index, "upsert", fail)
    second = storage.save("doc.hwpx", hwpx("수정"), first["hash"], REPORT)
    assert second["saved"] and not second["indexed"]
    assert storage.read_path("doc.hwpx")[0] == hwpx("수정")
    assert storage.index.search("정책")["total"] == 0


def test_full_text_rows_are_mapped_replaced_and_dropped_by_rowid(tmp_path):
    import sqlite3
    from docanalyzer.web.index import Index
    data = tmp_path / "data"
    data.mkdir()
    # A database from before fts_rowid: rows keyed only by the UNINDEXED id, plus an orphan.
    db = sqlite3.connect(data / "index.sqlite3")
    db.executescript("""CREATE TABLE documents (id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
        hash TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        text TEXT NOT NULL DEFAULT '', search_text TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
        indexed_at REAL NOT NULL DEFAULT 0);
        CREATE VIRTUAL TABLE document_fts USING fts5(id UNINDEXED, body, tokenize='trigram');""")
    db.execute("INSERT INTO document_fts(id,body) VALUES('orphan','고아 본문')")
    db.execute("INSERT INTO documents(id,path,name,status) VALUES(?,?,?,'ready')", (document_id("a.hwpx"), "a.hwpx", "a.hwpx"))
    db.execute("INSERT INTO document_fts(id,body) VALUES(?,?)", (document_id("a.hwpx"), "예전 정책 본문"))
    db.commit()
    db.close()
    index = Index(data)
    with index.connection() as db:
        assert [r[0] for r in db.execute("SELECT id FROM document_fts")] == [document_id("a.hwpx")]
        assert db.execute("SELECT fts_rowid FROM documents").fetchone()[0] is not None
    index.upsert("a.hwpx", "h", 1, "새 정책 본문")
    assert index.search("예전 정책")["total"] == 0 and index.search("새 정책")["total"] == 1
    index.upsert("a.hwpx", "h", 1, "", "empty")
    with index.connection() as db:
        assert db.execute("SELECT count(*) FROM document_fts").fetchone()[0] == 0


def test_literal_search_finds_exactly_the_documents_that_contain_every_term(tmp_path):
    import random
    import threading
    from docanalyzer.web.index import Index, normalized
    index, rnd = Index(tmp_path / "data"), random.Random(7)
    texts = ["", "가", "나가", "가나다", "끝에만 있는 말 힣", "\"따옴표\" 100% a_b", "Straße İstanbul ﬁn", "제어\x01문자 \U0001f600끝", "깨진\x00 글\x00자"]
    texts += ["".join(rnd.choices("가나다라 a1", k=rnd.randrange(1, 40))) for _ in range(120)]
    documents = {}
    for i, text in enumerate(texts):
        path, status = f"{rnd.choice(['가나', '다', 'a'])}/{i}.hwp", "ready" if text.strip() else "empty"
        index.upsert(path, "h", 1, text, status)
        documents[path] = normalized(text) if status == "ready" else ""
    queries = ["힣", "말 힣", "따옴표\"", "\"", "%", "_b", "SS", "i̇", "fi", "\x01", "\U0001f600끝", "😀", "글자", "자", "깨진 글자"]
    queries += [" ".join("".join(rnd.choices("가나다라a1", k=rnd.randrange(1, 5))) for _ in range(rnd.randrange(1, 4))) for _ in range(150)]
    for query, filled in [(query, False) for query in queries[::5]] + [(query, True) for query in queries]:
        if filled and not index.listed():
            index.fill_listing(threading.Event())
        terms = normalized(query).split()
        for path in (False, True):
            expected = {name for name, body in documents.items()
                        if all(term in body or path and term in normalized(name) for term in terms)}
            assert {r["path"] for r in index.search(query, path=path)["results"]} == expected, (query, path, filled)
    scanned = next(path for path, body in documents.items() if not body)  # no text to search, still found by its path
    assert scanned in {r["path"] for r in index.search("0", path=True, word=True)["results"]}


def test_an_older_index_is_searched_while_its_listing_is_filled(tmp_path, monkeypatch):
    import threading
    from docanalyzer.web import index as module
    index = module.Index(tmp_path / "data")
    for i in range(7):
        index.upsert(f"{i}.hwp", "h", i, f"예산 문서 {i}", mtime=i + 1)
    with index.connection() as db:  # as an app before the listing left it
        for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='trigger'").fetchall():
            db.execute(f"DROP TRIGGER {name}")
        db.execute("DROP TABLE listing")
        db.execute("DROP TABLE document_terms")
        db.execute("DELETE FROM app_state")
        broken = "예산 문서 3\0 글자 끝"
        db.execute("UPDATE documents SET text=?, search_text=? WHERE path='3.hwp'", (broken, broken))
        db.execute("UPDATE document_fts SET body=? WHERE id=?", (broken, document_id("3.hwp")))
        db.execute("CREATE INDEX document_terms ON documents(name)")
    with pytest.raises(sqlite3.OperationalError):  # a start that fails half way leaves no half-made listing
        module.Index(tmp_path / "data")
    with index.connection() as db:
        assert not db.execute("SELECT name FROM sqlite_master WHERE name LIKE 'listing%'").fetchall()
        db.execute("DROP INDEX document_terms")
    index, stop = module.Index(tmp_path / "data"), threading.Event()
    found = lambda: [r["path"] for r in index.search("예산", sort="mtime", desc=True)["results"]]
    assert found() == [f"{i}.hwp" for i in range(6, -1, -1)]
    index.upsert("0.hwp", "h", 1, "바뀐 예산", mtime=9)  # changed and added before its turn
    index.upsert("7.hwp", "h", 1, "예산 새 문서", mtime=8)
    monkeypatch.setattr(module, "LISTING_BATCH", 3)
    index.fill_listing(stop)
    assert index.listed() and found() == ["0.hwp", "7.hwp", "6.hwp", "5.hwp", "4.hwp", "3.hwp", "2.hwp", "1.hwp"]
    assert [(r["path"], r["contexts"][0]) for r in index.search("끝")["results"]] == [("3.hwp", "예산 문서 3 글자 끝")]
    assert_listing_matches(index)
    with index.connection() as db:
        db.execute("UPDATE listing SET name='목록에만 있는 이름' WHERE path='7.hwp'")
    assert index.search("목록에만", content=False)["total"] == 1  # read from the listing, not from the documents


def test_the_running_app_fills_the_listing(storage):
    import threading

    class Stop(threading.Event):
        def wait(self, timeout=None):
            return super().wait(min(timeout, 0.01))
    app = create_app(Settings(storage.root, storage.data_dir, password_hash("virtual-password")))
    app.state.idle["stop"] = Stop()
    with TestClient(app):
        deadline = time.monotonic() + 10
        while not storage.index.listed() and time.monotonic() < deadline:
            time.sleep(0.01)
    assert storage.index.listed()


@pytest.mark.skipif(os.name == "nt", reason="Windows chmod only toggles the read-only bit")
def test_acl_mode_files_keep_the_inherited_permissions(tmp_path):
    source, target = tmp_path / "source", tmp_path / "target"
    source.write_bytes(b"a")
    target.write_bytes(b"b")
    os.chmod(source, 0o640)
    os.chmod(target, 0o600)
    Storage._copy_permissions(source, target, 0o100000)  # Synology ACL files report mode 000
    assert target.stat().st_mode & 0o777 == 0o600
    Storage._copy_permissions(source, target, source.stat().st_mode)
    assert target.stat().st_mode & 0o777 == 0o640


def test_slow_save_logs_its_stages(storage, monkeypatch, capsys):
    first = storage.save("doc.hwpx", hwpx(), report=REPORT)
    assert "slow save" not in capsys.readouterr().out
    checked_text = storage.checked_text
    monkeypatch.setattr(storage, "checked_text", lambda path: (time.sleep(2.1), checked_text(path))[1])
    storage.save("doc.hwpx", hwpx("수정"), first["hash"], REPORT)
    line = capsys.readouterr().out
    assert "slow save" in line and "parse" in line and "backup" in line and "index" in line


def test_invalid_save_creates_no_backup(storage):
    first = storage.save("doc.hwpx", hwpx(), report=REPORT)
    with pytest.raises(StorageError):
        storage.save("doc.hwpx", b"bad", first["hash"], REPORT)
    assert storage.versions(first["id"]) == []


def test_empty_pdf_upload_marks_ocr(storage):
    from pypdf import PdfWriter
    stream = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(100, 100)
    writer.write(stream)
    saved = storage.save("blank.pdf", stream.getvalue(), upload=True)
    record = storage.index.get(saved["id"])
    assert record["status"] == "empty" and "OCR" in record["error"]


def test_bad_upload_no_publication(storage):
    with pytest.raises(StorageError):
        storage.save("bad.hwpx", b"bad", upload=True)
    assert not (storage.root / "bad.hwpx").exists()
    assert not list(storage.root.glob(".docwork-*"))


def test_pdf_upload_search_read_and_edit_block(client):
    from pypdf import PdfWriter
    from pypdf.generic import DictionaryObject, NameObject, DecodedStreamObject
    writer = PdfWriter()
    page = writer.add_blank_page(300, 300)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"), NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject({NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})})
    contents = DecodedStreamObject()
    contents.set_data(b"BT /F1 12 Tf 20 20 Td (Synthetic policy research) Tj ET")
    page[NameObject("/Contents")] = contents
    stream = BytesIO()
    writer.write(stream)
    data = stream.getvalue()
    headers = login(client)
    response = client.post("/api/uploads?path=virtual.pdf", content=data, headers=headers)
    assert response.status_code == 200
    id = response.json()["id"]
    assert client.get("/api/search?q=policy%20research&content=true").json()["total"] == 1
    document = client.get(f"/api/documents/{id}/content")
    assert document.headers["content-type"] == "application/pdf"
    assert document.content == data
    assert client.put(f"/api/documents/{id}/content", content=data, headers={**headers, "If-Match": document.headers["etag"]}).status_code == 400


def test_api_restore_and_restart_persistence(storage, client):
    headers = login(client)
    first = storage.save("version.hwpx", hwpx("이전"), report=REPORT)
    second = storage.save("version.hwpx", hwpx("현재"), first["hash"], REPORT)
    version = client.get(f"/api/documents/{first['id']}/versions").json()[0]
    url = f"/api/documents/{first['id']}/versions/{version['id']}/restore"
    assert client.post(url, headers=headers).status_code == 428
    assert client.post(url, headers={**headers, "If-Match": '"' + first["hash"] + '"'}).status_code == 412
    assert client.post(url, headers={**headers, "If-Match": '"' + second["hash"] + '"'}).json()["saved"]
    reopened = Storage(storage.root, storage.data_dir)
    assert reopened.index.search("이전")["total"] == 1
    assert len(reopened.versions(first["id"])) == 2


def test_upload_normalizes_decomposed_hangul_name(storage):
    import unicodedata
    name = "가상 의견 설명자료 전주기 양성 사업 전략기획팀 제출버전 수정본 검토용 사본 최종.hwpx"
    decomposed = unicodedata.normalize("NFD", name)
    assert len(decomposed.encode()) > 255 >= len(name.encode())  # the NFD spelling alone exceeds the NAS limit
    saved = storage.save(decomposed, hwpx(), upload=True)
    assert saved["path"] == name and (storage.root / name).is_file()
    with pytest.raises(StorageError) as long_name:
        storage.save("가" * 86 + ".hwpx", hwpx(), upload=True)
    assert long_name.value.status == 400


def test_delete_backs_up_then_removes(storage, client):
    headers = login(client)
    saved = storage.save("gone.hwpx", hwpx("지울 본문"), report=REPORT)
    url = f"/api/documents/{saved['id']}"
    assert client.delete(url, headers=headers).status_code == 428
    assert client.delete(url, headers={**headers, "If-Match": '"' + "0" * 64 + '"'}).status_code == 412
    assert (storage.root / "gone.hwpx").is_file()
    result = client.delete(url, headers={**headers, "If-Match": '"' + saved["hash"] + '"'}).json()
    assert result["deleted"] and not (storage.root / "gone.hwpx").exists()
    assert storage.index.get(saved["id"]) is None and storage.index.search("지울")["total"] == 0
    backup = storage.data_dir / "versions" / saved["id"] / result["backup"] / "content.hwpx"
    assert backup.read_bytes() == hwpx("지울 본문")


def test_search_only_files_cannot_be_deleted(storage):
    # save() refuses xlsx·docx·txt… so a deleted one could never be restored from its backup.
    (storage.root / "notes.txt").write_bytes("검색 전용".encode())
    refresh(str(storage.root), str(storage.data_dir), "txt")
    with pytest.raises(StorageError) as refused:
        storage.delete(document_id("notes.txt"), sha256((storage.root / "notes.txt").read_bytes()).hexdigest())
    assert refused.value.status == 400 and (storage.root / "notes.txt").is_file()


def test_new_file_created_outside_during_save_is_a_conflict(storage, monkeypatch):
    real_link = os.link
    def external_creator(source, target):
        Path(target).write_bytes(b"external")  # an SMB client wins the name after the exists() check
        return real_link(source, target)
    monkeypatch.setattr(os, "link", external_creator)
    with pytest.raises(StorageError) as conflict:
        storage.save("race.hwpx", hwpx(), upload=True)
    assert conflict.value.status == 409
    assert (storage.root / "race.hwpx").read_bytes() == b"external"
    assert not list(storage.root.glob(".docwork-*"))


def test_deleted_document_backups_stay_listable_and_restorable(storage, client):
    headers = login(client)
    saved = storage.save("gone.hwpx", hwpx("지운 본문"), report=REPORT)
    client.delete(f"/api/documents/{saved['id']}", headers={**headers, "If-Match": '"' + saved["hash"] + '"'})
    versions = client.get(f"/api/documents/{saved['id']}/versions").json()
    assert [v["path"] for v in versions] == ["gone.hwpx"]
    base = f"/api/documents/{saved['id']}/versions/{versions[0]['id']}"
    assert client.get(base + "/content").content == hwpx("지운 본문")
    assert client.post(base + "/restore", headers=headers).status_code == 428
    restored = client.post(base + "/restore", headers={**headers, "If-None-Match": "*"}).json()
    assert restored["saved"] and (storage.root / "gone.hwpx").read_bytes() == hwpx("지운 본문")
    assert storage.index.search("지운")["total"] == 1
    # Create-only: a second restore without the current hash never overwrites the file now there.
    assert client.post(base + "/restore", headers={**headers, "If-None-Match": "*"}).status_code == 409
    assert client.get(f"/api/documents/{'0' * 64}/versions").status_code == 404
    assert client.get("/api/documents/abc/versions").status_code == 404


def test_an_unfinished_backup_does_not_hide_the_others(storage, client, monkeypatch):
    login(client)
    first = storage.save("a.hwpx", hwpx("첫 본문"), report=REPORT)
    write = Storage._write

    def full_disk(path, data):
        if path.name == "metadata.json":
            write(path, b"")
            raise OSError(errno.ENOSPC, "No space left on device")
        write(path, data)
    backups = storage.data_dir / "versions" / first["id"]
    with monkeypatch.context() as patch:
        patch.setattr(Storage, "_write", staticmethod(full_disk))
        with pytest.raises(OSError):
            storage.save("a.hwpx", hwpx("둘째 본문"), first["hash"], REPORT)
    assert list(backups.iterdir()) == []  # no copy that nothing would ever prune
    (backups / ("0" * 32)).mkdir()
    (backups / ("0" * 32) / "metadata.json").write_bytes(b"")  # the power went out during a save
    second = storage.save("a.hwpx", hwpx("둘째 본문"), first["hash"], REPORT)
    storage.delete(first["id"], second["hash"])
    versions = client.get(f"/api/documents/{first['id']}/versions")
    assert versions.status_code == 200 and [v["hash"] for v in versions.json()] == [second["hash"], first["hash"]]
    assert [item["path"] for item in client.get("/api/deleted-documents").json()["items"]] == ["a.hwpx"]


def test_deleted_documents_list_only_files_now_missing(storage, client):
    assert client.get("/api/deleted-documents").status_code == 401
    headers = login(client)
    (storage.root / "sub").mkdir()
    first = storage.save("sub/gone.hwpx", hwpx("첫 본문"), report=REPORT)
    saved = storage.save("sub/gone.hwpx", hwpx("둘째 본문"), first["hash"], REPORT)
    storage.save("kept.hwpx", hwpx("남은 본문"), report=REPORT)
    deleted = client.delete(f"/api/documents/{saved['id']}", headers={**headers, "If-Match": '"' + saved["hash"] + '"'}).json()
    (storage.root / "outside.hwpx").write_bytes(hwpx("앱 밖"))  # removed over SMB later: still has a backup
    outside = storage.save("outside.hwpx", hwpx("앱 밖 수정"), storage.read_path("outside.hwpx")[1], REPORT)
    (storage.root / "outside.hwpx").unlink()  # synthetic fixture only
    listed = client.get("/api/deleted-documents").json()
    assert listed["total"] == 2 and [item["path"] for item in listed["items"]] == ["outside.hwpx", "sub/gone.hwpx"]
    gone = listed["items"][1]
    # The newest backup is the one the delete made: it holds the content at deletion time.
    assert gone["id"] == saved["id"] and gone["version"] == deleted["backup"] and gone["name"] == "gone.hwpx"
    assert gone["size"] == len(hwpx("둘째 본문")) and gone["deleted_at"] > 0
    assert listed["items"][0]["id"] == outside["id"]
    deleted_size = len(hwpx("첫 본문")) + len(hwpx("둘째 본문")) + len(hwpx("앱 밖"))  # kept.hwpx has no backup yet
    assert listed["deleted_bytes"] == listed["backup_bytes"] == deleted_size


def test_deleted_documents_leave_the_list_once_the_file_is_back(storage, client):
    headers = login(client)
    for name in ["a.hwpx", "b.hwpx"]:
        saved = storage.save(name, hwpx(name), report=REPORT)
        client.delete(f"/api/documents/{saved['id']}", headers={**headers, "If-Match": '"' + saved["hash"] + '"'})
    item = next(i for i in client.get("/api/deleted-documents").json()["items"] if i["path"] == "a.hwpx")
    restored = client.post(f"/api/documents/{item['id']}/versions/{item['version']}/restore", headers={**headers, "If-None-Match": "*"})
    assert restored.status_code == 200
    (storage.root / "b.hwpx").write_bytes(hwpx("밖에서 다시 만듦"))  # recreated outside the app, not indexed yet
    listed = client.get("/api/deleted-documents").json()
    assert listed["total"] == 0 and listed["items"] == []
    # Backups of documents that are back still count in the total; none is a deleted document's any more.
    assert listed["deleted_bytes"] == 0 and listed["backup_bytes"] >= len(hwpx("a.hwpx")) + len(hwpx("b.hwpx"))


def test_deleted_pdf_restores_from_the_list(storage, client):
    # The list offers every deleted document; a PDF (upload only, never edited) must come back too.
    from pypdf import PdfWriter
    stream = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(100, 100)
    writer.write(stream)
    headers = login(client)
    saved = storage.save("scan.pdf", stream.getvalue(), upload=True)
    client.delete(f"/api/documents/{saved['id']}", headers={**headers, "If-Match": '"' + saved["hash"] + '"'})
    item = client.get("/api/deleted-documents").json()["items"][0]
    restored = client.post(f"/api/documents/{item['id']}/versions/{item['version']}/restore", headers={**headers, "If-None-Match": "*"})
    assert restored.status_code == 200, restored.text
    assert (storage.root / "scan.pdf").read_bytes() == stream.getvalue()


def test_deleted_document_restores_under_its_own_nfd_name(storage, client):
    import unicodedata
    headers = login(client)
    name = unicodedata.normalize("NFD", "한글 문서.hwpx")
    (storage.root / name).write_bytes(hwpx("자모 이름"))  # copied in over SMB, not through the normalizing upload
    refresh(str(storage.root), str(storage.data_dir), "nfd")
    id = document_id(name)
    current = storage.index.get(id)
    client.delete(f"/api/documents/{id}", headers={**headers, "If-Match": '"' + current["hash"] + '"'})
    version = client.get(f"/api/documents/{id}/versions").json()[0]
    restored = client.post(f"/api/documents/{id}/versions/{version['id']}/restore", headers={**headers, "If-None-Match": "*"}).json()
    assert restored["id"] == id and restored["path"] == name and (storage.root / name).is_file()


def encrypted_hwpx() -> bytes:
    stream = BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr("Contents/section0.xml", b"\x8f\x02enc")
        archive.writestr("META-INF/manifest.xml", "<m><encryption-data/></m>")
    return stream.getvalue()


def test_unreadable_document_and_deleted_folder_restore(storage, client):
    # 배포용·암호 문서도 지우거나 덮어쓸 수 있으므로 되살릴 수 있어야 한다. 그 사이 폴더가 없어졌으면 다시 만든다.
    headers = login(client)
    (storage.root / "sub").mkdir()
    locked = encrypted_hwpx()  # once: a ZIP holds the second it was made
    (storage.root / "sub/lock.hwpx").write_bytes(locked)
    refresh(str(storage.root), str(storage.data_dir), "enc")
    id = document_id("sub/lock.hwpx")
    etag = '"' + storage.index.get(id)["hash"] + '"'
    client.delete(f"/api/documents/{id}", headers={**headers, "If-Match": etag})
    (storage.root / "sub").rmdir()
    version = client.get(f"/api/documents/{id}/versions").json()[0]["id"]
    restored = client.post(f"/api/documents/{id}/versions/{version}/restore", headers={**headers, "If-None-Match": "*"})
    assert restored.status_code == 200, restored.text
    assert (storage.root / "sub/lock.hwpx").read_bytes() == locked
    assert storage.index.get(id)["status"] == "error" and "암호" in storage.index.get(id)["error"]
    with pytest.raises(StorageError):  # a new save still has to be readable
        storage.save("new.hwpx", locked, upload=True)
    for name in ("gone/.hidden.hwpx", "gone/a.exe"):  # a refused restore leaves no empty folder behind
        with pytest.raises(StorageError):
            storage.save(name, locked, restoring=True)
        assert not (storage.root / "gone").exists()


def test_password_original_is_not_overwritten_with_a_copy_without_it(storage, client):
    # #122: 편집기는 암호를 기억하지 않아 고친 문서를 암호 없이 내보낸다. 받아 주면 원본의 암호가 말없이 풀린다.
    headers = login(client)
    locked_hwp = (Path(__file__).parents[1] / "hwp-convert/verification/encrypted-header-fixture.hwp").read_bytes()
    for name, locked, report in (("lock.hwp", locked_hwp, {**REPORT, "outputFormat": "hwp"}),
                                 ("lock.hwpx", encrypted_hwpx(), REPORT)):
        (storage.root / name).write_bytes(locked)
        refresh(str(storage.root), str(storage.data_dir), name)
        id, etag = document_id(name), '"' + sha256(locked).hexdigest() + '"'
        response = client.put(f"/api/documents/{id}/content", content=hwpx("암호 없는 사본"),
                              headers={**headers, "If-Match": etag, "X-Export-Report": json.dumps(report)})
        assert response.status_code == 409 and "암호" in response.json()["detail"], response.text
        assert (storage.root / name).read_bytes() == locked and storage.versions(id) == []
    flag = locked_hwp.index(b"HWP Document File") + 36
    (storage.root / "plain.hwp").write_bytes(locked_hwp[:flag] + b"\x01" + locked_hwp[flag + 1:])  # 압축만, 암호 없음
    refresh(str(storage.root), str(storage.data_dir), "plain")
    response = client.put(f"/api/documents/{document_id('plain.hwp')}/content", content=hwpx("고침"),
                          headers={**headers, "If-Match": '"' + sha256((storage.root / "plain.hwp").read_bytes()).hexdigest() + '"',
                                   "X-Export-Report": json.dumps({**REPORT, "outputFormat": "hwp"})})
    assert response.status_code == 200, response.text
    # 사용자가 고른 이전 버전으로 되돌리기는 그대로 된다(지금 파일은 이전 버전으로 남는다).
    first = storage.save("plain.hwpx", hwpx("처음"), report=REPORT)
    storage.save("plain.hwpx", hwpx("둘째"), first["hash"], REPORT)
    (storage.root / "plain.hwpx").write_bytes(locked)  # 한/글에서 암호를 걸어 SMB로 덮음
    version = storage.versions(first["id"])[0]["id"]
    restored = client.post(f"/api/documents/{first['id']}/versions/{version}/restore",
                           headers={**headers, "If-Match": '"' + sha256(locked).hexdigest() + '"'})
    assert restored.status_code == 200, restored.text
    assert (storage.root / "plain.hwpx").read_bytes() == hwpx("처음")


def test_password_original_takes_a_copy_that_keeps_a_password(storage, client):
    # #122: 웹은 연 암호로 다시 잠근 사본을 보낸다. 본문은 못 읽어도 원본 자리에 받고, 지금 파일은 이전 버전으로 남긴다.
    headers = login(client)
    locked_hwp = (Path(__file__).parents[1] / "hwp-convert/verification/encrypted-header-fixture.hwp").read_bytes()
    for name, old, new, report in (("lock.hwp", locked_hwp, locked_hwp + b"\x00" * 512, {**REPORT, "outputFormat": "hwp"}),
                                   ("lock.hwpx", encrypted_hwpx(), encrypted_hwpx() + b"\x00", REPORT)):
        (storage.root / name).write_bytes(old)
        refresh(str(storage.root), str(storage.data_dir), name)
        id = document_id(name)
        response = client.put(f"/api/documents/{id}/content", content=new,
                              headers={**headers, "If-Match": '"' + sha256(old).hexdigest() + '"', "X-Export-Report": json.dumps(report)})
        assert response.status_code == 200 and response.json()["saved"], response.text
        assert (storage.root / name).read_bytes() == new and len(storage.versions(id)) == 1
        assert storage.index.get(id)["status"] == "error"  # 암호 문서는 색인 단계와 같이 본문 없음
        broken = client.put(f"/api/documents/{id}/content", content=b"PK\x03\x04broken",
                            headers={**headers, "If-Match": '"' + sha256(new).hexdigest() + '"', "X-Export-Report": json.dumps(report)})
        assert broken.status_code == 400 and (storage.root / name).read_bytes() == new, broken.text
    # 암호 사본은 암호가 걸린 원본에만 받는다.
    plain = hwpx("암호 없음")
    first = storage.save("open.hwpx", plain, report=REPORT)
    response = client.put(f"/api/documents/{first['id']}/content", content=encrypted_hwpx(),
                          headers={**headers, "If-Match": '"' + first["hash"] + '"', "X-Export-Report": json.dumps(REPORT)})
    assert response.status_code == 409 and "암호 사본" in response.json()["detail"], response.text
    assert (storage.root / "open.hwpx").read_bytes() == plain
    response = client.post("/api/documents?path=new.hwpx", content=encrypted_hwpx(),
                           headers={**headers, "X-Export-Report": json.dumps(REPORT)})
    assert response.status_code == 400 and not (storage.root / "new.hwpx").exists(), response.text


def test_slow_document_restores_into_the_idle_queue(storage, client, monkeypatch):
    headers = login(client)
    storage.save("slow.hwpx", hwpx("느린 본문"), report=REPORT)
    id = document_id("slow.hwpx")
    client.delete(f"/api/documents/{id}", headers={**headers, "If-Match": '"' + storage.index.get(id)["hash"] + '"'})
    version = client.get(f"/api/documents/{id}/versions").json()[0]["id"]

    def slow(path):
        raise StorageError("본문 확인 시간 초과", 422)
    monkeypatch.setattr(Storage, "checked_text", staticmethod(slow))
    assert client.post(f"/api/documents/{id}/versions/{version}/restore", headers={**headers, "If-None-Match": "*"}).status_code == 200
    assert storage.index.get(id)["status"] == "deferred"  # an "error" row would never be read again
    refresh(str(storage.root), str(storage.data_dir), "idle", deferred=True)
    assert storage.index.get(id)["status"] == "ready"


def test_save_refuses_a_folder_name_that_is_too_long(storage):
    with pytest.raises(StorageError):
        storage.save("가" * 100 + "/a.hwpx", hwpx("본문"), upload=True)


def test_save_keeps_the_spelling_of_an_nfd_folder(storage, monkeypatch):
    import unicodedata
    nfd = unicodedata.normalize("NFD", "한글폴더")
    (storage.root / nfd).mkdir()
    real = os.path.isdir

    def exact(path):  # the NAS file system tells the two spellings apart; macOS does not
        return real(path) and Path(path).name in os.listdir(Path(path).parent)
    monkeypatch.setattr("docanalyzer.web.storage.os.path.isdir", exact)
    saved = storage.save(f"{nfd}/" + unicodedata.normalize("NFD", "문서.hwpx"), hwpx("본문"), upload=True)
    assert saved["path"] == f"{nfd}/문서.hwpx"  # only the new name is composed
    (storage.root / "보통").mkdir()
    assert storage.save(unicodedata.normalize("NFD", "보통/나.hwpx"), hwpx("본문"), upload=True)["path"] == "보통/나.hwpx"


def test_request_size_limit(client, monkeypatch):
    import docanalyzer.web.app as web_app
    real_body = web_app.bounded_body
    async def small_body(request, limit=1024):
        return await real_body(request, limit)
    monkeypatch.setattr(web_app, "bounded_body", small_body)
    headers = login(client)
    assert client.post("/api/uploads?path=big.hwpx", content=b"x" * 1025, headers=headers).status_code == 413


def test_hwpx_archive_limit_is_413(storage, monkeypatch):
    # 업로드 검증(Storage.validate)은 파서와 같은 한도를 쓴다. 자식 프로세스 검증이라 직접 부른다.
    import docanalyzer.parsers.hwpx as hwpx_parser
    path = storage.root / "limit.hwpx"
    path.write_bytes(hwpx())
    monkeypatch.setattr(hwpx_parser, "MAX_ENTRIES", 0)  # 가상 문서 hwpx()는 항목 1개
    with pytest.raises(StorageError) as error:
        Storage.validate(path)
    assert error.value.status == 413 and "처리 한도" in str(error.value)


@pytest.mark.parametrize("path", ["../outside.hwpx", "/outside.hwpx", "a\\b.hwpx"])
def test_path_boundary(storage, path):
    with pytest.raises(StorageError):
        storage.save(path, hwpx(), report=REPORT)


def test_symlink_boundary(storage, tmp_path):
    target = tmp_path / "outside"
    target.mkdir()
    try:
        (storage.root / "link").symlink_to(target, target_is_directory=True)
    except OSError:
        pytest.skip("Windows symlink privilege unavailable")
    with pytest.raises(StorageError):
        storage.save("link/escape.hwpx", hwpx(), report=REPORT)


def test_auth_csrf_etag_and_conditional_save(client):
    assert client.get("/api/folders").status_code == 401
    assert client.get("/rhwp/index.html").status_code == 401
    assert client.post("/api/login", content="password=x").status_code == 415
    assert client.post("/api/login", json={"password": "x"}, headers={"Origin": "http://evil"}).status_code == 403
    headers = login(client)
    assert client.post("/api/uploads?path=new.hwpx", content=hwpx()).status_code == 403
    response = client.post("/api/documents?path=new.hwpx", content=hwpx(), headers={**headers, "X-Export-Report": json.dumps(REPORT)})
    assert response.status_code == 200
    id = response.json()["id"]
    read = client.get(f"/api/documents/{id}/content")
    etag = read.headers["etag"]
    assert etag == '"' + sha256(read.content).hexdigest() + '"'
    assert client.get(f"/api/documents/{id}/content", headers={"If-None-Match": etag}).status_code == 304
    assert client.put(f"/api/documents/{id}/content", content=hwpx(), headers=headers).status_code == 428
    response = client.put(f"/api/documents/{id}/content", content=hwpx("변경"), headers={**headers, "If-Match": etag, "X-Export-Report": json.dumps(REPORT)})
    assert response.json()["saved"]
    assert client.put(f"/api/documents/{id}/content", content=hwpx(), headers={**headers, "If-Match": etag, "X-Export-Report": json.dumps(REPORT)}).status_code == 412
    assert client.get("/api/folders?path=../outside").status_code == 403
    assert client.post("/api/logout", headers=headers).status_code == 200
    assert client.get(f"/api/documents/{id}/content").status_code == 401


def test_session_reports_running_refresh(client):
    headers = login(client)
    job = client.post("/api/index", headers=headers).json()["id"]
    assert client.get("/api/session").json()["job"] == job  # spawn startup keeps it alive here


def test_refresh_does_not_write_progress_per_file(storage, monkeypatch):
    import docanalyzer.web.index as index_module
    for number in range(5):
        (storage.root / f"{number}.hwpx").write_bytes(hwpx(f"본문 {number}"))
    refresh(str(storage.root), str(storage.data_dir), "first")
    states, set_job = [], index_module.Index.set_job
    monkeypatch.setattr(index_module.Index, "set_job",
                        lambda self, job, state, *rest: (states.append(state), set_job(self, job, state, *rest))[1])
    refresh(str(storage.root), str(storage.data_dir), "second")
    job = storage.index.job("second")
    assert job["state"] == "completed" and job["processed"] == 5 and job["skipped"] == 5
    assert states.count("running") <= 2  # the start and at most one timed write, not one per file


def hang(path):  # module level so the spawned parse worker can import it
    time.sleep(60)


def test_slow_and_large_files_wait_for_idle_queue(storage, monkeypatch):
    import docanalyzer.web.index as index_module
    (storage.root / "a.hwpx").write_bytes(hwpx("첫째"))
    (storage.root / "b.hwpx").write_bytes(hwpx("둘째"))
    refresh(str(storage.root), str(storage.data_dir), "job", timeout=1, parser=hang)
    job = storage.index.job("job")
    assert job["state"] == "completed" and job["deferred"] == 2 and job["processed"] == 2
    assert storage.index.get(document_id("a.hwpx"))["status"] == "deferred"
    refresh(str(storage.root), str(storage.data_dir), "again", timeout=1, parser=hang)
    assert storage.index.job("again")["skipped"] == 2  # unchanged queued files are not retried by the full pass
    (storage.root / "big.hwpx").write_bytes(hwpx("대용량"))
    monkeypatch.setattr(index_module, "LARGE_BYTES", 10)
    refresh(str(storage.root), str(storage.data_dir), "large")
    assert storage.index.job("large")["deferred"] == 1 and storage.index.get(document_id("big.hwpx"))["hash"] == ""
    refresh(str(storage.root), str(storage.data_dir), "idle", timeout=30, deferred=True)
    assert storage.index.job("idle")["updated"] == 3
    assert storage.index.search("대용량")["total"] == 1 and storage.index.search("첫째")["total"] == 1
    refresh(str(storage.root), str(storage.data_dir), "after")
    assert storage.index.job("after")["skipped"] == 3  # size and time match, so the large file is not queued again
    (storage.root / "big.hwpx").write_bytes(hwpx("대용량 바뀜"))
    storage.folder()  # listing must not overwrite the index basis (size·time) of the changed large file
    refresh(str(storage.root), str(storage.data_dir), "changed")
    assert storage.index.job("changed")["deferred"] == 1


def test_idle_queue_starts_only_when_idle(client, storage):
    storage.index.upsert("slow.hwpx", "", 0, "", "deferred", "대기")
    (storage.root / "slow.hwpx").write_bytes(hwpx("유휴 색인"))
    app = client.app
    assert app.state.idle_tick() == ""  # recent startup counts as activity
    app.state.idle["last"] = 0
    job = app.state.idle_tick()
    assert job and storage.index.job(job)["kind"] == "deferred"
    for _ in range(120):
        if storage.index.job(job)["state"] != "running":
            break
        time.sleep(0.5)
    assert storage.index.job(job)["state"] == "completed"
    assert storage.index.get(document_id("slow.hwpx"))["status"] == "ready"


def test_idle_queue_reads_files_a_folder_listing_found(client, storage):
    login(client)
    (storage.root / "new.hwpx").write_bytes(hwpx("낮에 넣은 파일"))  # copied in over SMB after the nightly pass
    client.get("/api/folders")
    assert storage.index.get(document_id("new.hwpx"))["status"] == "pending"
    client.app.state.idle["last"] = 0
    job = client.app.state.idle_tick()
    assert job
    for _ in range(120):
        if storage.index.job(job)["state"] != "running":
            break
        time.sleep(0.5)
    assert storage.index.job(job)["state"] == "completed"
    assert storage.index.get(document_id("new.hwpx"))["status"] == "ready"
    assert storage.index.search("낮에 넣은")["results"][0]["name"] == "new.hwpx"


def test_auto_index_window_parses_and_wraps_past_midnight():
    from datetime import datetime
    from docanalyzer.web.app import auto_index_window, window_start
    from docanalyzer.web.remote import KST
    assert (auto_index_window("02-06"), auto_index_window("22-04")) == ((2, 6), (22, 4))
    assert [auto_index_window(value) for value in ("off", "25-03", "3-3", "새벽")] == [None] * 4
    at = lambda day, hour, minute=0: datetime(2026, 12, day, hour, minute, tzinfo=KST)
    assert window_start((2, 6), at(12, 3, 30)) == at(12, 2) and window_start((2, 6), at(12, 6)) is None
    assert window_start((22, 4), at(12, 1)) == at(11, 22) and window_start((22, 4), at(12, 23)) == at(12, 22)
    assert window_start((22, 4), at(12, 12)) is None


def test_nightly_refresh_runs_once_inside_the_window(storage):
    from datetime import datetime
    from docanalyzer.web.remote import KST
    (storage.root / "a.hwpx").write_bytes(hwpx("밤 색인"))
    hour = datetime.now(KST).hour
    settings = Settings(storage.root, storage.data_dir, password_hash("virtual-password"),
                        auto_index_window=f"{hour:02d}-{(hour + 2) % 24:02d}")
    with TestClient(create_app(settings)) as client:
        app = client.app
        app.state.idle["last"] = 0
        storage.index.set_state("index.full", {"state": "failed", "started_at": time.time() - 60})
        assert app.state.idle_tick() == ""  # a pass started a minute ago is not tried again yet
        storage.index.set_state("index.full", {"state": "failed", "started_at": time.time() - 4000})
        job = app.state.idle_tick()
        assert job and app.state.idle["background"]
        for _ in range(120):
            if storage.index.job(job)["state"] != "running":
                break
            time.sleep(0.5)
        assert storage.index.get_state("index.full")["trigger"] == "scheduled"
        assert storage.index.get_state("index.completed")["trigger"] == "scheduled"
        assert storage.index.get(document_id("a.hwpx"))["status"] == "ready"
        assert app.state.idle_tick() == ""  # once a night
        login(client)
        assert client.get("/api/session").json()["auto_index"] == f"{hour}-{(hour + 2) % 24}"
    with TestClient(create_app(Settings(storage.root, storage.data_dir, password_hash("virtual-password")))) as client:
        storage.index.set_state("index.completed", {"finished_at": 0})
        client.app.state.idle["last"] = 0
        assert client.app.state.idle_tick() == ""  # off unless configured


def test_full_refresh_writes_summary_before_the_job_ends(storage, monkeypatch):
    # The nightly test polls the job and then reads index.completed; the job must end last.
    (storage.root / "a.hwpx").write_bytes(hwpx("본문"))
    calls = []
    set_job, set_state = Index.set_job, Index.set_state
    monkeypatch.setattr(Index, "set_job", lambda self, id, state, progress: (calls.append(state), set_job(self, id, state, progress))[1])
    monkeypatch.setattr(Index, "set_state", lambda self, key, value: (calls.append(key), set_state(self, key, value))[1])
    refresh(str(storage.root), str(storage.data_dir), "order")
    assert calls[-3:] == ["index.full", "index.completed", "completed"]


def test_resumed_hwp_migration_rereads_only_rows_not_read_yet(storage):
    storage.save("a.hwpx", hwpx("새 본문"), report=REPORT)
    storage.save("b.hwpx", hwpx("새 본문"), report=REPORT)
    storage.index.set_state("index.migration.2", {"started_at": 1000})
    with storage.index.connection() as db:
        db.execute("UPDATE documents SET text='옛 본문'")
        db.execute("UPDATE documents SET indexed_at=? WHERE path='a.hwpx'", (2000,))  # read by the cancelled pass
        db.execute("UPDATE documents SET indexed_at=? WHERE path='b.hwpx'", (500,))
        db.execute("PRAGMA user_version=0")
    refresh(str(storage.root), str(storage.data_dir), "resume")
    with storage.index.connection() as db:
        texts = dict(db.execute("SELECT path, text FROM documents").fetchall())
    assert texts == {"a.hwpx": "옛 본문", "b.hwpx": "새 본문"}  # before: a.hwpx was read again too


def test_index_summary_counts_reasons_and_lists_problems(storage, client):
    for name, status, error in [("a.hwpx", "ready", ""), ("b.hwpx", "ready", ""), ("c.pdf", "empty", "추출 본문 없음"),
                                ("d.hwp", "error", "배포용 HWP"), ("e.hwp", "error", "배포용 HWP"), ("f.hwp", "error", "암호"),
                                ("g.hwpx", "deferred", "대기")]:
        storage.index.upsert(name, "h", 1, "본문" if status == "ready" else "", status, error)
    storage.index.register("h.hwpx")  # listed in a folder but never read
    assert client.get("/api/index/summary").status_code == 401
    login(client)
    summary = client.get("/api/index/summary")  # not taken for a job id by GET /api/index/{job}
    assert summary.status_code == 200
    assert summary.json() == {"counts": {"ready": 2, "empty": 1, "error": 3, "deferred": 1, "pending": 1}, "total": 8,
                              "reasons": [{"error": "배포용 HWP", "count": 2}, {"error": "암호", "count": 1}], "last_full": None}
    problems = client.get("/api/index/problems").json()
    assert problems["total"] == 6
    assert [(item["path"], item["status"]) for item in problems["items"]][:2] == [("g.hwpx", "deferred"), ("c.pdf", "empty")]
    assert problems["items"][-1]["path"] == "h.hwpx" and {"id", "name", "error", "size", "mtime"} <= set(problems["items"][0])


def test_duplicates_group_documents_with_the_same_original(storage, client):
    for name, digest in [("b/copy.hwpx", "same"), ("a.hwpx", "same"), ("c.hwpx", "other"), ("d.pdf", "x"), ("e.pdf", "x")]:
        storage.index.upsert(name, digest, 1, "본문", "ready", "")
    storage.index.register("f.hwpx")  # never read: no hash, never a duplicate of another unread file
    storage.index.register("g.hwpx")
    assert client.get("/api/index/duplicates").status_code == 401
    login(client)
    data = client.get("/api/index/duplicates").json()  # not taken for a job id by GET /api/index/{job}
    assert data["groups"] == 2 and data["total"] == 4
    assert [item["path"] for item in data["items"]] == ["a.hwpx", "b/copy.hwpx", "d.pdf", "e.pdf"]
    assert {"id", "path", "name", "size", "mtime", "hash"} == set(data["items"][0])


def test_full_refresh_records_its_last_run(storage, monkeypatch):
    import threading
    (storage.root / "a.hwpx").write_bytes(hwpx())
    refresh(str(storage.root), str(storage.data_dir), "done")
    last = storage.index.get_state("index.full")
    assert last["state"] == "completed" and last["processed"] == 1 and last["finished_at"] >= last["started_at"] > 0
    refresh(str(storage.root), str(storage.data_dir), "queue", deferred=True)  # the idle queue is not a full refresh
    assert storage.index.get_state("index.full")["started_at"] == last["started_at"]
    stop = threading.Event()
    stop.set()
    refresh(str(storage.root), str(storage.data_dir), "stopped", cancel=stop)
    assert storage.index.get_state("index.full")["state"] == "cancelled"
    storage.index.set_state("index.full", {"state": "running", "started_at": 1})
    with TestClient(create_app(Settings(storage.root, storage.data_dir, password_hash("virtual-password")))) as client:
        login(client)
        assert client.get("/api/index/summary").json()["last_full"]["state"] == "interrupted"
        client.app.state.idle["last"] = 0
        client.get("/api/index/problems")
        assert client.app.state.idle["last"] == 0  # checking the index is not activity that holds back idle work


def test_rejected_requests_do_not_hold_back_idle_work(client):
    client.app.state.idle["last"] = 0
    assert client.get("/api/folders?path=.").status_code == 401
    assert client.get("/api/search?q=a", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.post("/api/login", json={"password": "wrong"}).status_code == 401
    assert client.app.state.idle["last"] == 0  # only requests that passed the checks pause the nightly refresh
    login(client)
    assert client.app.state.idle["last"] > 0


def test_signature_decides_format_and_errors_name_reason(storage):
    from pypdf import PdfWriter
    from docanalyzer.web.storage import validated_text
    cases = {
        "zip.hwp": hwpx("확장자만 다른 문서"),
        "xml.hwp": '<?xml version="1.0"?><HWPML><BODY><SECTION><P><TEXT><CHAR>가상 HWPML 본문</CHAR></TEXT></P></SECTION></BODY></HWPML>'.encode(),
    }
    for name, data in cases.items():
        (storage.root / name).write_bytes(data)
    assert "확장자만 다른 문서" in validated_text(storage.root / "zip.hwp")
    assert "가상 HWPML 본문" in validated_text(storage.root / "xml.hwp")
    writer = PdfWriter()
    writer.add_blank_page(100, 100)
    writer.encrypt("virtual-secret")
    stream = BytesIO()
    writer.write(stream)
    reasons = {"empty.pdf": (b"", "빈 파일"), "zero.hwp": (bytes(4096), "0으로 채워짐"),
               "old.hwp": (b"HWP Document File V3.00", "구버전"), "lock.pdf": (stream.getvalue(), "암호"),
               "odd.pdf": (b"GIF89a....", "47 49 46 38"), "bad.hwpx": (b"PK\x03\x04broken", "본문 해석 실패")}
    for name, (data, reason) in reasons.items():
        (storage.root / name).write_bytes(data)
        with pytest.raises(StorageError, match=reason):
            validated_text(storage.root / name)
    refresh(str(storage.root), str(storage.data_dir), "job")
    assert "0으로 채워짐" in storage.index.get(document_id("zero.hwp"))["error"]
    refresh(str(storage.root), str(storage.data_dir), "again")
    assert storage.index.job("again")["skipped"] == 8  # unchanged broken files are not parsed again


def test_synology_system_folders_hidden(storage):
    for name in ("#recycle", "@eaDir", "#snapshot"):
        (storage.root / name).mkdir()
        (storage.root / name / "old.hwpx").write_bytes(hwpx("삭제된 가상 자료"))
    storage.index.upsert("#recycle/old.hwpx", "x", 1, "삭제된 가상 자료")
    assert storage.folder()["folders"] == []
    with pytest.raises(StorageError):
        storage.folder("#recycle")
    refresh(str(storage.root), str(storage.data_dir), "job")
    assert storage.index.job("job")["processed"] == 0
    assert storage.index.search("삭제된")["total"] == 0


def test_search_offset_pages_every_path(storage):
    for number in range(5):
        storage.index.upsert(f"공통 문서 {number}.hwpx", "h", 1, f"가상 검색어 본문 {number}")
    cases = [dict(query="공통", content=False), dict(query="공통", content=False, regex=True), dict(query="검색어"),
             dict(query="검색어", path=True), dict(query="검색어", regex=True), dict(query="검색어", word=True)]
    for case in cases:
        pages = [storage.index.search(**case, offset=offset, limit=2) for offset in (0, 2, 4)]
        assert [len(page["results"]) for page in pages] == [2, 2, 1], case
        assert len({item["id"] for page in pages for item in page["results"]}) == 5
        assert [page["next_offset"] for page in pages] == [2, 4, None] and pages[0]["limited"] and not pages[2]["limited"]


def test_search_filters_by_extension_and_modified_date(storage, client):
    from datetime import datetime
    from docanalyzer.web.remote import KST
    day = lambda d, h=0, m=0: datetime(2026, 12, d, h, m, tzinfo=KST).timestamp()
    storage.index.upsert("문서a.hwp", "h", 1, "가상 본문", mtime=day(1) - 60)  # 11월 30일 23:59
    storage.index.upsert("문서b.hwpx", "h", 1, "가상 본문", mtime=day(1))
    storage.index.upsert("문서c.pdf", "h", 1, "가상 본문", mtime=day(31, 23, 59))
    storage.index.upsert("문서d.hwpx", "h", 1, "가상 본문")  # mtime never recorded
    storage.index.upsert("가상/문서e.hwp", "", 1, "", "error", "읽기 실패", mtime=day(2))  # matches on its path only
    login(client)
    names = lambda **params: sorted(item["name"] for item in client.get("/api/search", params={"q": "문서", **params}).json()["results"])
    assert names(ext="hwp") == ["문서a.hwp", "문서e.hwp"]  # .hwpx is not .hwp
    assert names(ext="hwp", limit=1) == ["문서a.hwp"]
    assert names(ext="hwpx,pdf") == ["문서b.hwpx", "문서c.pdf", "문서d.hwpx"]
    assert names(modified_from="2026-12-01") == ["문서b.hwpx", "문서c.pdf", "문서e.hwp"]
    assert names(modified_from="2026-12-01", modified_to="2026-12-31") == ["문서b.hwpx", "문서c.pdf", "문서e.hwp"]
    assert names(modified_to="2026-11-30") == ["문서a.hwp"]  # the unrecorded mtime is outside every range
    body = client.get("/api/search", params={"q": "가상", "content": "true", "path": "true", "ext": "hwp"}).json()
    assert sorted(item["name"] for item in body["results"]) == ["문서a.hwp", "문서e.hwp"]
    for bad in ({"ext": "doc"}, {"modified_from": "2026-13-01"}, {"modified_from": "2026-12-02", "modified_to": "2026-12-01"},
                {"offset": "-1"}, {"limit": "0"}, {"limit": "201"}):
        assert client.get("/api/search", params={"q": "문서", **bad}).status_code == 400, bad


def test_advanced_search_options(storage):
    (storage.root / "기획").mkdir()
    storage.index.upsert("기획/a.hwpx", "a", 30, "Plan 계획서 사업계획")
    storage.index.upsert("b.hwpx", "b", 20, "plan 계획 수립")
    storage.index.upsert("c.hwpx", "c", 10, "planning 자료")
    names = lambda result: sorted(r["name"] for r in result["results"])
    assert names(storage.index.search("Plan", case=True)) == ["a.hwpx"]
    assert names(storage.index.search("계획", word=True)) == ["b.hwpx"]
    assert names(storage.index.search("계획")) == ["a.hwpx", "b.hwpx"]
    assert names(storage.index.search(r"plan(ning)?\b", regex=True)) == ["a.hwpx", "b.hwpx", "c.hwpx"]
    assert names(storage.index.search(r"^plan\b", regex=True, case=True)) == ["b.hwpx"]
    with pytest.raises(ValueError):
        storage.index.search("(", regex=True)
    assert storage.index.search("기획")["total"] == 0
    assert names(storage.index.search("기획 계획", path=True)) == ["a.hwpx"]
    assert names(storage.index.search("기획", path=True, word=True)) == ["a.hwpx"]
    sized = storage.index.search("자료 계획 plan", path=False)
    assert sized["total"] == 0
    by_size = storage.index.search("pla", sort="size", desc=True)
    assert [r["name"] for r in by_size["results"]] == ["a.hwpx", "b.hwpx", "c.hwpx"]
    assert by_size["results"][0]["contexts"]


def test_folder_sort_and_api_errors(storage, client):
    login(client)
    (storage.root / "small.hwpx").write_bytes(hwpx("가"))
    (storage.root / "large.hwpx").write_bytes(hwpx("가" * 500))
    os.utime(storage.root / "small.hwpx", (1, 1))
    listing = client.get("/api/folders?sort=mtime").json()["documents"]
    assert [d["name"] for d in listing] == ["small.hwpx", "large.hwpx"] and listing[0]["mtime"] == 1
    assert [d["name"] for d in client.get("/api/folders?sort=name&desc=true").json()["documents"]] == ["small.hwpx", "large.hwpx"]
    assert client.get("/api/folders?sort=bad").status_code == 400
    assert client.get("/api/search?q=(&regex=true").status_code == 400
    assert client.get("/api/search?q=x&sort=bad").status_code == 400


def test_make_folder_inside_an_existing_one(storage, client):
    assert client.post("/api/folders?path=.&name=a").status_code == 401
    headers = login(client)
    import unicodedata
    made = client.post("/api/folders", params={"path": ".", "name": "새 폴더"}, headers=headers)
    assert made.status_code == 200 and made.json() == {"path": "새 폴더"} and (storage.root / "새 폴더").is_dir()
    decomposed = unicodedata.normalize("NFD", "보고")
    assert storage.make_folder("새 폴더", decomposed) == {"path": "새 폴더/보고"}  # the new name is stored NFC
    assert client.post("/api/folders", params={"path": ".", "name": "새 폴더"}, headers=headers).status_code == 409
    for name in ["", " ", ".hidden", "a.", "a ", "a/b", "a\\b", "a:b", 'a"b', "a?b", "#recycle", "@eaDir", "x" * 256,
                 "CON", "nul", "aux.txt", "Com1", "LPT9.a.b", "COM¹", "conin$"]:
        assert client.post("/api/folders", params={"path": ".", "name": name}, headers=headers).status_code in (400, 403), name
    for name in ["CONSOLE", "com10", "auxiliary"]:  # only the exact device names are reserved
        assert client.post("/api/folders", params={"path": "새 폴더", "name": name}, headers=headers).status_code == 200, name
    assert client.post("/api/folders?path=missing&name=a", headers=headers).status_code == 404
    assert client.post("/api/folders?path=..&name=a", headers=headers).status_code == 403
    (storage.root / ".private").mkdir()
    assert client.post("/api/folders?path=.private&name=a", headers=headers).status_code == 403
    assert sorted(p.name for p in storage.root.iterdir()) == [".private", "새 폴더"]


def test_whole_word_uses_body_and_keeps_raw_paths(storage):
    storage.index.upsert("a.hwpx", "a", 1, "ŞUBAT Plan 계획")
    storage.index.upsert("b.hwpx", "b", 1, "사업계획 PLANNING")
    names = lambda result: sorted(r["name"] for r in result["results"])
    assert names(storage.index.search("PLAN 계획", word=True)) == ["a.hwpx"]
    assert names(storage.index.search("şubat", word=True)) == ["a.hwpx"]
    assert names(storage.index.search("planning", word=True, path=True)) == ["b.hwpx"]
    assert names(storage.index.search("a", word=True, path=True)) == ["a.hwpx"]  # 'a.hwpx' path token
    # The original text column is not needed for case-insensitive whole-word search.
    with storage.index.connection() as db:
        db.execute("UPDATE documents SET text=''")
    assert names(storage.index.search("plan", word=True)) == ["a.hwpx"]


def test_backtracking_regex_stops_at_the_time_limit(storage, monkeypatch):
    import docanalyzer.web.index as index_module
    monkeypatch.setattr(index_module, "ADVANCED_TIMEOUT", 1)
    storage.index.upsert("slow.hwpx", "s", 10, "a" * 34 + "!")
    started = time.monotonic()
    with pytest.raises(TimeoutError):
        storage.index.search("(a|aa)+$", regex=True)
    assert time.monotonic() - started < 5


def test_mobile_static_rules():
    web = Path(__file__).parents[1] / "web"
    html = (web / "index.html").read_text(encoding="utf-8")
    css = (web / "src" / "style.css").read_text(encoding="utf-8")
    tags = []
    parser = HTMLParser()
    parser.handle_starttag = lambda tag, attrs: tags.append((tag, dict(attrs)))
    parser.feed(html)
    upload = next(attrs for tag, attrs in tags if tag == "input" and attrs.get("id") == "upload")
    assert "accept" not in upload  # iOS greys out .hwp/.hwpx when the picker filters by extension
    assert "multiple" in upload  # the picker takes several files like drag and drop does
    viewport = next(attrs for tag, attrs in tags if tag == "meta" and attrs.get("name") == "viewport")["content"]
    assert "user-scalable=no" not in viewport and "maximum-scale" not in viewport
    assert "@media(pointer:coarse){input,select,textarea{font-size:16px}" in css and "dvh" in css


def test_empty_hwpx_and_dot_entries(storage):
    saved = storage.save("empty.hwpx", hwpx(""), upload=True)
    assert storage.index.get(saved["id"])["status"] == "empty" and "OCR" not in storage.index.get(saved["id"])["error"]
    (storage.root / ".hidden").mkdir()
    (storage.root / ".hidden" / "inner.hwpx").write_bytes(hwpx("숨김 본문"))
    (storage.root / ".dot.hwpx").write_bytes(hwpx("숨김 본문"))
    (storage.root / "blank.hwpx").write_bytes(hwpx(""))
    listing = storage.folder()
    assert listing["folders"] == [] and [d["name"] for d in listing["documents"]] == ["blank.hwpx", "empty.hwpx"]
    for path in (".hidden/inner.hwpx", ".dot.hwpx"):
        storage.index.upsert(path, "old", 1, "숨김 본문", "deferred")
    with pytest.raises(StorageError):
        storage.folder(".hidden")
    refresh(str(storage.root), str(storage.data_dir), "dots-queued", deferred=True)
    assert storage.index.search("숨김")["total"] == 0
    # Only blank.hwpx, which the listing above registered as pending: the hidden rows were dropped, not read.
    assert storage.index.job("dots-queued")["processed"] == 1
    for path in (".hidden/inner.hwpx", ".dot.hwpx"):
        storage.index.upsert(path, "old", 1, "숨김 본문", "ready")
    refresh(str(storage.root), str(storage.data_dir), "dots")
    assert storage.index.search("숨김")["total"] == 0
    assert storage.index.get(document_id("blank.hwpx"))["error"] == ""


def test_personal_fonts_require_login_and_stay_inside_font_directory(storage):
    fonts = storage.data_dir / "hancom-fonts"
    fonts.mkdir(parents=True, exist_ok=True)
    (fonts / "manifest.json").write_text('{"revision":"test","faces":[]}')
    (fonts / "virtual.ttf").write_bytes(b"synthetic-font")
    private = storage.data_dir / "outside-test.txt"
    private.write_text("not-a-font")
    (fonts / "outside.ttf").symlink_to(private)
    with TestClient(create_app(Settings(storage.root, storage.data_dir, password_hash("virtual-password")))) as client:
        assert client.get("/hancom-fonts/manifest.json").status_code == 401
        assert client.get("/hancom-fonts/virtual.ttf").status_code == 401
        login(client)
        assert client.get("/hancom-fonts/manifest.json").json()["revision"] == "test"
        assert client.get("/hancom-fonts/virtual.ttf").content == b"synthetic-font"
        assert client.get("/hancom-fonts/outside.ttf").status_code == 404
        assert client.get("/hancom-fonts/%2e%2e/outside-test.txt").status_code == 404


def test_stale_index_failure_keeps_newer_save(tmp_path, monkeypatch):
    # A parse of the old version that fails after a newer save was indexed must not roll the index back.
    from docanalyzer.web import index as ix

    def hwpx(text):
        out = BytesIO()
        with zipfile.ZipFile(out, "w") as archive:
            archive.writestr("Contents/section0.xml", f"<root><p><t>{text}</t></p></root>")
        return out.getvalue()

    root = tmp_path / "documents"
    root.mkdir()
    storage = Storage(root, tmp_path / "storage")
    old, newer = hwpx("OLD_BODY"), hwpx("NEW_BODY")
    (root / "a.hwpx").write_bytes(old)

    class SaveWhileParsing:
        def __init__(self, *args):
            pass

        def text(self, path):
            assert storage.save("a.hwpx", newer, sha256(old).hexdigest(),
                                {"schemaVersion": 1, "outputFormat": "hwpx", "count": 0, "losses": []})["saved"]
            raise ix.ParseTimeout()

        def close(self):
            pass

    monkeypatch.setattr(ix, "TimedParser", SaveWhileParsing)
    refresh(str(root), str(tmp_path / "storage"), "job")
    row = storage.index.get(document_id("a.hwpx"))
    assert (row["status"], row["hash"]) == ("ready", sha256(newer).hexdigest())
    assert storage.index.search("NEW_BODY")["total"] == 1


def test_path_alias_saves_the_same_document(storage):
    first = storage.save("a.hwpx", hwpx("옛본문"), report=REPORT)
    second = storage.save("./a.hwpx", hwpx("새본문"), first["hash"], REPORT)
    assert second["id"] == first["id"] and second["path"] == "a.hwpx"
    assert storage.index.search("옛본문")["total"] == 0 and storage.index.search("새본문")["total"] == 1
    assert len(storage.versions(first["id"])) == 1


def test_save_parse_timeout_is_an_error_without_lock(storage, monkeypatch):
    import docanalyzer.web.storage as storage_module
    monkeypatch.setattr(storage_module, "validated_text", hang)
    monkeypatch.setattr(storage_module, "PARSE_TIMEOUT", 1)
    with pytest.raises(StorageError) as error:
        storage.save("slow.hwpx", hwpx(), report=REPORT)
    assert error.value.status == 422 and not (storage.root / "slow.hwpx").exists()
    assert not list(storage.root.glob(".docwork-*"))


def test_worker_storage_error_keeps_status():
    import pickle
    assert pickle.loads(pickle.dumps(StorageError("x", 413))).status == 413


def test_encrypted_hwpx_upload_names_the_cause(storage):
    # 본문 해석 실패가 아니라 암호·배포용으로 알린다(배포용 HWP는 기존 FileHeader 검사가 같은 안내를 한다).
    path = storage.root / "dist.hwpx"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("Contents/section0.xml", b"\x8f\x02encrypted")
        zf.writestr("META-INF/manifest.xml", "<m><encryption-data/></m>")
    with pytest.raises(StorageError) as error:
        Storage.validate(path)
    assert "암호·배포용 HWPX" in str(error.value)


def test_unchanged_files_are_skipped_without_reading(storage, monkeypatch):
    (storage.root / "a.hwpx").write_bytes(hwpx())
    refresh(str(storage.root), str(storage.data_dir), "first")
    reads = []
    original = Storage.hash_path
    monkeypatch.setattr(Storage, "hash_path", lambda self, *args, **kwargs: reads.append(args) or original(self, *args, **kwargs))
    refresh(str(storage.root), str(storage.data_dir), "second")
    assert storage.index.job("second")["skipped"] == 1 and not reads
    # A row that was never read (no hash) is retried even when size and time match.
    with storage.index.connection() as db:
        db.execute("UPDATE documents SET hash='', status='error'")
    refresh(str(storage.root), str(storage.data_dir), "third")
    assert storage.index.job("third")["updated"] == 1 and reads


def test_hash_path_matches_read_path_and_keeps_the_limit(storage):
    (storage.root / "a.hwpx").write_bytes(hwpx())
    data, digest = storage.read_path("a.hwpx")
    assert storage.hash_path("a.hwpx") == (len(data), digest)
    with pytest.raises(StorageError) as error:
        storage.hash_path("a.hwpx", limit=10)
    assert error.value.status == 413


def test_folder_listing_uses_one_connection_and_fills_only_new_rows(storage, monkeypatch):
    for name in ["a.hwpx", "b.hwpx", "c.hwpx"]:
        (storage.root / name).write_bytes(hwpx())
    opened = []
    original = type(storage.index).connection
    monkeypatch.setattr(type(storage.index), "connection", lambda self: opened.append(1) or original(self))
    assert len(storage.folder(".")["documents"]) == 3 and len(opened) == 1
    with storage.index.connection() as db:
        before = db.execute("SELECT total_changes()").fetchone()[0]
        for name in ["a.hwpx", "b.hwpx", "c.hwpx"]:
            assert storage.index.register(name, 1, 1.0, db=db)["size"] != 1  # a filled row keeps its values
        assert db.execute("SELECT total_changes()").fetchone()[0] == before


def test_startup_drops_finished_jobs_and_old_law_searches(storage):
    storage.index.set_job("done", "completed", {})
    storage.index.set_job("live", "running", {})
    with storage.index.connection() as db:
        db.executemany("INSERT INTO law_cache VALUES(?,?,?)", [
            ("lawSearch.do?old", time.time() - 31 * 86400, "{}"), ("lawSearch.do?new", time.time(), "{}"),
            ("lawService.do?text", time.time() - 400 * 86400, "{}")])
    with TestClient(create_app(Settings(storage.root, storage.data_dir, password_hash("x")))):
        pass
    assert storage.index.job("done") is None and storage.index.job("live")["state"] == "interrupted"
    with storage.index.connection() as db:
        assert [row[0] for row in db.execute("SELECT key FROM law_cache ORDER BY key")] == ["lawSearch.do?new", "lawService.do?text"]


def test_backups_keep_only_the_newest(storage, monkeypatch):
    import docanalyzer.web.storage as module

    monkeypatch.setattr(module, "KEEP_VERSIONS", 2)
    times = iter(range(1, 10))
    monkeypatch.setattr(module.time, "time", lambda: float(next(times)))
    ids = [storage._backup("a.hwp", b"v%d" % n, "h") for n in range(4)]
    kept = sorted(p.name for p in (storage.data_dir / "versions" / module.document_id("a.hwp")).iterdir())
    assert kept == sorted(ids[2:])


def test_old_index_rereads_hwp_on_the_next_refresh_and_not_at_startup(storage):
    # Startup must not rewrite document rows: on the NAS (25,017 HWP rows, 128 MiB /tmp) that UPDATE filled /tmp with
    # SQLite's journal, the app did not start and the 2026-12-08 deploy rolled back.
    storage.save("a.hwpx", hwpx("새 본문"), report=REPORT)
    with storage.index.connection() as db:
        db.execute("UPDATE documents SET text='옛 본문'")
        db.execute("PRAGMA user_version=0")
        before = [tuple(r) for r in db.execute("SELECT hash, size FROM documents")]
    Index(storage.data_dir)
    with storage.index.connection() as db:
        assert [tuple(r) for r in db.execute("SELECT hash, size FROM documents")] == before
    refresh(str(storage.root), str(storage.data_dir), "reread")
    with storage.index.connection() as db:
        assert db.execute("SELECT text FROM documents").fetchone()[0] == "새 본문"
        assert db.execute("PRAGMA user_version").fetchone()[0] == 2


def test_version_1_index_rereads_only_office_files(storage):
    for name in ("a.hwpx", "b.docx"):
        (storage.root / name).write_bytes(hwpx("새 본문"))
        storage.index.register(name, 1, 1)
    refresh(str(storage.root), str(storage.data_dir), "first")
    with storage.index.connection() as db:
        db.execute("UPDATE documents SET error='옛 규칙'")
        db.execute("PRAGMA user_version=1")
    storage.index.set_state("index.migration.2", None)
    refresh(str(storage.root), str(storage.data_dir), "second")
    with storage.index.connection() as db:
        left = [row[0] for row in db.execute("SELECT path FROM documents WHERE error='옛 규칙'")]
        assert left == ["a.hwpx"] and db.execute("PRAGMA user_version").fetchone()[0] == 2


def test_empty_library_keeps_the_index(storage):
    for name in ("a.hwpx", "b.hwpx"):
        (storage.root / name).write_bytes(hwpx("본문"))
    refresh(str(storage.root), str(storage.data_dir), "full")
    away = storage.root.with_name("unmounted")
    storage.root.rename(away)
    (storage.root / "@eaDir").mkdir(parents=True)  # a system folder left at the mount point is not a library
    refresh(str(storage.root), str(storage.data_dir), "empty")
    job = storage.index.job("empty")
    assert job["state"] == "failed" and "비어 있어" in job["message"]
    assert storage.index.summary()["counts"] == {"ready": 2}
    assert storage.index.summary()["last_full"]["message"] == job["message"]


def test_library_emptied_on_purpose_is_cleared_after_making_a_folder(storage):
    (storage.root / "a.hwpx").write_bytes(hwpx("본문"))
    refresh(str(storage.root), str(storage.data_dir), "full")
    (storage.root / "a.hwpx").unlink()
    refresh(str(storage.root), str(storage.data_dir), "empty")
    assert "모두 지운 것이면 새 폴더를 하나 만든 뒤" in storage.index.job("empty")["message"]
    (storage.root / "새 폴더").mkdir()  # what the message tells the user to do
    refresh(str(storage.root), str(storage.data_dir), "again")
    assert storage.index.job("again")["state"] == "completed" and storage.index.summary()["counts"] == {}


def test_unreadable_folder_is_named_and_only_its_rows_are_kept(storage, monkeypatch):
    (storage.root / "locked").mkdir()
    for name in ("a.hwpx", "gone.hwpx", "locked/x.hwpx"):
        (storage.root / name).write_bytes(hwpx("본문"))
    refresh(str(storage.root), str(storage.data_dir), "full")
    (storage.root / "gone.hwpx").unlink()
    real_walk = os.walk

    def walk(top, onerror=None, **kwargs):
        onerror(PermissionError(13, "denied", str(storage.root / "locked")))
        for directory, dirs, files in real_walk(top, **kwargs):
            dirs[:] = [name for name in dirs if name != "locked"]
            yield directory, dirs, files
    monkeypatch.setattr("docanalyzer.web.index.os.walk", walk)
    refresh(str(storage.root), str(storage.data_dir), "partial")
    with storage.index.connection() as db:
        assert {row[0] for row in db.execute("SELECT path FROM documents")} == {"a.hwpx", "locked/x.hwpx"}
    last = storage.index.summary()["last_full"]
    assert last["unreadable"] == ["locked"] and last["unreadable_count"] == 1 and last["errors"] == 1


def test_file_name_that_is_not_utf8_is_reported_and_skipped(storage, monkeypatch):
    # Old CP949 names exist on the NAS (Linux keeps any bytes); macOS cannot create one, so the listing is faked.
    for name in ("a.hwpx", "z.hwpx"):
        (storage.root / name).write_bytes(hwpx("본문"))
    bad = "b\udcb0\udca1.hwpx"
    real_walk, real_iterdir, real_link = os.walk, Path.iterdir, Path.is_symlink
    monkeypatch.setattr("docanalyzer.web.index.os.walk",
                        lambda *args, **kwargs: ((d, dirs, [*files, bad]) for d, dirs, files in real_walk(*args, **kwargs)))
    monkeypatch.setattr(Path, "is_symlink", lambda self: False if self.name == bad else real_link(self))
    monkeypatch.setattr(Path, "iterdir", lambda self: iter([*real_iterdir(self), self / bad]))
    refresh(str(storage.root), str(storage.data_dir), "names")
    assert storage.index.job("names")["state"] == "completed"
    assert storage.index.summary()["counts"] == {"ready": 2} and storage.index.summary()["last_full"]["unreadable"] == ["b\ufffd\ufffd.hwpx"]
    assert [item["name"] for item in storage.folder()["documents"]] == ["a.hwpx", "z.hwpx"]


def test_old_index_stays_pending_after_unreadable_folder(storage, monkeypatch):
    storage.save("a.hwpx", hwpx("본문"), report=REPORT)
    with storage.index.connection() as db:
        db.execute("PRAGMA user_version=0")
    real_walk = os.walk
    def walk(top, **kwargs):
        kwargs["onerror"](PermissionError("unreadable"))
        yield from real_walk(top, **kwargs)
    monkeypatch.setattr("docanalyzer.web.index.os.walk", walk)
    refresh(str(storage.root), str(storage.data_dir), "partial")
    with storage.index.connection() as db:
        assert db.execute("PRAGMA user_version").fetchone()[0] == 0  # files in the skipped folder still need the re-read


@pytest.mark.parametrize("version, status", [(0, "deferred"), (1, "ready")])
def test_old_index_queues_unchanged_large_hwp_for_reread(storage, monkeypatch, version, status):
    import docanalyzer.web.index as index_module

    storage.save("big.hwpx", hwpx("본문"), report=REPORT)
    path = storage.root / "big.hwpx"
    with storage.index.connection() as db:
        db.execute("UPDATE documents SET size=?, mtime=?", (path.stat().st_size, path.stat().st_mtime))
        db.execute(f"PRAGMA user_version={version}")
    monkeypatch.setattr(index_module, "LARGE_BYTES", 10)
    refresh(str(storage.root), str(storage.data_dir), "large")
    assert storage.index.get(document_id("big.hwpx"))["status"] == status


READ_TOKEN = "virtual-read-token"


@pytest.fixture
def token_app(storage):
    return create_app(Settings(storage.root, storage.data_dir, password_hash("virtual-password"),
                               read_token_hash=sha256(READ_TOKEN.encode()).hexdigest(), read_token_allow="203.0.113.7/32"))


def bearer(token=READ_TOKEN):
    return {"Authorization": "Bearer " + token}


def test_read_token_searches_and_reads_text_in_slices(storage, token_app):
    (storage.root / "a.hwpx").write_bytes(b"x")
    storage.index.upsert("a.hwpx", "h", 1, "가나다라마바사")
    id = document_id("a.hwpx")
    with TestClient(token_app, client=("203.0.113.7", 50000)) as client:
        body = client.get("/api/search", params={"q": "가나", "content": "true"}, headers=bearer()).json()
        assert [item["id"] for item in body["results"]] == [id]
        first = client.get(f"/api/documents/{id}/text", params={"limit": 5}, headers=bearer()).json()
        assert (first["text"], first["total_chars"], first["next_offset"], first["path"]) == ("가나다라마", 7, 5, "a.hwpx")
        rest = client.get(f"/api/documents/{id}/text", params={"offset": 5}, headers=bearer()).json()
        assert (rest["text"], rest["offset"], rest["next_offset"]) == ("바사", 5, None)


def test_read_token_allows_only_two_get_paths_from_one_address(storage, token_app):
    (storage.root / "a.hwpx").write_bytes(hwpx())
    storage.index.upsert("a.hwpx", "h", 1, "본문")
    id = document_id("a.hwpx")
    with TestClient(token_app, client=("203.0.113.7", 50000)) as client:
        headers = login(client)  # a valid session cookie must not carry a token request through
        for wrong in (bearer("wrong"), {"Authorization": "Basic " + READ_TOKEN}, {"Authorization": "Bearer "}):
            assert client.get("/api/search?q=a", headers=wrong).status_code == 401
        for path in (f"/api/documents/{id}/content", "/api/folders", "/api/session", f"/api/documents/{id}/versions", "/api/search/"):
            assert client.get(path, headers=bearer()).status_code == 401, path
        for method, path in (("POST", "/api/documents?path=b.hwpx"), ("POST", "/api/uploads?path=b.hwpx"),
                             ("PUT", f"/api/documents/{id}/content"), ("DELETE", f"/api/documents/{id}"),
                             ("POST", "/api/index"), ("HEAD", "/api/search?q=a")):
            assert client.request(method, path, headers={**headers, **bearer()}, content=b"x").status_code == 401, path
        assert sorted(p.name for p in storage.root.iterdir()) == ["a.hwpx"] and storage.index.get(id)["text"] == "본문"
        client.cookies.clear()
        assert client.get(f"/api/search?q=a&token={READ_TOKEN}").status_code == 401
    for address in ("203.0.113.8", "testclient"):
        with TestClient(token_app, client=(address, 50000)) as other:
            assert other.get("/api/search?q=a", headers=bearer()).status_code == 401, address


def test_read_token_is_off_without_settings_and_text_errors(storage, client):
    assert client.get("/api/search?q=a", headers=bearer()).status_code == 401
    headers = login(client)
    assert client.get("/api/search?q=a", headers=bearer()).status_code == 200  # PR #52: a proxy's own Authorization ended the session
    (storage.root / "gone.hwpx").write_bytes(b"x")
    storage.index.upsert("gone.hwpx", "h", 1, "본문")
    storage.index.upsert("bad.hwpx", "", 1, "", "error", "읽기 실패")
    (storage.root / "bad.hwpx").write_bytes(b"x")
    bad = client.get(f"/api/documents/{document_id('bad.hwpx')}/text").json()
    assert (bad["text"], bad["error"], bad["status"]) == ("", "읽기 실패", "error")
    (storage.root / "gone.hwpx").unlink()  # synthetic fixture only
    assert client.get(f"/api/documents/{document_id('gone.hwpx')}/text").status_code == 404
    assert client.get(f"/api/documents/{'0' * 64}/text").status_code == 404
    for params in ({"limit": 0}, {"limit": 20001}, {"offset": -1}, {"offset": 2**63}):
        assert client.get(f"/api/documents/{document_id('bad.hwpx')}/text", params=params).status_code == 400, params
    assert client.get("/api/documents/xyz/text").status_code == 400


@pytest.mark.parametrize("hash, allow", [("a" * 64, ""), ("", "10.0.0.1/32"), ("xyz", "10.0.0.1/32"), ("a" * 64, "10.0.0.1/8")])
def test_read_token_settings_are_checked_at_start(storage, hash, allow):
    with pytest.raises(ValueError):
        create_app(Settings(storage.root, storage.data_dir, password_hash("x"), read_token_hash=hash, read_token_allow=allow))


def test_format_filter_offers_every_indexed_format():
    page = (Path(__file__).parents[1] / "web/index.html").read_text(encoding="utf-8")
    options = re.search(r'<select id="filter-ext".*?</select>', page)[0]
    assert {"." + value for value in re.findall(r'value="(\w+)"', options)} == set(supported_extensions())


def test_search_only_formats_are_indexed_listed_but_not_saved(storage, client):
    with zipfile.ZipFile(storage.root / "인력.docx", "w") as archive:
        archive.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                                              '<w:body><w:p><w:r><w:t>가상 인력 현황</w:t></w:r></w:p></w:body></w:document>')
    (storage.root / "메모.md").write_text("# 가상 인력 메모", encoding="utf-8")
    refresh(str(storage.root), str(storage.data_dir), "office")
    headers = login(client)
    found = lambda **params: sorted(r["name"] for r in client.get("/api/search", params={"q": "인력", "content": "true", **params}).json()["results"])
    assert found() == ["메모.md", "인력.docx"] and found(ext="docx") == ["인력.docx"]
    assert sorted(d["name"] for d in client.get("/api/folders").json()["documents"]) == ["메모.md", "인력.docx"]
    for path in ("/api/uploads?path=새.docx", "/api/documents?path=새.md"):
        assert client.post(path, headers=headers, content=b"x").status_code == 400, path


def test_delete_refuses_when_file_changes_after_backup(storage, monkeypatch):
    first = hwpx("초본")
    path = storage.root / "race.hwpx"
    path.write_bytes(first)
    digest = storage.read_path("race.hwpx")[1]
    doc_id = storage.index.register("race.hwpx")["id"]
    orig_backup = storage._backup
    updated = hwpx("외부수정본")

    def race_backup(relative, data, current):
        ver = orig_backup(relative, data, current)
        path.write_bytes(updated)
        return ver

    monkeypatch.setattr(storage, "_backup", race_backup)
    with pytest.raises(StorageError) as err:
        storage.delete(doc_id, digest)
    assert err.value.status == 412
    assert path.read_bytes() == updated


def test_identical_save_does_not_add_backup_or_prune_history(storage):
    v1, v2 = hwpx("버전1"), hwpx("버전2")
    path = storage.root / "same.hwpx"
    path.write_bytes(v1)
    h1 = storage.read_path("same.hwpx")[1]
    doc_id = storage.index.register("same.hwpx")["id"]
    h2 = storage.save("same.hwpx", v2, h1, report=REPORT)["hash"]
    before = storage.versions(doc_id)
    assert len(before) == 1 and before[0]["hash"] == h1
    for _ in range(22):
        assert storage.save("same.hwpx", v2, h2, report=REPORT)["hash"] == h2
    after = storage.versions(doc_id)
    assert len(after) == 1 and after[0]["hash"] == h1


def test_whole_word_search_matches_symbol_bounded_terms(storage):
    storage.index.upsert("doc.hwpx", "h1", 10, "계약 (주)한컴 C++ 제1조(목적) 100% [별표1] 끝")
    storage.index.upsert("noise.hwpx", "h2", 10, "AC++ 2100% 국제1조(목적)")
    storage.index.upsert("(주)보고서 100%.hwpx", "h3", 10, "본문")
    for term in ("(주)", "C++", "제1조(목적)", "100%", "[별표1]"):
        hits = [r["path"] for r in storage.index.search(term, word=True)["results"]]
        assert hits == ["doc.hwpx"], (term, hits)
    for term in ("(주)", "100%"):
        hits = [r["path"] for r in storage.index.search(term, word=True, content=False)["results"]]
        assert hits == ["(주)보고서 100%.hwpx"], (term, hits)


def test_refresh_survives_unsearchable_directory_without_dropping_its_rows(storage):
    if os.name == "nt" or os.geteuid() == 0:
        pytest.skip("POSIX non-root chmod test")
    (storage.root / "ok.txt").write_text("정상 문서", encoding="utf-8")
    locked = storage.root / "locked"
    locked.mkdir()
    (locked / "secret.txt").write_text("보호 문서", encoding="utf-8")
    sub = locked / "sub"
    sub.mkdir()
    (sub / "nested.txt").write_text("하위 보호 문서", encoding="utf-8")
    refresh(str(storage.root), str(storage.data_dir), "init")
    locked.chmod(0o444)  # listable (r), not searchable (no x): os.walk lists secret.txt and sub
    try:
        (storage.root / "after.txt").write_text("이후 문서", encoding="utf-8")
        refresh(str(storage.root), str(storage.data_dir), "after")
        job = storage.index.job("after")
        assert job["state"] == "completed"
        assert storage.index.get(document_id("after.txt"))["status"] == "ready"
        assert storage.index.get(document_id("locked/secret.txt")) is not None
        assert storage.index.get(document_id("locked/sub/nested.txt")) is not None
        assert "locked" in job.get("unreadable", [])
    finally:
        locked.chmod(0o755)


def test_refresh_updates_mtime_when_content_is_unchanged(storage, monkeypatch):
    doc = storage.root / "touch.txt"
    doc.write_text("동일 내용", encoding="utf-8")
    os.utime(doc, (1_700_000_000, 1_700_000_000))
    refresh(str(storage.root), str(storage.data_dir), "first")
    os.utime(doc, (1_710_000_000, 1_710_000_000))
    refresh(str(storage.root), str(storage.data_dir), "second")
    row = storage.index.get(document_id("touch.txt"))
    assert row["mtime"] == pytest.approx(1_710_000_000, abs=1)
    assert len(storage.index.search("동일", mtime_from=1_705_000_000)["results"]) == 1
    calls = []
    orig_hash = Storage.hash_path

    def spy_hash(self, relative, *args, **kwargs):
        calls.append(relative)
        return orig_hash(self, relative, *args, **kwargs)

    monkeypatch.setattr(Storage, "hash_path", spy_hash)
    refresh(str(storage.root), str(storage.data_dir), "third")
    assert calls == []


def test_text_slice_reads_past_nul_in_new_and_legacy_rows(storage):
    storage.index.upsert("new.txt", "h1", 10, "앞\0뒤끝")
    new_slice = storage.index.text_slice(document_id("new.txt"), 0, 100)
    assert (new_slice["text"], new_slice["total"]) == ("앞뒤끝", 3)
    legacy_id = document_id("legacy.txt")
    with storage.index.connection() as db:
        db.execute("INSERT INTO documents(id,path,name,status,text) VALUES(?,?,?,?,?)",
                   (legacy_id, "legacy.txt", "legacy.txt", "ready", "옛\0뒷글"))
    legacy_slice = storage.index.text_slice(legacy_id, 1, 2)
    assert (legacy_slice["text"], legacy_slice["total"]) == ("뒷글", 3)
