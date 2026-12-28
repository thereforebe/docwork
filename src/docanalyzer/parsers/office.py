"""Text of Office Open XML (xlsx·docx·pptx) and plain text (txt·md) files, for the search index only."""
import re
import zipfile
from pathlib import Path, PurePosixPath
from xml.etree import ElementTree as ET

from .base import ParsedDocument, ParseError
from . import hwpx
from .hwpx import MAX_UNCOMPRESSED_BYTES, ArchiveLimitError, check_archive_limits

MAX_TEXT_BYTES = 64 * 1024 * 1024


def _local(node) -> str:
    return node.tag.rsplit("}", 1)[-1]


class _Archive:
    """Reads XML entries under one shared expansion budget: declared sizes are not trusted."""

    def __init__(self, zf: zipfile.ZipFile):
        check_archive_limits(zf)
        self.zf, self.left, self.names = zf, MAX_UNCOMPRESSED_BYTES, set(zf.namelist())

    def xml(self, name: str):
        if name not in self.names:
            return None
        with self.zf.open(name) as stream:
            data = stream.read(min(self.left, hwpx.MAX_SECTION_BYTES) + 1)
        if len(data) > hwpx.MAX_SECTION_BYTES:  # an XML tree is about 10x its text: one entry stays well under the container
            raise ArchiveLimitError(f"{name} is larger than {hwpx.MAX_SECTION_BYTES // 1024 // 1024} MiB")
        self.left -= len(data)
        if self.left < 0:
            raise ArchiveLimitError(f"archive expands beyond {MAX_UNCOMPRESSED_BYTES // 1024 // 1024} MiB")
        return ET.fromstring(data)


def _numbered(names, prefix: str) -> list[str]:
    """slide2.xml before slide10.xml."""
    found = [n for n in names if re.fullmatch(re.escape(prefix) + r"\d+\.xml", n)]
    return sorted(found, key=lambda n: int(re.search(r"(\d+)\.xml$", n)[1]))


def _open(path: Path, read) -> ParsedDocument:
    try:
        with zipfile.ZipFile(path) as zf:
            return ParsedDocument(path=path, text=read(_Archive(zf)))
    except zipfile.BadZipFile as error:  # password-protected Office files are OLE containers, not zip
        raise ParseError(f"Not an Office Open XML archive (or encrypted): {path}") from error


def _xlsx(archive: _Archive) -> str:
    shared = archive.xml("xl/sharedStrings.xml")
    strings = ["".join(t.text or "" for t in si.iter() if _local(t) == "t")
               for si in (shared if shared is not None else []) if _local(si) == "si"]
    workbook = archive.xml("xl/workbook.xml")
    rels = archive.xml("xl/_rels/workbook.xml.rels")
    targets = {r.get("Id"): r.get("Target", "") for r in (rels if rels is not None else [])}
    sheets = []
    for sheet in (s for s in (workbook.iter() if workbook is not None else []) if _local(s) == "sheet"):
        rid = next((v for k, v in sheet.attrib.items() if k.endswith("}id")), "")
        target = targets.get(rid, "")
        name = target.lstrip("/") if target.startswith("/") else str(PurePosixPath("xl") / target)
        sheets.append((sheet.get("name", ""), name))
    lines = []
    for title, name in sheets:
        root = archive.xml(name)
        if root is None:
            continue
        lines.append(f"[{title}]")
        for row in (r for r in root.iter() if _local(r) == "row"):
            cells = []
            for cell in (c for c in row if _local(c) == "c"):
                kind = cell.get("t")
                if kind == "inlineStr":
                    value = "".join(t.text or "" for t in cell.iter() if _local(t) == "t")
                else:
                    raw = next((v.text or "" for v in cell if _local(v) == "v"), "")
                    value = strings[int(raw)] if kind == "s" and raw.isdigit() and int(raw) < len(strings) else raw
                if value.strip():
                    cells.append(" ".join(value.split()))
            if cells:
                lines.append("\t".join(cells))
    return "\n".join(lines)


_TEXT = {"t", "tab", "br", "cr"}


def _paragraph(node) -> str:
    # A tab or line break is an element of its own; without it the words on both sides would read as one.
    return " ".join("".join((t.text or "") if _local(t) == "t" else " " for t in node.iter() if _local(t) in _TEXT).split())


# Word wraps body-level paragraphs and tables in content controls (table of contents, cover page, form fields).
_WRAPPERS = {"sdt", "sdtContent", "customXml", "smartTag"}


def _blocks(parent):
    """Direct children, also inside content controls (w:sdt) and custom XML."""
    for node in parent:
        if _local(node) in _WRAPPERS:
            yield from _blocks(node)
        else:
            yield node


def _docx(archive: _Archive) -> str:
    root = archive.xml("word/document.xml")
    if root is None:
        raise ParseError("word/document.xml is missing")
    body = next((n for n in root if _local(n) == "body"), root)
    lines = []
    for block in _blocks(body):
        if _local(block) == "p":
            lines.append(_paragraph(block))
        elif _local(block) == "tbl":  # one table row per line, cells separated by tabs
            for row in (r for r in _blocks(block) if _local(r) == "tr"):
                lines.append("\t".join(" ".join(_paragraph(p) for p in cell.iter() if _local(p) == "p").strip()
                                       for cell in _blocks(row) if _local(cell) == "tc"))
    return "\n".join(line for line in lines if line.strip())


def _pptx(archive: _Archive) -> str:
    lines = []
    for number, name in enumerate(_numbered(archive.names, "ppt/slides/slide"), 1):
        lines.append(f"[슬라이드 {number}]")
        lines.extend(text for text in (_paragraph(p) for p in archive.xml(name).iter() if _local(p) == "p") if text)
    return "\n".join(lines)


def parse_xlsx(path: Path) -> ParsedDocument:
    return _open(path, _xlsx)


def parse_docx(path: Path) -> ParsedDocument:
    return _open(path, _docx)


def parse_pptx(path: Path) -> ParsedDocument:
    return _open(path, _pptx)


def parse_text(path: Path) -> ParsedDocument:
    with path.open("rb") as stream:
        data = stream.read(MAX_TEXT_BYTES + 1)
    if len(data) > MAX_TEXT_BYTES:
        raise ParseError(f"text file larger than {MAX_TEXT_BYTES // 1024 // 1024} MiB")
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return ParsedDocument(path=path, text=data.decode("utf-16", errors="replace"))
    for encoding in ("utf-8-sig", "cp949"):  # Korean Windows notes are often CP949
        try:
            return ParsedDocument(path=path, text=data.decode(encoding))
        except UnicodeDecodeError:
            continue
    return ParsedDocument(path=path, text=data.decode("utf-8", errors="replace"))
