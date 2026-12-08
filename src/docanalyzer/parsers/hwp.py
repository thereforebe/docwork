import struct
import sys
import zlib
from array import array
from pathlib import Path

import olefile

from .base import EncryptedDocumentError, ParsedDocument, ParseError

# HWPTAG_PARA_TEXT, relative to HWPTAG_BEGIN (0x10), per the HWP 5.x binary spec.
_HWPTAG_PARA_TEXT = 0x43
# Same ceiling as the uncompressed size check for HWPX archives.
_MAX_BODY_BYTES = 256 * 1024 * 1024


def _is_compressed(ole: "olefile.OleFileIO") -> bool:
    header = ole.openstream("FileHeader").read()
    if len(header) < 40:
        raise ParseError("Damaged HWP: FileHeader is shorter than 40 bytes")
    flags = header[36]
    # 배포용 문서의 BodyText에는 한/글의 '상위 버전 배포용 문서' 안내문만 있고 본문은 암호화된 ViewText에 있다.
    if flags & 0x02:
        raise EncryptedDocumentError("Password-protected HWP: body text is encrypted")
    if flags & 0x04:
        error = EncryptedDocumentError("Distribution HWP: body text is encrypted in ViewText")
        error.distribution = True
        raise error
    return bool(flags & 0x01)


def _bodytext_streams(ole: "olefile.OleFileIO"):
    def section_index(entry: list[str]) -> int:
        digits = "".join(ch for ch in entry[-1] if ch.isdigit())
        return int(digits) if digits else 0

    sections = [entry for entry in ole.listdir() if entry and entry[0] == "BodyText"]
    for entry in sorted(sections, key=section_index):
        yield ole.openstream(entry).read()


def _para_text(payload: bytes) -> str:
    """Control codes < 0x20: 0, 10, 13 and 24-31 take one UTF-16 unit; the others
    (inline and extended controls, tab 9 included) take eight, so their IDs are skipped.
    30 (묶음 빈칸) and 31 (고정폭 빈칸) are spaces between words, so they become a plain space."""
    if len(payload) % 2:
        raise ParseError("Damaged HWP: paragraph text has an odd byte length")
    # array, not a tuple of ints: a tuple cost about 33x the paragraph size, so a small compressed file with one huge
    # paragraph exhausted the 2 GiB container; array keeps it near 4x.
    units = array("H", payload)
    if sys.byteorder == "big":
        units.byteswap()
    kept, i = array("H"), 0
    while i < len(units):
        code = units[i]
        if code >= 0x20 or code in (10, 13):
            kept.append(10 if code == 13 else code)
            i += 1
        elif code in (30, 31):
            kept.append(0x20)
            i += 1
        elif code == 0 or code >= 24:
            i += 1
        else:
            if i + 8 > len(units):
                raise ParseError("Damaged HWP: paragraph text ends inside a control code")
            if code == 9:
                kept.append(9)
            i += 8
    if sys.byteorder == "big":
        kept.byteswap()
    return kept.tobytes().decode("utf-16le", errors="ignore")


def _extract_text_from_records(data: bytes) -> str:
    texts = []
    i, n = 0, len(data)
    # 잘린 레코드는 부분 본문을 정상 결과로 돌려주지 않고 손상으로 알린다(오류에 원문은 넣지 않는다).
    while i < n:
        if i + 4 > n:
            raise ParseError("Damaged HWP: record header is truncated")
        header = struct.unpack_from("<I", data, i)[0]
        tag_id = header & 0x3FF
        length = (header >> 20) & 0xFFF
        i += 4
        if length == 0xFFF:
            if i + 4 > n:
                raise ParseError("Damaged HWP: extended record length is truncated")
            length = struct.unpack_from("<I", data, i)[0]
            i += 4
        if i + length > n:
            raise ParseError("Damaged HWP: record is longer than the remaining body text")
        payload = data[i : i + length]
        i += length

        if tag_id == _HWPTAG_PARA_TEXT:
            texts.append(_para_text(payload))
    return "\n".join(texts)


def parse_hwp(path: Path) -> ParsedDocument:
    """Extracts text from HWP 5.x binary (OLE compound file) documents.
    Older HWP 3.0 files are not supported."""
    try:
        ole = olefile.OleFileIO(str(path))
    except Exception as e:
        raise ParseError(f"Failed to open HWP (OLE) file {path}: {e}") from e

    try:
        if not ole.exists("FileHeader"):
            raise ParseError(f"Not a valid HWP 5.x file (missing FileHeader): {path}")
        compressed = _is_compressed(ole)
        chunks, left = [], _MAX_BODY_BYTES
        for raw in _bodytext_streams(ole):
            if compressed:
                inflater = zlib.decompressobj(-15)
                data = inflater.decompress(raw, left + 1)
            else:
                data = raw
            left -= len(data)
            if left < 0:
                raise ParseError(f"HWP body text exceeds {_MAX_BODY_BYTES // 1024 // 1024} MiB: {path}")
            if compressed and not inflater.eof:
                raise ParseError(f"Damaged HWP: compressed body text ends early: {path}")
            chunks.append(_extract_text_from_records(data))
    finally:
        ole.close()

    return ParsedDocument(path=path, text="\n".join(chunks))
