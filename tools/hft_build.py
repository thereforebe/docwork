"""Merge the outline HFT files that share a Hancom face name, weight and slant into one TrueType font.

Hancom splits one HFT face over language files (Hangul, Latin, symbols, hanja, Japanese ...). The merged font
keeps the HFT names in its name table and maps Unicode through Hancom's own code tables (hnc_code), so a
document face Hancom draws with HFT can be displayed with the same outlines. It is a display substitute only:
documents keep their HFT face entries. Requires fonttools. Output contains font outlines: keep it outside Git.
"""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
from pathlib import Path
import re
import struct

try:
    from .hft_inspect import advance, compose_hangul, inspect_outlines, require
    from .hft_orient import fix_glyf
    from .hnc_code import hchar_alternates, hchar_unicodes, load_tables
except ImportError:
    from hft_inspect import advance, compose_hangul, inspect_outlines, require
    from hft_orient import fix_glyf
    from hnc_code import hchar_alternates, hchar_unicodes, load_tables

UNITS = 1000
HUMAN = b"Human Font for HWP 2.1"


def header(data):
    """Face name (0x2C), base family (0x6C), weight (0x18C: 4 normal, 7 bold) and italic flag (0x158)."""
    require(len(data) >= 0x200, "unsupported HFT header")
    text = lambda a, b: data[a:b].split(b"\0", 1)[0].decode("johab", "replace").strip()
    name = text(0x2C, 0x6C)
    return {"name": name, "family": text(0x6C, 0x8C) or name,
            "weight": struct.unpack_from("<H", data, 0x18C)[0], "italic": bool(data[0x158])}


def baseline(data, em):
    """Print baseline above the outline origin, in design units.

    Hancom PDFs: HMKSM 77/512 and Hanyang symbols 150/1000, 180/1200 (0.15 em); HCI Poppy 0, a Human
    font whose header descent (0x194) is set. Mapsi fonts follow the 0.15 em rule unverified.
    """
    human = data[0x134:0x134 + len(HUMAN)] == HUMAN
    return 0 if human and struct.unpack_from("<H", data, 0x194)[0] else round(em * 0.15)


def file_glyphs(data, source):
    """hchar -> glyph of one file: stored outlines from the largest level down, then composed modern Hangul.

    Returns (glyphs, components). A glyph holds an outline {"paths", "scale", "shift"} or composite
    "parts" [(component key, dx, dy)] in output units, plus its advance in output units.
    """
    report = inspect_outlines(data)
    head_em = struct.unpack_from("<H", data, 0x17A)[0]
    require(head_em > 0, "missing header design size")
    # Hancom PDF advances are width table x 1000 / header design size; codes without a width are 1 em.
    width = lambda code: round((advance(report["width_tables"], code) or head_em) * UNITS / head_em)
    glyphs, components = {}, {}
    for level in report["levels"]:
        # shortcut: within one level blocks are taken in file order; no known font mixes a stored and a composed
        # Hangul block for the same code in one level, so the order Hancom uses there is unverified. The require
        # below fails such a font (manifest "failed"); when one shows up, check its Hancom PDF and pick the order.
        stored, composed = set(), set()
        for number, block in enumerate(level["blocks"]):
            em = block["design_values_raw"][0]
            shape = lambda g: {"paths": g["paths"], "scale": UNITS / em, "shift": baseline(data, em)}
            if "composition" not in block:
                stored.update(g["code_raw"] for g in block["glyphs"])
                for g in block["glyphs"]:
                    if g["code_raw"] not in glyphs:
                        glyphs[g["code_raw"]] = {**shape(g), "advance": width(g["code_raw"])}
                continue
            by_index = {g["index"]: g for g in block["glyphs"]}
            for char, parts in compose_hangul(block["composition"]).items():
                code = int.from_bytes(char.encode("johab"), "big")
                composed.add(code)
                if code in glyphs or not all(i in by_index for i, _, _ in parts):
                    continue
                keys = []
                for i, x, y in parts:
                    key = (source, level["offset"], number, i)
                    components.setdefault(key, shape(by_index[i]))
                    keys.append((key, round(x * UNITS / em), round(y * UNITS / em)))
                glyphs[code] = {"parts": keys, "advance": width(code)}
        require(not stored & composed, f"level {level['offset']}: stored and composed Hangul share codes (order unverified)")
    return glyphs, components


