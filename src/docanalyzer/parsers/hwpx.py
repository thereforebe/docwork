import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

from .base import EncryptedDocumentError, ParsedDocument, ParseError


# ZIP 항목 수·선언된 압축 해제 총량 한도(CLI·웹 공통). 선언값을 믿지 않고 실제로 읽는 양도 남은 한도로 막는다.
MAX_ENTRIES = 10_000
MAX_UNCOMPRESSED_BYTES = 256 * 1024 * 1024
# One section becomes a full XML tree of about 10x its size, so a section stays well under the 2 GiB container.
MAX_SECTION_BYTES = 64 * 1024 * 1024


class ArchiveLimitError(ParseError):
    """HWPX 내부 데이터가 처리 한도를 넘는다."""


def check_archive_limits(zf: zipfile.ZipFile) -> None:
    entries = zf.infolist()
    if len(entries) > MAX_ENTRIES:
        raise ArchiveLimitError(f"HWPX has more than {MAX_ENTRIES} entries")
    if sum(entry.file_size for entry in entries) > MAX_UNCOMPRESSED_BYTES:
        raise ArchiveLimitError(f"HWPX expands beyond {MAX_UNCOMPRESSED_BYTES // 1024 // 1024} MiB")


def _section_order(name: str) -> tuple[int, str]:
    """section2.xml before section10.xml: sort by the section number, not as text."""
    number = name[len("Contents/section") : -len(".xml")]
    return (int(number), name) if number.isdigit() else (-1, name)


def parse_hwpx(path: Path) -> ParsedDocument:
    """HWPX is a zip archive of OOXML-like XML. Body text lives in
    Contents/section*.xml, in <hp:t> elements."""
    try:
        with zipfile.ZipFile(path) as zf:
            check_archive_limits(zf)
            left = MAX_UNCOMPRESSED_BYTES
            section_names = sorted(
                (
                    name
                    for name in zf.namelist()
                    if name.startswith("Contents/section") and name.endswith(".xml")
                ),
                key=_section_order,
            )
            # 암호·배포용 HWPX는 manifest에 항목별 encryption-data가 있고 section XML이 암호문이다.
            if "META-INF/manifest.xml" in zf.namelist():
                with zf.open("META-INF/manifest.xml") as stream:
                    data = stream.read(left + 1)
                left -= len(data)
                if left < 0:
                    raise ArchiveLimitError(f"HWPX expands beyond {MAX_UNCOMPRESSED_BYTES // 1024 // 1024} MiB")
                try:
                    manifest = ET.fromstring(data)
                except ET.ParseError:
                    manifest = None  # 깨진 manifest는 본문 판정에 쓰지 않는다(종전처럼 section만 읽음).
                if manifest is not None and any(node.tag.split("}")[-1] == "encryption-data" for node in manifest.iter()):
                    raise EncryptedDocumentError(f"Encrypted HWPX (password or distribution): {path}")
            if not section_names:
                raise ParseError(f"No section XML found in HWPX file {path}")

            texts: list[str] = []
            for name in section_names:
                # Explicit stack, not recursion: deeply nested XML must not raise RecursionError.
                with zf.open(name) as stream:
                    data = stream.read(min(left, MAX_SECTION_BYTES) + 1)
                if len(data) > MAX_SECTION_BYTES:
                    raise ArchiveLimitError(f"HWPX section expands beyond {MAX_SECTION_BYTES // 1024 // 1024} MiB")
                left -= len(data)
                if left < 0:
                    raise ArchiveLimitError(f"HWPX expands beyond {MAX_UNCOMPRESSED_BYTES // 1024 // 1024} MiB")
                stack = [(ET.fromstring(data), False)]
                while stack:
                    elem, closing = stack.pop()
                    tag = elem.tag.split("}")[-1]
                    if tag == "p":
                        texts.append("\n")
                        if closing:
                            continue
                        stack.append((elem, True))
                    if tag == "t":
                        texts.append(elem.text or "")
                        for child in elem:
                            # 묶음 빈칸(nbSpace)·고정폭 빈칸(fwSpace)도 낱말 사이 빈칸이다.
                            if child.tag.split("}")[-1] in {"tab", "lineBreak", "nbSpace", "fwSpace"}:
                                texts.append(" ")
                            texts.append("".join(child.itertext()))
                            texts.append(child.tail or "")
                        continue
                    stack.extend((child, False) for child in reversed(elem))
    except zipfile.BadZipFile as e:
        raise ParseError(f"Not a valid HWPX (zip) file: {path}") from e
    except ET.ParseError as e:
        raise ParseError(f"Failed to parse HWPX XML in {path}: {e}") from e

    return ParsedDocument(path=path, text="\n".join(line for line in "".join(texts).splitlines() if line.strip()))
