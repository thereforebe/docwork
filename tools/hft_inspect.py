"""Read-only inspector for the HFT 1.0 layout observed in HMKSM.HFT.

The inspector preserves hint selectors and composes modern Hangul. Pixel grid
fitting and optional CFF conversion live in the adjacent hft tools.
"""

import argparse
from collections import Counter
import hashlib
from html import escape
import json
from pathlib import Path
import struct


MAGIC = b"Han Unified Font File 1.0"
HMKSM_SHA256 = "48a0138e1ec618bfc6c592783894617b1f1a4c2f2696f0912e8a21af767ad752"


def require(condition, message):
    if not condition:
        raise ValueError(message)


# Hanyang/Mapsi interpreter (HncBaseDraw.dll 0x28650) hint opcodes and their operand counts.
# 0x40/0x42 record per-axis stems, 0x41/0x43 are skipped, 0x44 toggles a flag; none moves the pen.
EXTENDED_HINTS = {0x40: 2, 0x41: 6, 0x42: 2, 0x43: 6, 0x44: 0}


def decode_outline(program, extended=False):
    """Return SVG contours and control-point bounds, without applying hinting.

    extended=True also accepts the Hanyang/Mapsi hint opcodes 0x40-0x44.
    """
    i = x = y = 0
    start = None
    paths, points, opcodes = [], [], Counter()
    hints = {}
    nodes = []
    hint_x = hint_y = 63

    def byte():
        nonlocal i
        require(i < len(program), "truncated outline operand")
        value = program[i]
        i += 1
        return value

    def number():
        value = byte()
        value = value if value < 128 else value - 256
        if value == -128:
            return int.from_bytes(bytes((byte(), byte())), "little", signed=True)
        if value >= 124:
            return 124 + (value - 124) * 256 + byte()
        if value <= -124:
            return -(124 + (-value - 124) * 256 + byte())
        return value

    def hint_values():
        count = byte()
        return [byte() | (byte() << 8) for _ in range(count)]

    def close():
        if paths and paths[-1][-1] != "Z":
            paths[-1].append("Z")

    require(bool(program), "empty outline")
    if program[0] == 0x20:
        byte()
        hints["x_values_raw_u16"] = hint_values()
        require(byte() == 0, "unsupported hint separator")
        hints["y_values_raw_u16"] = hint_values()
        require(byte() == 0x21, "unsupported hint grouping")
        groups = []
        for _ in range(byte()):
            groups.append([byte() for _ in range(byte())])
        require(sorted(v for g in groups for v in g) ==
                list(range(len(hints["x_values_raw_u16"]))), "invalid hint groups")
        hints["groups"] = groups

    while i < len(program):
        offset = i
        opcode = byte()
        opcodes[f"0x{opcode:02x}"] += 1
        if opcode == 0:
            require(i == len(program), "bytes after outline terminator")
            close()
            bounds = None
            if points:
                xs, ys = zip(*points)
                bounds = [min(xs), min(ys), max(xs), max(ys)]
            return {"paths": paths, "control_point_bounds": bounds,
                    "opcodes": dict(opcodes), "hints_unapplied": hints, "nodes": nodes}
        if opcode in (0x22, 0x23):
            selector = byte()
            if opcode == 0x23:
                hint_x = selector
            else:
                hint_y = selector
            continue
        if opcode == 4:
            require(start is not None, "close before move")
            close()
            x, y = start
            nodes.append([1, hint_x, hint_y, x, y, 0, 0, 0, 0])
            continue
        if opcode in (1, 2, 3, 5, 6, 7):
            dx = number() if opcode in (1, 3, 5, 7) else 0
            dy = number() if opcode in (2, 3, 6, 7) else 0
            if opcode in (1, 2, 3):
                close()
                x, y = x + dx, y + dy
                start = (x, y)
                paths.append([f"M{x},{y}"])
            else:
                require(start is not None, "line before move")
                x, y = x + dx, y + dy
                paths[-1].append(f"L{x},{y}")
            nodes.append([0 if opcode in (1, 2, 3) else 1, hint_x, hint_y, x, y, 0, 0, 0, 0])
            points.append((x, y))
        elif opcode in (9, 10, 11):
            require(start is not None, "curve before move")
            if opcode == 9:
                dx1, dy1, dx2, dy2, dx3, dy3 = number(), 0, number(), number(), 0, number()
            elif opcode == 10:
                dx1, dy1, dx2, dy2, dx3, dy3 = 0, number(), number(), number(), number(), 0
            else:
                dx1, dy1, dx2, dy2, dx3, dy3 = [number() for _ in range(6)]
            c1 = (x + dx1, y + dy1)
            c2 = (c1[0] + dx2, c1[1] + dy2)
            x, y = c2[0] + dx3, c2[1] + dy3
            paths[-1].append(f"C{c1[0]},{c1[1]} {c2[0]},{c2[1]} {x},{y}")
            nodes.append([2, hint_x, hint_y, x, y, *c1, *c2])
            points.extend((c1, c2, (x, y)))
        elif extended and opcode in EXTENDED_HINTS:
            values = [number() for _ in range(EXTENDED_HINTS[opcode])]
            hints.setdefault("stems_raw", []).append([opcode, *values])
        else:
            raise ValueError(f"unknown opcode 0x{opcode:02x} at 0x{offset:x}")
    raise ValueError("missing outline terminator")


