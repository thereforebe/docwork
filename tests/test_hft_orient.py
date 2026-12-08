import pytest

pytest.importorskip('fontTools')

from fontTools.pens.areaPen import AreaPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import newTable

from tools.hft_orient import fill_samples, fix_glyf


def square(x0, y0, x1, y1, cw):
    pts = [(x0, y0), (x0, y1), (x1, y1), (x1, y0)]  # clockwise in y-up
    return pts if cw else pts[::-1]


def ring(x0, y0, x1, y1, inset, reverse=False):
    # TrueType-correct: outer clockwise, hole counter-clockwise.
    return [square(x0, y0, x1, y1, not reverse), square(x0 + inset, y0 + inset, x1 - inset, y1 - inset, reverse)]


def make_glyf(**glyphs):
    glyf = newTable('glyf')
    glyf.glyphOrder = list(glyphs)
    glyf.glyphs = {}
    for name, contours in glyphs.items():
        pen = TTGlyphPen(None)
        for pts in contours:
            pen.moveTo(pts[0])
            for p in pts[1:]:
                pen.lineTo(p)
            pen.closePath()
        glyf.glyphs[name] = pen.glyph()  # array('B') flags, as in hft_build
    return glyf


def areas(glyph, glyf):
    pen = AreaPen(glyf)
    glyph.draw(pen, glyf)
    return pen.value


def test_mixed_glyph_is_fixed():
    a, b = ring(100, 100, 400, 400, 60), ring(500, 100, 800, 400, 60, reverse=True)
    glyf = make_glyf(g=a + b)
    alone = make_glyf(g=a)
    before = fill_samples(glyf['g'], glyf)
    assert fix_glyf(glyf) == (1, 2, [])
    assert fill_samples(glyf['g'], glyf) == before
    assert areas(glyf['g'], glyf) == pytest.approx(2 * areas(alone['g'], alone))


def test_wholly_reversed_glyph_is_left_alone():
    glyf = make_glyf(g=ring(500, 100, 800, 400, 60, reverse=True))
    coords = list(glyf['g'].coordinates)
    assert fix_glyf(glyf) == (0, 0, [])
    assert list(glyf['g'].coordinates) == coords


def test_overlapping_contours_are_not_reversed():
    glyf = make_glyf(g=[square(100, 100, 500, 500, True), square(300, 100, 700, 500, False)])
    coords = list(glyf['g'].coordinates)
    changed, _, kept = fix_glyf(glyf)
    assert changed == 0 or kept == ['g']
    assert list(glyf['g'].coordinates) == coords