def _outline(shape):
    from fontTools.pens.cu2quPen import Cu2QuPen
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    target = TTGlyphPen(None)
    pen = Cu2QuPen(target, max_err=0.5)  # output units; Hancom's own PDF output is rounded to 1 unit
    scale, shift = shape["scale"], shape["shift"]
    for contour in shape["paths"]:
        start = closed = None
        for command in contour:
            nums = [int(v) for v in re.findall(r"-?\d+", command[1:])]
            points = [(nums[j] * scale, (nums[j + 1] - shift) * scale) for j in range(0, len(nums), 2)]
            if closed and command[0] in "LC":
                # Drawing after a close starts a new contour at the closed one's start (SVG and HncBaseDraw).
                pen.moveTo(start)
                closed = False
            if command[0] == "M":
                pen.moveTo(points[0])
                start = points[0]
            elif command[0] == "L":
                pen.lineTo(points[0])
            elif command[0] == "C":
                pen.curveTo(*points)
            else:
                pen.closePath()
                closed = True
    return target.glyph()


def build_group(sources, unicodes, alternates, out_dir, weight=None):
    """Merge [(file name, bytes)] of one face into out_dir/HFT-<main file>.ttf and return its manifest entry.

    weight is the face's header weight digit (group_files key); by default the first file's.

    The first file (sorted by name) wins a code two files both draw. Primary Unicode mappings come first;
    Hancom's alternate hchar->Unicode codes fill only code points no glyph claims.
    """
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.ttLib import TTFont
    head = header(sources[0][1])
    weight = head["weight"] if weight is None else weight
    glyphs, components, provider, skipped, conflicts = {}, {}, {}, [], 0
    for name, data in sources:
        try:
            found, parts = file_glyphs(data, name)
        except ValueError as error:  # pixel-only and unsupported files leave the rest of the face usable
            skipped.append({"file": name, "error": str(error)})
            continue
        for code, glyph in found.items():
            if code in glyphs:
                conflicts += 1
            else:
                glyphs[code], provider[code] = glyph, name
        components.update(parts)
    require(glyphs, "no outline glyphs")
    cmap = {}
    for table in (unicodes, alternates):
        for code in sorted(glyphs):
            for u in table.get(code, ()):
                cmap.setdefault(u, code)
    first = {}
    for u in sorted(cmap):
        first.setdefault(cmap[u], u)
    used = sorted(first, key=first.get)  # glyph order by Unicode keeps cmap format 4 within its limits
    require(used, "no glyph has a Unicode mapping")
    main = Counter(provider[code] for code in used).most_common(1)[0][0]
    ps_name = "HFT-" + re.sub(r"[^A-Za-z0-9]", "", Path(main).stem)
    keys = sorted({k for code in used for k, _, _ in glyphs[code].get("parts", ())})
    component_names = {key: f"c{n}" for n, key in enumerate(keys)}
    order = [".notdef"] + [f"h{code:04X}" for code in used] + list(component_names.values())
    require(len(order) <= 0xFFFF, "too many glyphs for one font")
    outlines, advances = {".notdef": TTGlyphPen(None).glyph()}, {".notdef": UNITS // 2}
    for code in used:
        glyph = glyphs[code]
        if "parts" in glyph:
            pen = TTGlyphPen(set(component_names.values()))
            for key, dx, dy in glyph["parts"]:
                pen.addComponent(component_names[key], (1, 0, 0, 1, dx, dy))
            outlines[f"h{code:04X}"] = pen.glyph()
        else:
            outlines[f"h{code:04X}"] = _outline(glyph)
        advances[f"h{code:04X}"] = glyph["advance"]
    for key, name in component_names.items():
        outlines[name], advances[name] = _outline(components[key]), 0

    builder = FontBuilder(UNITS, isTTF=True)
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap({u: f"h{code:04X}" for u, code in cmap.items()})
    builder.setupGlyf(outlines)
    glyf = builder.font["glyf"]
    metrics = {}
    for name in order:
        glyph = glyf[name]
        glyph.recalcBounds(glyf)
        metrics[name] = (advances[name], glyph.xMin if glyph.numberOfContours else 0)
    builder.setupHorizontalMetrics(metrics)
    drawn = [glyf[name] for name in order if glyf[name].numberOfContours]
    top = max([850] + [g.yMax for g in drawn])
    bottom = min([-150] + [g.yMin for g in drawn])
    builder.setupHorizontalHeader(ascent=top, descent=bottom, lineGap=0)
    bold = weight >= 7
    style = {(False, False): "Regular", (True, False): "Bold",
             (False, True): "Italic", (True, True): "Bold Italic"}[bold, head["italic"]]
    digest = hashlib.sha256(b"".join(hashlib.sha256(d).digest() for _, d in sources)).hexdigest()[:16]
    both = lambda text: {"en": text, "ko": text}
    builder.setupNameTable({"familyName": both(head["family"]), "styleName": style, "fullName": both(head["name"]),
                            "psName": ps_name, "uniqueFontIdentifier": f"{ps_name}-{digest}",
                            "version": "Version 1.0"}, mac=False)
    builder.setupOS2(usWeightClass=min(max(weight * 100, 100), 900),
                     fsSelection=(1 if head["italic"] else 0) | (32 if bold else 0) | (0 if bold or head["italic"] else 64),
                     sTypoAscender=850, sTypoDescender=-150, sTypoLineGap=0,
                     usWinAscent=top, usWinDescent=-bottom,
                     ulCodePageRange1=(1 << 19) | (1 if all(u in cmap for u in range(32, 127)) else 0))
    builder.font["head"].macStyle = (1 if bold else 0) | (2 if head["italic"] else 0)
    builder.setupPost(keepGlyphNames=False)
    # FreeType synthetic bold turns reversed rings into outline-only glyphs (see tools/hft_orient.py).
    reoriented = fix_glyf(glyf)[0]
    out_dir.mkdir(parents=True, exist_ok=True)
    output = out_dir / f"{ps_name}.ttf"
    builder.save(output)
    with TTFont(output) as check:
        require(len(check.getBestCmap()) == len(cmap) and check["maxp"].numGlyphs == len(order),
                "font round-trip failed")
    return {"file": output.name, "name": head["name"], "family": head["family"], "style": style,
            "weight": weight * 100, "italic": head["italic"],
            "sources": [name for name, _ in sources], "skipped": skipped, "glyphs": len(used),
            "unicodes": len(cmap), "unmapped": len(glyphs) - len(used), "conflicts": conflicts, "reoriented": reoriented,
            "bytes": output.stat().st_size}


def group_files(paths):
    """(base family, weight, italic) -> [(file name, bytes)] sorted by file name.

    The base family (0x6C) groups language files whose face name (0x2C) is mislabelled: HGJGT.HFT, the
    Hangul file of 한양중고딕, is named "한양중고딕 Italic" although its italic flag is clear.
    """
    groups = defaultdict(list)
    for path in sorted(paths, key=lambda p: p.name.upper()):
        data = path.read_bytes()
        head = header(data)
        groups[head["family"], head["weight"], head["italic"]].append((path.name, data))
    # Language files of one face name can carry different weights (필기: ENPG.HFT 2, HGPG.HFT 4). Weight groups whose
    # files all differ in language (file name prefix EN, HG, JP, ...) are one face: merge them under the Hangul (HG)
    # file's weight. Regular/Bold pairs share a language prefix and stay separate faces.
    faces = defaultdict(list)
    for family, weight, italic in groups:
        faces[family, italic].append(weight)
    for (family, italic), weights in faces.items():
        prefixes = [name[:2].upper() for w in weights for name, _ in groups[family, w, italic]]
        if len(weights) < 2 or len(set(prefixes)) < len(prefixes):
            continue
        keep = next((w for w in weights if any(n[:2].upper() == "HG" for n, _ in groups[family, w, italic])),
                    max(weights))
        merged = [item for w in weights for item in groups.pop((family, w, italic))]
        groups[family, keep, italic] = sorted(merged, key=lambda item: item[0].upper())
    return groups


def main():
    parser = argparse.ArgumentParser(description="같은 글꼴 이름의 언어별 HFT를 TTF 하나로 합치기(화면 대체용)")
    parser.add_argument("fonts", type=Path, help="HFT 폴더(HOffice120/Shared/Fonts)")
    parser.add_argument("code_dir", type=Path, help="HOffice120/Bin/Code 폴더")
    parser.add_argument("out_dir", type=Path, help="TTF와 manifest.json 출력 폴더(Git 밖)")
    parser.add_argument("--foundation-dll", type=Path, help="옛한글 낱자모용 HOffice120/Bin/HncFoundation.dll")
    parser.add_argument("--only", action="append", help="이 글꼴 이름만(여러 번 지정 가능)")
    args = parser.parse_args()
    try:
        require(args.out_dir.resolve() not in (args.fonts.resolve(), args.code_dir.resolve()),
                "출력 폴더는 입력 폴더와 달라야 함")
        tables = load_tables(args.code_dir, args.foundation_dll)
        unicodes, alternates = hchar_unicodes(tables), hchar_alternates(tables)
        groups = group_files(p for p in args.fonts.iterdir() if p.suffix.upper() == ".HFT")
        fonts, failed = [], []
        for (name, weight, italic), sources in sorted(groups.items()):
            if args.only and name not in args.only:
                continue
            try:
                fonts.append(build_group(sources, unicodes, alternates, args.out_dir, weight))
            except ValueError as error:
                failed.append({"name": name, "weight": weight * 100, "italic": italic,
                               "sources": [n for n, _ in sources], "error": str(error)})
        manifest = {"fonts": fonts, "failed": failed}
        args.out_dir.mkdir(parents=True, exist_ok=True)
        (args.out_dir / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"TTF {len(fonts)}개 생성, 실패 {len(failed)}개: {args.out_dir}")
    except (ValueError, OSError, ImportError) as error:
        parser.exit(1, f"합치기 실패: {error}\n")


if __name__ == "__main__":
    main()
