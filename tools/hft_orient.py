"""Make TrueType contour directions consistent with the fill they already produce.

Some HFT outlines store a ring (for example the Hangul final ㅇ in 영·정·장 of 한양중고딕) counter-clockwise outside and
clockwise inside. The nonzero fill is still right, so plain text looks normal, but FreeType's synthetic bold
(FT_Outline_EmboldenXY, used by CanvasKit for bold without a Bold file) takes the glyph orientation from one contour
and then carves every stroke inward: the glyph shows as an outline only (NAS·Mac·iPad, 2026-11-05).

The fix keeps the filled area and, only in glyphs that mix both directions, reverses the contours whose filled side is
on the left (TrueType wants it on the right). Usage: python tools/hft_orient.py <font.ttf|.woff2>... rewrites the files in place (keep a copy first);
`--check` only counts. Requires fonttools[woff]. Font files contain outlines: keep them outside Git.
"""

import argparse
import array
import math
from pathlib import Path


def _flags_like(old, values):
    """Same container as the glyph had: TTFont-loaded glyphs use bytearray, TTGlyphPen glyphs (hft_build) array('B')."""
    return array.array(old.typecode, values) if isinstance(old, array.array) else bytearray(values)


def _flatten(glyph, glyf):
    """Contours of a simple glyph as point lists with on/off flags resolved into straight segments (quadratic split)."""
    coords, ends, flags = glyph.getCoordinates(glyf)
    contours, start = [], 0
    for end in ends:
        pts = [(coords[i], flags[i] & 1) for i in range(start, end + 1)]
        start = end + 1
        if not pts:
            contours.append([])
            continue
        # Expand implied on-curve points between two off-curve points, then sample each quadratic.
        expanded = []
        for i, (p, on) in enumerate(pts):
            q, qon = pts[(i + 1) % len(pts)]
            expanded.append((p, on))
            if not on and not qon:
                expanded.append((((p[0] + q[0]) / 2, (p[1] + q[1]) / 2), 1))
        first = next((i for i, (_, on) in enumerate(expanded) if on), None)
        if first is None:
            contours.append([p for p, _ in expanded])
            continue
        expanded = expanded[first:] + expanded[:first]
        poly, i = [], 0
        while i < len(expanded):
            p, _ = expanded[i]
            poly.append(p)
            n1, on1 = expanded[(i + 1) % len(expanded)]
            if not on1:
                n2 = expanded[(i + 2) % len(expanded)][0]
                for t in (0.25, 0.5, 0.75):
                    poly.append(((1 - t) ** 2 * p[0] + 2 * (1 - t) * t * n1[0] + t * t * n2[0],
                                 (1 - t) ** 2 * p[1] + 2 * (1 - t) * t * n1[1] + t * t * n2[1]))
                i += 2
            else:
                i += 1
        contours.append(poly)
    return contours


def _winding(contours, x, y):
    w = 0
    for poly in contours:
        for i in range(len(poly)):
            (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % len(poly)]
            if y0 <= y < y1 and (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0) > 0:
                w += 1
            elif y1 <= y < y0 and (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0) < 0:
                w -= 1
    return w


def _filled_side(contours, poly):
    """+1 if the fill lies right of this contour's direction, -1 if left, 0 if no edge decides it."""
    votes = 0
    edges = sorted(range(len(poly)), key=lambda i: -math.dist(poly[i], poly[(i + 1) % len(poly)]))[:6]
    for i in edges:
        (x0, y0), (x1, y1) = poly[i], poly[(i + 1) % len(poly)]
        length = math.dist((x0, y0), (x1, y1))
        if length < 4:
            continue
        mx, my, nx, ny = (x0 + x1) / 2, (y0 + y1) / 2, (y1 - y0) / length, -(x1 - x0) / length  # (nx, ny) = right
        right = _winding(contours, mx + nx * 1.5, my + ny * 1.5) != 0
        left = _winding(contours, mx - nx * 1.5, my - ny * 1.5) != 0
        if right != left:
            votes += 1 if right else -1
    return (votes > 0) - (votes < 0)


def reorient(glyph, glyf):
    """Reverse the contours of a simple glyph whose fill is on the left. Returns the number reversed."""
    if glyph.isComposite() or glyph.numberOfContours <= 0:
        return 0
    contours = _flatten(glyph, glyf)
    sides = [_filled_side(contours, poly) if len(poly) >= 3 else 0 for poly in contours]
    wrong = [n for n, side in enumerate(sides) if side < 0]
    if not wrong or 1 not in sides:
        # A glyph reversed as a whole is harmless: FreeType takes the orientation from the total area.
        return 0
    from fontTools.ttLib.tables._g_l_y_f import GlyphCoordinates
    coords, flags = list(glyph.coordinates), list(glyph.flags)
    start = 0
    for n, end in enumerate(glyph.endPtsOfContours):
        if n in wrong:
            # Keep the start point, reverse the rest: same shape, opposite direction.
            idx = [start] + list(range(end, start, -1))
            coords[start:end + 1] = [coords[i] for i in idx]
            flags[start:end + 1] = [flags[i] for i in idx]
        start = end + 1
    glyph.coordinates = GlyphCoordinates(coords)
    glyph.flags = _flags_like(glyph.flags, flags)
    return len(wrong)


def fill_samples(glyph, glyf, step=16):
    """Nonzero fill on a grid, to prove that reorient() kept the drawn area."""
    contours = _flatten(glyph, glyf) if not glyph.isComposite() and glyph.numberOfContours > 0 else []
    if not contours:
        return ()
    xs = [p[0] for c in contours for p in c]; ys = [p[1] for c in contours for p in c]
    return tuple(_winding(contours, x + 0.5, y + 0.5) != 0
                 for y in range(int(min(ys)), int(max(ys)) + 1, step) for x in range(int(min(xs)), int(max(xs)) + 1, step))


def fix_glyf(glyf):
    from fontTools.ttLib.tables._g_l_y_f import GlyphCoordinates
    changed, contours, kept = 0, 0, []
    for name in glyf.keys():
        glyph = glyf[name]
        if glyph.isComposite() or glyph.numberOfContours <= 0:
            continue
        coords, flags = list(glyph.coordinates), list(glyph.flags)
        reversed_count = reorient(glyph, glyf)
        if not reversed_count:
            continue
        new_coords, new_flags, after = list(glyph.coordinates), list(glyph.flags), fill_samples(glyph, glyf)
        glyph.coordinates, glyph.flags = GlyphCoordinates(coords), _flags_like(glyph.flags, flags)
        if fill_samples(glyph, glyf) != after:
            # Overlapping contours (for example ☜): a reversal would change the drawn area, so keep the original.
            kept.append(name)
            continue
        glyph.coordinates, glyph.flags = GlyphCoordinates(new_coords), _flags_like(glyph.flags, new_flags)
        changed += 1
        contours += reversed_count
    return changed, contours, kept


def fix_font(path, check=False):
    from fontTools.ttLib import TTFont
    font = TTFont(path)
    if "glyf" not in font:
        return 0, 0, []
    changed, contours, kept = fix_glyf(font["glyf"])
    if changed and not check:
        font.save(path)
    return changed, contours, kept


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("fonts", nargs="+", type=Path)
    parser.add_argument("--check", action="store_true", help="count only, do not write")
    args = parser.parse_args()
    for path in args.fonts:
        changed, contours, kept = fix_font(path, args.check)
        print(f"{path.name}\tglyphs {changed}\tcontours {contours}\tkept {len(kept)} {' '.join(kept[:8])}", flush=True)


if __name__ == "__main__":
    main()
