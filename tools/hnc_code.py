"""Unicode -> Hancom hchar code, as Hancom Office 2022 converts text before drawing an HFT glyph.

Reads the user's installed tables (HOffice120/Bin/Code/u300_*.dat) and, for single old-Hangul jamo,
a 308-entry table inside HncFoundation.dll. Rules follow HncFoundation.dll (SHA-256 5a869b32...af39)
0x100689C0 and its helpers 0x100681B0 (Hangul), 0x100683E0 (hanja) and 0x10068600 (private use).
No Hancom data is stored here; tables are read from the given installation.
"""

import argparse
import hashlib
import json
from pathlib import Path
import re
import struct

MISSING = 0x3441  # Hancom's "no mapping" code (KS ■)
FOUNDATION_SHA256 = "5a869b320f8aa92e6852e1a13a2d53489ec03fa1fcb9d357b103ffb0c405af39"
JAMO_TABLE_RVA, JAMO_TABLE_ENTRIES = 0xCF3E0, 308
OLD_JAMO = ((0x1113, 0x1159), (0x1176, 0x11A2), (0x11C3, 0x11F9))


def _table(code_dir, name, cell):
    data = (Path(code_dir) / name).read_bytes()
    match = re.search(rb"Data count : (\d+)", data)
    if not match:
        raise ValueError(f"{name}: missing data count")
    count = int(match.group(1))
    head = len(data) - count * cell
    # The text header ends with the CRLF of its last line; a short or long file shifts that boundary.
    if head <= match.end() or not data[:head].endswith(b"\r\n") or b"\r\n" in data[match.end():head - 2]:
        raise ValueError(f"{name}: size does not match {count} entries")
    return data[head:], count


def _rva_offset(dll, rva):
    """File offset of an RVA in a PE image (section table walk, no external parser)."""
    pe = struct.unpack_from("<I", dll, 0x3C)[0]
    sections, optional = struct.unpack_from("<H", dll, pe + 6)[0], struct.unpack_from("<H", dll, pe + 20)[0]
    at = pe + 24 + optional
    for _ in range(sections):
        size, start, _, raw = struct.unpack_from("<IIII", dll, at + 8)
        if start <= rva < start + size:
            return raw + rva - start
        at += 40
    raise ValueError("RVA outside sections")


def load_tables(code_dir, foundation_dll=None):
    """Tables keyed by name; `jamo` is present only when the verified DLL is given."""
    gen, _ = _table(code_dir, "u300_gen.dat", 2)
    cjk, _ = _table(code_dir, "u300_cjk.dat", 2)
    com, _ = _table(code_dir, "u300_com.dat", 2)
    pua, _ = _table(code_dir, "u300_pua.dat", 8)
    raw, count = _table(code_dir, "u300_u2h.dat", 4)
    back, back_count = _table(code_dir, "u300_h2u.dat", 4)
    tables = {
        "gen": struct.unpack(f"<{len(gen) // 2}H", gen),
        "cjk": struct.unpack(f"<{len(cjk) // 2}H", cjk),
        "com": struct.unpack(f"<{len(com) // 2}H", com),
        "pua": struct.unpack(f"<{len(pua) // 2}H", pua)[::4],
        "exceptions": [struct.unpack_from("<HH", raw, 4 * i) for i in range(count)],
        # hchar -> Unicode pairs: alternate codes (mostly not produced from Unicode, e.g. 0x3B05 '%')
        "h2u": [struct.unpack_from("<HH", back, 4 * i) for i in range(back_count)],
    }
    sizes = {"gen": 0x4000, "cjk": 0x6F00, "com": 0xD00, "pua": 0x1900}
    for name, size in sizes.items():
        if len(tables[name]) != size:
            raise ValueError(f"unexpected {name} table size {len(tables[name])}")
    if foundation_dll is not None:
        dll = Path(foundation_dll).read_bytes()
        if hashlib.sha256(dll).hexdigest() != FOUNDATION_SHA256:
            raise ValueError("old-Hangul jamo table is verified only for HncFoundation.dll 5a869b32")
        tables["jamo"] = struct.unpack_from(f"<{JAMO_TABLE_ENTRIES}H", dll, _rva_offset(dll, JAMO_TABLE_RVA))
    return tables


