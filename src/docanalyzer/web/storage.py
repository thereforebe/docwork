from hashlib import sha256
from io import BytesIO
from pathlib import Path, PurePosixPath
from uuid import uuid4
import json
import os
import re
import shutil
import stat
import time
import unicodedata
import zipfile

import olefile

from ..parsers.base import EncryptedDocumentError, ParsedDocument, ParseError
from ..parsers.hwp import parse_hwp
from ..parsers.hwpx import ArchiveLimitError, parse_hwpx
from ..parsers.pdf import parse_pdf
from ..parsers.registry import DOCUMENT_EXTENSIONS, parse_document, supported_extensions
import xml.etree.ElementTree as ET

from .index import DEFERRED_NOTE, EMPTY_PDF_NOTE, Index, MAX_BYTES, PARSE_TIMEOUT, SKIP_DIRS, ParseTimeout, TimedParser, document_id, storable


# Backups kept per document (each is a full copy).
KEEP_VERSIONS = 20

class StorageError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status

    def __reduce__(self):  # keeps the status when raised in the parse worker
        return StorageError, (str(self), self.status)


def validated_text(path: str) -> str:
    """Parse-worker entry point; must stay importable at module level."""
    return Storage.validate(Path(path)).text


class Storage:
    def __init__(self, root: Path, data_dir: Path):
        self.root = root.resolve(strict=True)
        self.data_dir = data_dir.resolve()
        if not self.root.is_dir() or self.data_dir == self.root or self.data_dir.is_relative_to(self.root):
            raise ValueError("문서 폴더와 서버 데이터 폴더는 분리해야 합니다")
        self.index = Index(self.data_dir)

    def resolve(self, relative: str, directory: bool = False) -> Path:
        if "\\" in relative or "\x00" in relative or any(ord(c) < 32 for c in relative):
            raise StorageError("허용하지 않는 경로입니다")
        parts = PurePosixPath(relative)
        if parts.is_absolute() or ".." in parts.parts:
            raise StorageError("문서 폴더 밖의 경로입니다", 403)
        candidate = self.root
        for part in parts.parts:
            if part in SKIP_DIRS:
                raise StorageError("시스템 폴더는 사용할 수 없습니다", 403)
            # Check before touching the disk: Linux lstat raises ENAMETOOLONG on longer names.
            if len(part.encode("utf-8")) > 255:
                raise StorageError("파일 이름이 너무 깁니다(UTF-8 255바이트까지)")
            candidate = candidate / part
            if candidate.is_symlink():
                raise StorageError("심볼릭 링크는 사용할 수 없습니다", 403)
        resolved = candidate.resolve()
        if not resolved.is_relative_to(self.root):
            raise StorageError("문서 폴더 밖의 경로입니다", 403)
        if directory and not resolved.is_dir():
            raise StorageError("폴더가 없습니다", 404)
        return resolved

    def path_for_id(self, id: str) -> tuple[Path, dict]:
        record = self.index.get(id)
        if not record:
            raise StorageError("문서를 찾을 수 없습니다", 404)
        path = self.resolve(record["path"])
        if not path.is_file():
            raise StorageError("원본 파일이 없습니다. 색인을 새로고침하세요", 404)
        return path, record

    def _readable(self, relative: str, limit: int) -> Path:
        path = self.resolve(relative)
        if not path.is_file():
            raise StorageError("문서가 없습니다", 404)
        info = path.stat()
        if info.st_size > limit:
            raise StorageError(f"파일당 {limit // 1024 // 1024}MiB까지 지원합니다", 413)
        # Windows cloud placeholders must not trigger a download during local indexing.
        if getattr(info, "st_file_attributes", 0) & (0x1000 | 0x40000 | 0x400000):
            raise StorageError("로컬에 내려받은 파일이 필요합니다")
        return path

    def read_path(self, relative: str, limit: int = MAX_BYTES) -> tuple[bytes, str]:
        with self._readable(relative, limit).open("rb") as stream:
            data = stream.read(limit + 1)
        if len(data) > limit:
            raise StorageError(f"파일당 {limit // 1024 // 1024}MiB까지 지원합니다", 413)
        return data, sha256(data).hexdigest()

    def hash_path(self, relative: str, limit: int = MAX_BYTES) -> tuple[int, str]:
        """Size and SHA-256 without holding the file in memory: indexing reads files up to 1 GiB under a 2 GiB limit."""
        digest, size = sha256(), 0
        with self._readable(relative, limit).open("rb") as stream:
            while chunk := stream.read(1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise StorageError(f"파일당 {limit // 1024 // 1024}MiB까지 지원합니다", 413)
                digest.update(chunk)
        return size, digest.hexdigest()

    @staticmethod
    def detect(path: Path) -> str:
        """Choose the parser by file signature: files are often saved with the wrong extension."""
        with path.open("rb") as stream:
            head = stream.read(1024)
        if not head:
            raise StorageError("빈 파일(0바이트)")
        if head.startswith(b"\xd0\xcf\x11\xe0"):
            return "hwp"
        if head.startswith(b"PK\x03\x04"):
            return "hwpx"
        if b"%PDF" in head:
            return "pdf"
        text = head.lstrip(b"\xef\xbb\xbf \t\r\n")
        if text.startswith(b"<?xml") or text.upper().startswith(b"<HWPML"):
            return "hml"
        if head.startswith(b"HWP Document File"):
            raise StorageError("HWP 3.0 이하 구버전 형식(지원하지 않음, 한/글에서 다른 이름으로 저장 필요)")
        if not head[:64].strip(b"\x00"):
            raise StorageError("손상된 파일(내용이 0으로 채워짐, 원본 복구 필요)")
        raise StorageError(f"지원하지 않는 형식(파일 서명 {head[:4].hex(' ')})")

    @staticmethod
    def password_protected(data: bytes) -> bool:
        """An HWP with an open password or an HWPX with encrypted parts (password or 배포용), from the header alone."""
        try:
            if data.startswith(b"\xd0\xcf\x11\xe0"):
                with olefile.OleFileIO(data) as ole:
                    return bool(ole.openstream("FileHeader").read(40)[36] & 0x02)
            if data.startswith(b"PK\x03\x04"):
                with zipfile.ZipFile(BytesIO(data)) as archive, archive.open("META-INF/manifest.xml") as manifest:
                    return b"encryption-data" in manifest.read(1024 * 1024)
        except Exception:  # no readable header: overwritten as before
            pass
        return False

    @staticmethod
    def validate(path: Path):
        if path.suffix.lower() not in DOCUMENT_EXTENSIONS:  # search-only formats: xlsx·docx·pptx·txt·md
            try:
                return parse_document(path)
            except ArchiveLimitError:
                raise StorageError("문서 내부 데이터가 처리 한도를 초과합니다", 413)
            except ParseError as error:
                raise StorageError("본문 해석 실패(손상·암호 또는 지원하지 않는 구조)") from error
        kind = Storage.detect(path)
        try:
            if kind == "hwpx":
                try:
                    return parse_hwpx(path)
                except ArchiveLimitError:
                    raise StorageError("문서 내부 데이터가 처리 한도를 초과합니다", 413)
                except EncryptedDocumentError:
                    raise StorageError("암호·배포용 HWPX(본문 암호화로 추출 불가)")
            if kind == "hwp":
                try:
                    return parse_hwp(path)
                except EncryptedDocumentError as error:
                    raise StorageError("배포용 HWP(본문 암호화로 추출 불가)" if error.distribution
                                       else "암호가 걸린 HWP(본문 추출 불가)")
            if kind == "pdf":
                try:
                    return parse_pdf(path)
                except EncryptedDocumentError:
                    raise StorageError("암호가 걸린 PDF(본문 추출 불가)")
            # HWPML: the XML form of a 한/글 document, usually saved as .hml but sometimes as .hwp.
            root = ET.parse(path).getroot()
            body = next((node for node in root.iter() if node.tag.split("}")[-1] == "BODY"), root)
            lines = [" ".join("".join(p.itertext()).split()) for p in body.iter() if p.tag.split("}")[-1] == "P"]
            return ParsedDocument(path=path, text="\n".join(line for line in lines if line))
        except StorageError:
            raise
        except Exception as error:
            raise StorageError("본문 해석 실패(손상 또는 지원하지 않는 구조)") from error

    def folder(self, relative: str = ".", sort: str = "name", desc: bool = False) -> dict:
        path = self.resolve(relative, directory=True)
        if any(part.startswith(".") for part in PurePosixPath(relative).parts):
            raise StorageError("숨김 폴더는 목록에서 제외합니다", 403)
        folders, documents = [], []
        # One connection for the whole folder: a connection and commit per file made large folders slow to list.
        with self.index.connection() as db:
            for entry in sorted(path.iterdir(), key=lambda p: p.name.casefold()):
                if entry.is_symlink() or entry.name.startswith("."):
                    continue
                item_path = entry.relative_to(self.root).as_posix()
                if not storable(item_path):  # the index pass reports it
                    continue
                if entry.is_dir() and entry.name not in SKIP_DIRS:
                    folders.append({"name": entry.name, "path": item_path})
                elif entry.is_file() and entry.suffix.lower() in supported_extensions():
                    info = entry.stat()
                    record = self.index.register(item_path, info.st_size, info.st_mtime, db=db)
                    documents.append({**{key: record[key] for key in ("id", "path", "name", "status", "error")},
                                      "size": info.st_size, "mtime": info.st_mtime})
        key = {"name": lambda d: d["name"].casefold(), "path": lambda d: d["path"],
               "size": lambda d: d["size"], "mtime": lambda d: d["mtime"]}.get(sort)
        if key is None:
            raise StorageError("정렬 기준을 확인하세요")
        documents.sort(key=key, reverse=desc)
        return {"path": relative, "folders": folders, "documents": documents}

    def make_folder(self, parent: str, name: str) -> dict:
        """An empty folder inside an existing one. No rename or move: a document's id and backups follow its path."""
        # Only the new name is NFC: the parent keeps its spelling on disk (folders copied from a Mac over SMB are NFD).
        name = unicodedata.normalize("NFC", name)
        # Names Windows cannot show over SMB are refused too: the share is also used from Windows and Finder.
        if (not re.fullmatch(r'[^/\\<>:"|?*\x00-\x1f]+', name) or name.startswith(".") or name != name.rstrip(" .")
                or re.match(r"(con(in\$|out\$)?|prn|aux|nul|(com|lpt)[1-9¹²³]) *(\.|$)", name, re.IGNORECASE)):
            raise StorageError('폴더 이름을 확인하세요(앞의 점, 끝의 공백·점, / \\ < > : " | ? *, CON·NUL 같은 Windows 예약 이름 제외)')
        self.resolve(parent, directory=True)
        if any(part.startswith(".") for part in PurePosixPath(parent).parts):
            raise StorageError("숨김 폴더 안에는 만들 수 없습니다", 403)
        path = self.resolve((PurePosixPath(parent) / name).as_posix())
        try:
            path.mkdir()
        except FileExistsError:
            raise StorageError("같은 이름의 폴더나 파일이 있습니다", 409) from None
        except PermissionError:
            raise StorageError("이 폴더에 새 폴더를 만들 권한이 없습니다", 403) from None
        # No fsync of the parent: an empty folder lost to a power cut costs nothing, a failed sync after mkdir would
        # report an error for a folder that exists.
        return {"path": path.relative_to(self.root).as_posix()}

    def _backup(self, relative: str, data: bytes, digest: str) -> str:
        version = uuid4().hex
        directory = self.data_dir / "versions" / document_id(relative) / version
        directory.mkdir(parents=True)
        content = directory / ("content" + Path(relative).suffix.lower())
        metadata = {"id": version, "path": relative, "hash": digest,
                    "size": len(data), "created_at": time.time(), "content": content.name}
        try:
            self._write(content, data)
            self._write(directory / "metadata.json", json.dumps(metadata, ensure_ascii=False).encode("utf-8"))
        except OSError:
            shutil.rmtree(directory, ignore_errors=True)  # _prune_versions never finds a copy without its metadata.
            raise
        self._sync_directory(directory)
        self._sync_directory(directory.parent)
        self._sync_directory(directory.parent.parent)
        self._sync_directory(self.data_dir)
        self._prune_versions(directory.parent)
        return version

    def _prune_versions(self, directory: Path) -> None:
        """Keeps the newest KEEP_VERSIONS backups of a document: a full copy per save otherwise filled /data
        (40 MB saved 10 times a day is about 146 GB a year). The newest one, a delete's backup included, always stays."""
        records = []
        for metadata in directory.glob("*/metadata.json"):
            try:
                records.append((json.loads(metadata.read_text(encoding="utf-8"))["created_at"], metadata.parent))
            except (OSError, ValueError, KeyError):
                continue
        for _, old in sorted(records, reverse=True)[KEEP_VERSIONS:]:
            shutil.rmtree(old, ignore_errors=True)

    @staticmethod
    def _write(path: Path, data: bytes):
        with path.open("xb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())

    @staticmethod
    def _copy_permissions(source: Path, target: Path, mode: int):
        # A Synology ACL file reports mode 000; chmod-ing the copy to it switched the saved file to Linux mode 777
        # and dropped the ACL (NAS test 2026-10-14). The copy then keeps the ACL it inherited from the folder.
        if stat.S_IMODE(mode):
            shutil.copystat(source, target)

    @staticmethod
    def _sync_directory(path: Path):
        if os.name != "nt":
            fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)

    @staticmethod
    def check_report(report: dict | None, suffix: str):
        if not isinstance(report, dict) or report.get("schemaVersion") != 1 \
                or report.get("outputFormat") != suffix.lstrip(".") \
                or type(report.get("count")) is not int or report["count"] != 0 \
                or report.get("losses") != []:
            raise StorageError("내용 손실 보고가 없거나 손실이 확인되어 원본 저장을 차단했습니다", 422)

    @staticmethod
    def checked_text(path: Path) -> str:
        """validate() in a killable child process: a parser loop must not hang the server or hold the save lock."""
        parser = TimedParser(validated_text, PARSE_TIMEOUT)
        try:
            return parser.text(path)
        except ParseTimeout:
            raise StorageError(f"본문 확인 시간 초과({PARSE_TIMEOUT}초)·원본 확인 필요", 422) from None
        finally:
            parser.close()

    def save(self, relative: str, data: bytes, expected: str | None = None,
             report: dict | None = None, upload: bool = False, restoring: bool = False) -> dict:
        if len(data) > MAX_BYTES:
            raise StorageError("파일당 100MiB까지 지원합니다", 413)
        if expected is None and not restoring:
            # macOS browsers send decomposed (NFD) Hangul names: 3 bytes per jamo overflows the NAS 255-byte limit.
            # A restore keeps the backup's own spelling: the deleted file may have been an NFD name copied in over SMB.
            # Only the new name, like make_folder: a folder copied from a Mac keeps its NFD spelling on disk.
            parent, slash, name = relative.rpartition("/")
            if parent and not os.path.isdir(self.root / parent):  # Path.is_dir raises for a name that is too long
                parent = unicodedata.normalize("NFC", parent)
            relative = parent + slash + unicodedata.normalize("NFC", name)
        path = self.resolve(relative)
        # One spelling per file ("./a.hwpx" is "a.hwpx"): the index id and the backup folder derive from it.
        relative = path.relative_to(self.root).as_posix()
        if path == self.root or path.name.startswith("."):
            raise StorageError("기존 폴더 안에 올바른 파일 이름을 지정하세요")
        if path.suffix.lower() not in DOCUMENT_EXTENSIONS:
            raise StorageError("HWP·HWPX·PDF 파일만 지원합니다")
        if expected is None and restoring:  # the folder may have been deleted after the document
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
            except (FileExistsError, NotADirectoryError):
                raise StorageError("원래 폴더와 이름이 같은 파일이 있어 되살릴 수 없습니다", 409) from None
        if not path.parent.is_dir():
            raise StorageError("기존 폴더 안에 올바른 파일 이름을 지정하세요")
        if not (upload or restoring) and path.suffix.lower() == ".pdf":  # a PDF backup restores as it was uploaded
            raise StorageError("PDF는 조회·업로드만 지원합니다")
        if not upload and not restoring:
            self.check_report(report, path.suffix.lower())
        staged = path.parent / (".docwork-" + uuid4().hex + path.suffix.lower())
        # Stage times of a slow save go to the container log (FUNC-05: 10-15 s saves on the NAS, cause unknown).
        started = time.monotonic()
        stages = []
        mark = lambda name: stages.append(f"{name} {time.monotonic() - started:.1f}s")
        saved = False
        indexed = False
        digest = sha256(data).hexdigest()
        try:
            # Parsed before the lock: the staged file is this request's own copy.
            self._write(staged, data)
            unread = None
            sealed = False  # a copy locked again with the open password: its original must be locked too (checked under the lock)
            try:
                text = self.checked_text(staged)
            except StorageError as error:
                sealed = expected is not None and self.password_protected(data)
                if not (restoring or sealed):
                    raise
                # A backup holds what was in the library, also documents whose text cannot be read (encrypted, 배포용).
                # A slow one waits for the idle queue, as in the index pass.
                text, unread = "", ("deferred", DEFERRED_NOTE) if error.status == 422 else ("error", str(error))
            mark("parse")
            # One SQLite writer transaction serializes application saves across processes.
            with self.index.connection() as db:
                db.execute("BEGIN IMMEDIATE")
                mark("lock")
                self.resolve(relative)
                if expected is None:
                    if path.exists():
                        raise StorageError("같은 이름의 문서가 있습니다", 409)
                    try:
                        os.link(staged, path)  # exclusive, atomic publication; never overwrite an external creator
                    except FileExistsError:  # created outside the app (SMB) after the check above
                        raise StorageError("같은 이름의 문서가 있습니다", 409) from None
                    saved = True
                else:
                    old, current = self.read_path(relative)
                    if current != expected:
                        raise StorageError("원본이 변경되었습니다. 다시 열거나 다른 이름으로 저장하세요", 412)
                    # A copy without protection would unlock the original; a locked copy over an open one would lock it.
                    if not restoring and self.password_protected(old) != sealed:
                        raise StorageError("암호가 걸리거나 배포용인 원본은 보호 없는 사본으로 덮어쓰지 않습니다. 원본은 한/글에서 고치세요" if not sealed
                                           else "암호가 없는 원본은 암호 사본으로 덮어쓰지 않습니다", 409)
                    info = path.stat()
                    if os.name != "nt" and info.st_uid != os.geteuid():
                        raise StorageError("원본 소유자와 실행 UID가 달라 저장을 차단했습니다", 403)
                    if digest != current:
                        self._backup(relative, old, current)
                    mark("backup")
                    self._copy_permissions(path, staged, info.st_mode)
                    os.utime(staged, None)
                    with staged.open("r+b" if os.name == "nt" else "rb") as stream:
                        os.fsync(stream.fileno())
                    self.resolve(relative)
                    if self.read_path(relative)[1] != expected:
                        raise StorageError("원본이 저장 도중 변경되었습니다", 412)
                    os.replace(staged, path)
                    saved = True
                self._sync_directory(path.parent)
                mark("replace")
                indexed = True
                db.execute("SAVEPOINT index_update")
                try:
                    status, note = unread or ("ready" if text.strip() else "empty",
                                              "" if text.strip() or path.suffix.lower() != ".pdf" else EMPTY_PDF_NOTE)
                    self.index.upsert(relative, digest, len(data), text, status, note, db=db,
                                      mtime=path.stat().st_mtime)
                except Exception:
                    # File commit already succeeded; report it separately from indexing.
                    indexed = False
                    db.execute("ROLLBACK TO index_update")
                    self.index.drop_text(db, document_id(relative))
                    db.execute("UPDATE documents SET status='pending',search_text='',text='' WHERE id=?",
                               (document_id(relative),))
                db.execute("RELEASE index_update")
                mark("index")
            return {"saved": True, "indexed": indexed, "id": document_id(relative),
                    "path": relative, "name": path.name, "hash": digest}
        except Exception:
            if not saved:
                raise
            # A database or directory sync error cannot turn a committed file into an unsaved file.
            return {"saved": True, "indexed": False, "id": document_id(relative),
                    "path": relative, "name": path.name, "hash": digest,
                    "warning": "파일 교체 완료·색인 또는 디렉터리 동기화 실패. 새로고침과 저장 공간 확인 필요"}
        finally:
            if time.monotonic() - started > 2:
                print(f"slow save ({len(data)} bytes, {time.monotonic() - started:.1f}s): " + ", ".join(stages), flush=True)
            try:
                staged.unlink(missing_ok=True)  # Only this request's scratch file, never an original or backup.
            except OSError:
                pass  # Cleanup failure must not report an already committed original as unsaved.

    def delete(self, id: str, expected: str) -> dict:
        """Removes a document after backing it up as a version. The backups stay reachable by the same id:
        versions(), version() and a restore with If-None-Match: * that recreates the file."""
        path, record = self.path_for_id(id)
        relative = record["path"]
        if path.suffix.lower() not in DOCUMENT_EXTENSIONS:  # save() could not restore the backup: xlsx·docx… stay read-only
            raise StorageError("HWP·HWPX·PDF 파일만 삭제할 수 있습니다")
        with self.index.connection() as db:
            db.execute("BEGIN IMMEDIATE")
            old, current = self.read_path(relative)
            if current != expected:
                raise StorageError("원본이 변경되었습니다. 다시 연 뒤 삭제하세요", 412)
            if os.name != "nt" and path.stat().st_uid != os.geteuid():
                raise StorageError("원본 소유자와 실행 UID가 달라 삭제를 차단했습니다", 403)
            version = self._backup(relative, old, current)
            self.resolve(relative)
            if self.read_path(relative)[1] != expected:
                raise StorageError("원본이 삭제 도중 변경되었습니다", 412)
            path.unlink()
            self._sync_directory(path.parent)
            self.index.drop_text(db, id)
            db.execute("DELETE FROM documents WHERE id=?", (id,))
        return {"deleted": True, "id": id, "path": relative, "backup": version}

    def versions(self, id: str) -> list[dict]:
        # delete() drops the index row but keeps versions/<id>/, so a deleted document's backups stay listable by id.
        if len(id) != 64 or any(c not in "0123456789abcdef" for c in id):
            raise StorageError("문서를 찾을 수 없습니다", 404)
        directory = self.data_dir / "versions" / id
        if not directory.is_dir() and not self.index.get(id):  # the directory first: get() reads the row with its text
            raise StorageError("문서를 찾을 수 없습니다", 404)
        results = []
        for metadata in directory.glob("*/metadata.json"):
            try:
                record = json.loads(metadata.read_text(encoding="utf-8"))
                if (metadata.parent / record["content"]).is_file():
                    results.append(record)
            except (FileNotFoundError, ValueError):
                continue  # Pruned since the listing, or cut off by a power loss; the other backups stay listed.
        return sorted(results, key=lambda record: record["created_at"], reverse=True)

    def deleted(self, limit: int = 200) -> dict:
        """Documents with backups and no file at their path now (deleted in the app or outside it), newest first.
        Each item names its newest backup, which a restore with If-None-Match: * recreates."""
        items, backup_bytes, deleted_bytes = [], 0, 0
        top = self.data_dir / "versions"
        for directory in top.iterdir() if top.is_dir() else []:
            try:
                records = self.versions(directory.name)
                size = sum(record["size"] for record in records)
                backup_bytes += size
                if not records or self.resolve(records[0]["path"]).exists():
                    continue
            except (StorageError, OSError, ValueError, KeyError):
                continue  # One unreadable backup must not hide the others.
            deleted_bytes += size
            record = records[0]
            items.append({"id": directory.name, "path": record["path"], "name": PurePosixPath(record["path"]).name,
                          "version": record["id"], "deleted_at": record["created_at"], "size": record["size"]})
        items.sort(key=lambda item: item["deleted_at"], reverse=True)
        # The sizes show whether deleted documents' backups, which no save prunes, need clearing by hand.
        return {"total": len(items), "items": items[:limit], "backup_bytes": backup_bytes, "deleted_bytes": deleted_bytes}

    def version(self, id: str, version: str) -> tuple[bytes, dict]:
        if len(version) != 32 or any(c not in "0123456789abcdef" for c in version):
            raise StorageError("버전을 찾을 수 없습니다", 404)
        record = next((record for record in self.versions(id) if record["id"] == version), None)
        if not record:
            raise StorageError("버전을 찾을 수 없습니다", 404)
        content = self.data_dir / "versions" / id / version / record["content"]
        data = content.read_bytes()
        if sha256(data).hexdigest() != record["hash"]:
            raise StorageError("백업 무결성 검사에 실패했습니다", 422)
        return data, record