def inspect_hft(data):
    """Validate observed container boundaries and decode every indexed record."""
    require(len(data) >= 0x200 and data.startswith(MAGIC), "unsupported HFT header")
    require(struct.unpack_from("<I", data, 0x24)[0] == len(data), "file length mismatch")
    require(data[0x200:0x200 + len(MAGIC)] == MAGIC, "unsupported secondary header")

    def unpack(fmt, offset, end):
        require(0 <= offset <= end <= len(data) and
                offset + struct.calcsize(fmt) <= end, "truncated HFT structure")
        return struct.unpack_from(fmt, data, offset)

    fingerprint = hashlib.sha256(data).hexdigest()
    family = data[0x2C:0x6C].split(b"\0", 1)[0].decode("johab")
    cursor = unpack("<I", 0x1AE, len(data))[0]
    require(cursor >= 0x200 + len(MAGIC), "invalid level offset")
    levels = []
    while cursor < len(data):
        size, tag, unknown, count, relative = unpack("<IHHHI", cursor, len(data))
        end = cursor + size
        require(size >= 14 and end <= len(data) and count > 0 and
                14 <= relative < size, "invalid level bounds")
        block_cursor = cursor + relative
        blocks = []
        for _ in range(count):
            size_b, kind, lo, hi, n = unpack("<IHHHH", block_cursor, end)
            end_b = block_cursor + size_b
            require(size_b >= 26 and end_b <= end and n > 0, "invalid block bounds")
            design_values = unpack("<5H", block_cursor + 12, end_b)
            map_size, mode = unpack("<HH", block_cursor + 22, end_b)
            base = block_cursor + 22 + map_size
            require(map_size >= 4 and base + 4 * n + 2 <= end_b, "invalid mapping bounds")
            pointers = unpack(f"<{n}I", base, end_b)
            prefix_at = base + 4 * n
            prefix_size = unpack("<H", prefix_at, end_b)[0]
            require(base + pointers[0] == prefix_at + 2 + prefix_size,
                    "unexpected pre-index record boundary")
            codes = None
            mapping = "unresolved"
            if mode in (1, 2):
                require(map_size == 4 + 2 * n, "unsupported explicit mapping")
                codes = unpack(f"<{n}H", block_cursor + 26, base)
                mapping = "explicit_johab"
            elif mode == 0xFFFF and n == 2350:
                require(map_size == 4, "unsupported dense mapping")
                mapping = "inferred_ks_x_1001_order"
            block = {"offset": block_cursor, "length": size_b, "kind": kind,
                     "code_range_raw": [lo, hi], "design_values_raw": design_values,
                     "design_units_per_em": design_values[0],
                     "initial_design_box": [design_values[1], design_values[2]-design_values[4],
                                            design_values[1]+design_values[3], design_values[2]],
                     "mapping_length": map_size, "mapping_mode": mode,
                     "pointer_base": base, "mapping": mapping,
                     "pre_index_record_length": prefix_size, "glyphs": []}
            if prefix_size == 36:
                widths = unpack("<18H", prefix_at + 2, end_b)
                require(widths[0] <= 8 and widths[9] <= 8, "invalid stem width counts")
                block["stem_widths"] = [list(widths[1:1+widths[0]]), list(widths[10:10+widths[9]])]
            if kind == 0x12 and mode == 0 and map_size >= 200:
                counts = unpack("<4B", block_cursor + 26, base)
                variants = [list(unpack("<32H", block_cursor + 30 + k * 64, base))
                            for k in range(3)]
                require(sum(sum(v) for v in variants) == n, "invalid component totals")
                block["component_counts_raw"] = counts
                block["component_variants"] = variants
                dimensions = list(unpack("<4B", block_cursor + 222, base))
                cells = dimensions[0] * dimensions[1] * dimensions[2]
                require(all(dimensions[:3]) and map_size == 300 + cells * 3,
                        "invalid component selector bounds")
                classes = [list(data[block_cursor+226+k*32:block_cursor+258+k*32]) for k in range(3)]
                require(all(v < dimensions[k] for k, row in enumerate(classes) for v in row),
                        "invalid component class")
                block["component_classes"] = classes
                block["component_dimensions"] = dimensions[:3]
                block["component_selectors"] = [list(data[block_cursor+322+k*cells:block_cursor+322+(k+1)*cells]) for k in range(3)]
            for index, pointer in enumerate(pointers):
                at = base + pointer
                require(at >= prefix_at + 2 + prefix_size, "pointer into header")
                length = unpack("<H", at, end_b)[0]
                expected_end = base + pointers[index + 1] if index + 1 < n else end_b
                require(at + 2 + length == expected_end, "glyph boundary mismatch")
                try:
                    glyph = decode_outline(data[at + 2:expected_end])
                except ValueError as error:
                    raise ValueError(f"block 0x{block_cursor:x}, glyph {index}: {error}") from error
                char = None
                if codes is not None:
                    try:
                        char = codes[index].to_bytes(2, "big").decode("johab")
                    except UnicodeDecodeError:
                        # Native PDF verifies this legacy PUA only for the audited font.
                        if fingerprint == HMKSM_SHA256 and codes[index] == 0xD3C5:
                            char = "\uf53a"
                elif mapping == "inferred_ks_x_1001_order":
                    char = bytes((0xB0 + index // 94, 0xA1 + index % 94)).decode("euc_kr")
                glyph.update(index=index, offset=at, length=length, char=char)
                if codes is not None:
                    glyph["code_raw"] = codes[index]
                block["glyphs"].append(glyph)
            blocks.append(block)
            block_cursor = end_b
        require(block_cursor == end, "unparsed level tail")
        levels.append({"offset": cursor, "length": size, "size_tag_raw": tag,
                       "unknown_raw": unknown, "blocks": blocks})
        cursor = end
    require(bool(levels), "no outline levels")
    return {"format": MAGIC.decode(), "family": family, "length": len(data),
            "sha256": fingerprint, "levels": levels,
            "limitations": ["Observed HFT 1.0 layout only; not a general HFT parser",
                            "Printing mapping, composition and 1em Hangul advance verified for HMKSM",
                            "Pixel fitting uses hft_hint; malformed hint selectors are rejected"]}


# Byte stream ciphers chosen by the 32-byte format string at header 0x134 (HncBaseDraw.dll SHA-256
# 969687aa…8145: Mapsi 0xAB450, Hanyang 0x27360/0xB1750). out = c ^ (r >> 8); r = add - (c + r) * 0x38C2.
# Human-format fonts use a per-font XOR key (0x250E0); every installed one decodes with key 0.
STREAM_CIPHERS = {
    b"Hangul Mapsi font for HWP 2.5".ljust(32, b"\0"): (0xA729, 0xE696),
    b"Hanyang outline font for HWP 2.1": (0xE696, 0xC863),
}


def record_cipher(data):
    return STREAM_CIPHERS.get(data[0x134:0x154])


def decrypt(data, key):
    r, add = key
    out = bytearray()
    for c in data:
        out.append(c ^ (r >> 8))
        r = (add - ((c + r) & 0xFFFF) * 0x38C2) & 0xFFFF
    return bytes(out)


def width_tables(data):
    """Advance tables between header pointers 0x1AA and 0x1AE: u32 length, u16 first, u16 last,
    u16 mode, then one width (mode 0) or one per code (mode 1). Other layouts stay raw."""
    at, end = struct.unpack_from("<II", data, 0x1AA)
    tables = []
    require(end <= len(data), "invalid width table")
    while at < end:
        require(at + 10 <= end, "invalid width table")
        size, lo, hi, mode = struct.unpack_from("<IHHH", data, at)
        require(size >= 10 and at + size <= end, "invalid width table")
        body = data[at + 10:at + size]
        table = {"first": lo, "last": hi, "mode": mode}
        if mode == 0 and len(body) == 2:
            table["width"] = struct.unpack("<H", body)[0]
        elif mode == 1 and hi >= lo and len(body) == 2 * (hi - lo + 1):
            table["widths"] = list(struct.unpack(f"<{hi - lo + 1}H", body))
        else:
            table["raw"] = body.hex()
        tables.append(table)
        at += size
    require(at == end, "width tables do not reach level data")
    return tables


def advance(tables, code):
    for t in tables:
        if t["first"] <= code <= t["last"]:
            if "widths" in t:
                return t["widths"][code - t["first"]]
            return t.get("width")
    return None


def composition(content, offsets):
    """Composition mapping (HncBaseDraw.dll 0xA9430): jamo counts, flags, u16[32] variant counts per
    group, class dimensions, class and selector tables, then for block kind 4 optional i16 x (flag bit 0)
    and y (bit 1) offsets for every component and cell."""
    require(len(content) >= 296, "invalid composition bounds")
    dims = list(content[196:199])
    require(all(dims), "invalid composition dimensions")
    cells = dims[0] * dims[1] * dims[2]
    # Unused jamo slots may hold 255; classes are checked when a syllable uses them.
    classes = [list(content[200 + 32 * k:232 + 32 * k]) for k in range(3)]
    at = 296 + 3 * cells
    table = {"jamo_counts_raw": list(content[:3]), "flags_raw": content[3], "dimensions": dims,
             "variants": [list(struct.unpack_from("<32H", content, 4 + 64 * k)) for k in range(3)],
             "classes": classes,
             "selectors": [list(content[296 + k * cells:296 + (k + 1) * cells]) for k in range(3)],
             "offsets": {}}
    for bit, axis in ((1, "x"), (2, "y")):
        if offsets and content[3] & bit:
            require(at + 6 * cells <= len(content), "invalid composition bounds")
            table["offsets"][axis] = list(struct.unpack_from(f"<{3 * cells}h", content, at))
            at += 6 * cells
    require(at == len(content), "invalid composition bounds")
    return table


def compose_hangul(table):
    """Parts of every modern syllable: [(component index, x offset, y offset)] (HncBaseDraw.dll 0xA9B99)."""
    _, vd, td = table["dimensions"]
    cells = len(table["selectors"][0])
    starts, total = [], 0
    for row in table["variants"]:
        starts.append([total + sum(row[:j]) for j in range(32)])
        total += sum(row)
    result = {}
    for code in range(0xAC00, 0xD7A4):
        n = code - 0xAC00
        jamo = [n // 588 + 1, n // 28 % 21 + 1, n % 28]
        cls = [table["classes"][k][j] for k, j in enumerate(jamo)]
        require(all(c < d for c, d in zip(cls, table["dimensions"])), "invalid component class")
        cell = (cls[0] * vd + cls[1]) * td + cls[2]
        parts = []
        for k, j in enumerate(jamo):
            if not j:
                continue
            variant = table["selectors"][k][cell]
            require(variant < table["variants"][k][j], "invalid component variant")
            x, y = (table["offsets"][a][k * cells + cell] if a in table["offsets"] else 0 for a in "xy")
            parts.append((starts[k][j] + variant, x, y))
        result[chr(code)] = parts
    return result


def _char(code):
    if 0x20 <= code < 0x7F:
        return chr(code)
    try:
        return code.to_bytes(2, "big").decode("johab") if code >= 0x8441 else None
    except UnicodeDecodeError:
        return None


def inspect_outlines(data, unicodes=None, alternates=None):
    """Decode every outline level of any HFT 1.0 file, largest size tag first.

    `unicodes` (hnc_code.hchar_unicodes) adds every code point Hancom draws with each glyph and
    `alternates` (hnc_code.hchar_alternates) the code points of Hancom's hchar->Unicode exceptions.

    The print path searches levels from the largest tag down, so a later level supplies what an
    earlier one lacks (HMKSM: 2,350 stored syllables at 512, components at 50). Levels whose blocks
    have a design size of 64 or less are pixel levels and are skipped. Block kind bit 0x10 drops the
    record box; the low nibble selects the code mapping (HncBaseDraw.dll 0xA9690/0xA9430/0xA9B10):
    0 consecutive codes, 1 sorted u16 codes (mode -1: built-in KS X 1001 Hangul order), 2 and 4
    jamo composition. Pointer 0 means no glyph (0xAAEB1); records end by their length field.
    """
    require(len(data) >= 0x200 and data.startswith(MAGIC), "unsupported HFT header")
    require(struct.unpack_from("<I", data, 0x24)[0] == len(data), "file length mismatch")
    key = record_cipher(data)
    tables = width_tables(data)
    raw = []
    cursor = struct.unpack_from("<I", data, 0x1AE)[0]
    while cursor < len(data):
        require(cursor + 14 <= len(data), "invalid level bounds")
        size, tag, _, count, relative = struct.unpack_from("<IHHHI", data, cursor)
        require(size >= 14 and cursor + size <= len(data) and count > 0, "invalid level bounds")
        raw.append((tag, cursor, cursor + size, count, relative))
        cursor += size
    require(cursor == len(data) and raw, "level chain does not reach file end")
    levels = []
    for tag, start, end, count, relative in sorted(raw, key=lambda r: (-r[0], r[1])):
        blocks = []
        block_cursor = start + relative
        for number in range(count):
            require(block_cursor + 22 <= end, "invalid block bounds")
            size_b, kind, lo, hi, n = struct.unpack_from("<IHHHH", data, block_cursor)
            # A last block may claim a few bytes past its level; its records are bounded by length.
            require(size_b >= 22 and n > 0 and (block_cursor + size_b <= end or number == count - 1),
                    "invalid block bounds")
            end_b = min(block_cursor + size_b, end)
            design = struct.unpack_from("<5h", data, block_cursor + 12)
            blocks.append((block_cursor, end_b, kind, lo, hi, n, design))
            block_cursor += size_b
        if all(b[6][0] <= 64 for b in blocks):
            continue
        level = {"size_tag_raw": tag, "offset": start, "blocks": []}
        for block_cursor, end_b, kind, lo, hi, n, design in blocks:
            nibble = kind & 0xF
            require(nibble <= 4, f"unsupported block kind 0x{kind:x}")
            block = {"kind": kind, "first_code": lo, "last_code": hi, "count": n,
                     "design_values_raw": design, "glyphs": []}
            base = block_cursor + 22
            codes = None
            if nibble in (1, 2, 4):
                require(base + 4 <= end_b, "invalid mapping bounds")
                size_m, mode = struct.unpack_from("<Hh", data, base)
                require(4 <= size_m and base + size_m <= end_b, "invalid mapping bounds")
                content = data[base + 4:base + size_m]
                block["mapping_mode_raw"] = mode
                if nibble == 1 and mode == -1:
                    require(n == 2350 and not content, "unsupported dense mapping")
                    codes = [int.from_bytes(bytes((0xB0 + i // 94, 0xA1 + i % 94)).decode("euc_kr").encode("johab"), "big")
                             for i in range(n)]
                elif nibble == 1:
                    require(mode >= 0 and len(content) == 2 * n, "unsupported explicit mapping")
                    codes = list(struct.unpack(f"<{n}H", content))
                else:
                    require(mode >= 0, "unsupported composition mapping")
                    block["composition"] = composition(content, nibble == 4)
                base += size_m
            require(base + 4 * n <= end_b, "invalid mapping bounds")
            boxed = not kind & 0x10
            head = 10 if boxed else 2
            for index, pointer in enumerate(struct.unpack_from(f"<{n}I", data, base)):
                if not pointer:
                    continue
                at = base + pointer
                require(base + 4 * n <= at and at + head <= end_b, "glyph boundary mismatch")
                length = struct.unpack_from("<H", data, at + head - 2)[0]
                require(at + head + length <= end_b, "glyph program overruns record")
                program = data[at + head:at + head + length]
                try:
                    glyph = decode_outline(decrypt(program, key) if key else program, extended=True)
                except ValueError as error:
                    raise ValueError(f"block 0x{block_cursor:x}, glyph {index}: {error}") from error
                glyph["index"] = index
                if boxed:
                    glyph["box_raw"] = struct.unpack_from("<4h", data, at)
                if "composition" not in block:
                    if codes is not None:
                        code = codes[index]
                    elif nibble == 3:
                        # 0xA9CCC: index = Johab bits 14-10 -> 9-5, bit 5 -> 10, bits 4-0 kept.
                        code = 0x8000 | (index >> 5 & 0x1F) << 10 | (index >> 10 & 1) << 5 | index & 0x1F
                    else:
                        code = lo + index
                    glyph.update(code_raw=code, char=_char(code), advance_raw=advance(tables, code))
                    if unicodes is not None:
                        glyph["unicode"] = unicodes.get(code, [])
                    if alternates and code in alternates:
                        glyph["unicode_alternate"] = alternates[code]
                block["glyphs"].append(glyph)
            level["blocks"].append(block)
        levels.append(level)
    require(bool(levels), "no outline level (pixel-only font)")
    return {"format": MAGIC.decode(), "family": data[0x2C:0x6C].split(b"\0", 1)[0].decode("johab", "replace"),
            "length": len(data), "sha256": hashlib.sha256(data).hexdigest(),
            "cipher": None if key is None else data[0x134:0x154].rstrip(b"\0").decode("ascii"),
            "width_tables": tables, "levels": levels,
            "limitations": ["Coordinates are raw HFT units; the print baseline offset is verified only "
                            "for HMKSM (77/512) and HMEPO (0)",
                            "code_raw is the font's own code space; char is set only for ASCII and Johab codes"]}


def modern_glyphs(report):
    """Take the stored dense syllables, then compose the remaining modern syllables."""
    blocks=[b for l in report["levels"] for b in l["blocks"]]
    stored=[b for b in blocks if b["mapping"] == "inferred_ks_x_1001_order"]
    require(len(stored)==1, "missing Hangul outline profile")
    result={g["char"]:{**g, "parts":[g], "block":stored[0]} for g in stored[0]["glyphs"] if g["char"] is not None}
    components=[b for b in blocks if "component_selectors" in b]
    if not components:
        return result
    require(len(components)==1, "ambiguous component block")
    comp=components[0];counts=comp["component_variants"];base=0;starts=[]
    for row in counts:
        starts.append([base+sum(row[:j]) for j in range(32)])
        base+=sum(row)
    classes=comp["component_classes"];_,vd,td=comp["component_dimensions"]
    for code in range(0xAC00,0xD7A4):
        char=chr(code)
        if char in result:
            continue
        n=code-0xAC00;indices=[n//588+1,n//28%21+1,n%28]
        cell=(classes[0][indices[0]]*vd+classes[1][indices[1]])*td+classes[2][indices[2]]
        parts=[]
        for k,j in enumerate(indices):
            variant=comp["component_selectors"][k][cell]
            if not j:
                require(variant==255, "nonempty null component")
                continue
            require(variant<counts[k][j], "invalid component variant")
            parts.append(comp["glyphs"][starts[k][j]+variant])
        result[char]={"char":char,"paths":[p for g in parts for p in g["paths"]],"parts":parts,"block":comp}
    return result


def render_sample(report, text):
    """Draw verified print outlines and modern Hangul compositions at 1em spacing."""
    require(bool(text), "sample needs text")
    glyphs=modern_glyphs(report)
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-32 -32 {len(text)*512+64} 576">',
             f'<title>{escape(text)} — unhinted print outline preview</title>',
             '<rect x="-32" y="-32" width="100%" height="100%" fill="white"/>']
    for index, char in enumerate(text):
        require(char in glyphs, f"sample character unavailable: {char}")
        path = " ".join(" ".join(p) for p in glyphs[char]["paths"])
        parts.append(f'<path transform="translate({index*512} 512) scale(1 -1)" d="{path}"/>')
    return "\n".join(parts + ["</svg>"])


def render_outlines(report, text, columns=16, limit=128):
    """Draw up to `limit` stored glyphs per level, then `text` composed by the first composition block."""
    blocks = [b for level in report["levels"] for b in level["blocks"]]
    em = max(b["design_values_raw"][0] for b in blocks)
    cells = []  # [(paths, [(dx, dy)] per path group)]
    for level in report["levels"]:
        stored = [g for b in level["blocks"] if "composition" not in b for g in b["glyphs"]]
        cells += [[(g["paths"], 0, 0)] for g in stored[:limit]]
        cells += [None] * (-len(cells) % columns)
    comp = next((b for b in blocks if "composition" in b), None)
    if comp is not None:
        parts_of = compose_hangul(comp["composition"])
        by_index = {g["index"]: g for g in comp["glyphs"]}
        for char in text:
            require(char in parts_of, f"sample character unavailable: {char}")
            require(all(i in by_index for i, _, _ in parts_of[char]), f"missing component: {char}")
            cells.append([(by_index[i]["paths"], x, y) for i, x, y in parts_of[char]])
    require(any(cells), "no decoded glyphs")
    rows = (len(cells) + columns - 1) // columns
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {columns * em} {rows * em * 3 // 2}">',
           f'<title>{escape(report["family"])} — unhinted outlines, raw HFT units</title>',
           '<rect width="100%" height="100%" fill="white"/>']
    for index, cell in enumerate(cells):
        x, y = index % columns * em, (index // columns) * em * 3 // 2 + em
        for paths, dx, dy in cell or []:
            path = " ".join(" ".join(p) for p in paths)
            out.append(f'<path transform="translate({x} {y}) scale(1 -1) translate({dx} {dy})" d="{path}"/>')
    return "\n".join(out + ["</svg>"])


def main():
    parser = argparse.ArgumentParser(description="HFT 1.0 읽기 전용 구조·윤곽선 분석")
    parser.add_argument("font", type=Path)
    parser.add_argument("--report", type=Path, required=True, help="JSON 출력 위치")
    parser.add_argument("--svg", type=Path, help="가상 글자 배열의 SVG 미리보기")
    parser.add_argument("--text", default="가나다라마바사휴먼명조")
    parser.add_argument("--outlines", action="store_true",
                        help="모든 HFT: 윤곽선 레벨 전체 해독(복호·매핑·조합·글자 폭 포함)")
    parser.add_argument("--code-dir", type=Path, help="--outlines와 함께: HOffice120/Bin/Code로 글리프별 Unicode 추가")
    parser.add_argument("--foundation-dll", type=Path, help="--code-dir와 함께: 옛한글 낱자모용 HncFoundation.dll")
    args = parser.parse_args()
    try:
        outputs = [p for p in (args.report, args.svg) if p is not None]
        resolved = [args.font.resolve()] + [p.resolve() for p in outputs]
        require(len(set(resolved)) == len(resolved), "입력과 출력 경로는 서로 달라야 함")
        if args.outlines:
            unicodes = alternates = None
            if args.code_dir:
                try:
                    from .hnc_code import hchar_alternates, hchar_unicodes, load_tables
                except ImportError:
                    from hnc_code import hchar_alternates, hchar_unicodes, load_tables
                code_tables = load_tables(args.code_dir, args.foundation_dll)
                unicodes, alternates = hchar_unicodes(code_tables), hchar_alternates(code_tables)
            report = inspect_outlines(args.font.read_bytes(), unicodes, alternates)
            svg = render_outlines(report, args.text) if args.svg else None
        else:
            report = inspect_hft(args.font.read_bytes())
            svg = render_sample(report, args.text) if args.svg else None
        glyphs = [g for level in report["levels"] for b in level["blocks"] for g in b["glyphs"]]
        count = len(glyphs)
        for glyph in glyphs:
            glyph["contours"] = len(glyph.pop("paths"))
            glyph.pop("nodes")
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        if args.svg:
            args.svg.parent.mkdir(parents=True, exist_ok=True)
            args.svg.write_text(svg, encoding="utf-8")
        print(f"{report['family']}: {count:,}개 윤곽선 해독, SHA-256 {report['sha256']}")
    except (ValueError, OSError, UnicodeError) as error:
        parser.exit(1, f"분석 실패: {error}\n")


if __name__ == "__main__":
    main()