def _exception(tables, u):
    # First match wins, like the linear search at 0x10068AB7.
    return next((h for v, h in tables["exceptions"] if v == u), MISSING)


def _old_jamo(tables, u):
    """0x10068322: index of the jamo in the DLL table -> 0x8000 | index bits 5-8 at 10-13 | bits 0-4."""
    jamo = tables.get("jamo")
    if jamo is None or u not in jamo:
        return MISSING
    index = jamo.index(u)
    return 0x8000 | (index & 0x1E0) << 5 | index & 0x1F


def unicode_to_hchar(tables, u):
    """Hancom hchar for one BMP code point, or None (Hancom answers 0x3441)."""
    h = MISSING
    if 0x3130 <= u <= 0x318F:
        h = tables["gen"][u]
        h = _exception(tables, u) if h == MISSING else h
        h = _old_jamo(tables, u) if h == MISSING else h
    elif 0xAC00 <= u <= 0xD7A3:
        h = int.from_bytes(chr(u).encode("johab"), "big")
    elif 0x1100 <= u <= 0x11FF:
        h = _old_jamo(tables, u) if any(a <= u <= b for a, b in OLD_JAMO) else MISSING
    elif 0x3400 <= u <= 0x9FFF or 0xA700 <= u <= 0xA7FF or 0xF900 <= u <= 0xFAFF:
        index = u - 0x3400 if u <= 0x9FFF else 0x6C00 + u - 0xA700 if u <= 0xA7FF else 0x6D00 + u - 0xF900
        h = tables["cjk"][index]
        h = _exception(tables, u) if h == MISSING else h
    elif u <= 0x3FFF:
        h = tables["gen"][u]
        h = _exception(tables, u) if h == MISSING else h
    elif 0xE000 <= u <= 0xF8FF:
        h = tables["pua"][u - 0xE000]
    elif 0xA000 <= u <= 0xA6FF or 0xA800 <= u <= 0xA8FF or (0xFB00 <= u <= 0xFFFF and u != 0xFFFE):
        index = u - 0xA000 if u <= 0xA6FF else 0x700 + u - 0xA800 if u <= 0xA8FF else 0x800 + u - 0xFB00
        h = tables["com"][index]
        h = _exception(tables, u) if h == MISSING else h
    return None if h in (MISSING, 0) else h


def hchar_unicodes(tables):
    """hchar -> every BMP code point Hancom draws with it (surrogates map to None)."""
    result = {}
    for u in range(0x10000):
        h = unicode_to_hchar(tables, u)
        if h is not None:
            result.setdefault(h, []).append(u)
    return result


def hchar_alternates(tables):
    """hchar -> Unicode from u300_h2u.dat; a font converter may use these where the primary code is absent."""
    result = {}
    for h, u in tables["h2u"]:
        result.setdefault(h, []).append(u)
    return result


def main():
    parser = argparse.ArgumentParser(description="한컴 코드 표로 Unicode→HNC 코드 대응표 만들기")
    parser.add_argument("code_dir", type=Path, help="HOffice120/Bin/Code 폴더")
    parser.add_argument("--foundation-dll", type=Path, help="옛한글 낱자모용 HOffice120/Bin/HncFoundation.dll")
    parser.add_argument("--json", type=Path, required=True, help="hchar → Unicode 목록 JSON 출력")
    args = parser.parse_args()
    try:
        tables = load_tables(args.code_dir, args.foundation_dll)
        mapping = hchar_unicodes(tables)
        args.json.parent.mkdir(parents=True, exist_ok=True)
        args.json.write_text(json.dumps({f"{h:04X}": [f"{u:04X}" for u in us] for h, us in sorted(mapping.items())}),
                             encoding="utf-8")
        print(f"HNC 코드 {len(mapping):,}개, Unicode {sum(map(len, mapping.values())):,}개 대응")
    except (ValueError, OSError) as error:
        parser.exit(1, f"변환표 실패: {error}\n")


if __name__ == "__main__":
    main()
