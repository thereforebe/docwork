import struct

import pytest

pytest.importorskip('fontTools')

from tests.test_hft_inspect import HANYANG, LINE, composition_mapping, hft_block, hft_file, hft_level
from tests.test_hnc_code import code_dir
from tools.hft_build import build_group, group_files
from tools.hft_inspect import STREAM_CIPHERS
from tools.hnc_code import hchar_alternates, hchar_unicodes, load_tables

HUMAN = b'Human Font for HWP 2.1'


def named(data, name, weight=4, italic=0, em=1000, descent=0):
    data = bytearray(data)
    raw = name.encode('johab')
    data[0x2C:0x2C + len(raw)] = raw
    struct.pack_into('<H', data, 0x17A, em)
    struct.pack_into('<H', data, 0x18C, weight)
    struct.pack_into('<H', data, 0x194, descent)
    data[0x158] = italic
    return bytes(data)


def test_language_files_merge_into_one_font(tmp_path):
    from fontTools.ttLib import TTFont
    key = STREAM_CIPHERS[HANYANG]
    latin = named(hft_file(hft_level(1000, hft_block(0, 0x41, 0x42, [LINE, LINE], key=key)), fmt=HANYANG),
                  '바탕', weight=7)
    hangul = named(hft_file(hft_level(1000, hft_block(4, 0x8000, 0xFFFF, [LINE] * 67, mapping=composition_mapping())),
                            fmt=HUMAN), '바탕', weight=7, descent=122)
    other = named(latin, '돋움')
    for name, data in (('EN.HFT', latin), ('KO.HFT', hangul), ('X.HFT', other)):
        (tmp_path / name).write_bytes(data)
    groups = group_files(tmp_path.glob('*.HFT'))
    assert {k: [n for n, _ in v] for k, v in groups.items()} == {
        ('바탕', 7, False): ['EN.HFT', 'KO.HFT'], ('돋움', 4, False): ['X.HFT']}

    codes = tmp_path / 'code'
    codes.mkdir()
    tables = load_tables(code_dir(codes, gen={0x41: 0x41}, h2u=[(0x42, 0x25)]))
    entry = build_group(groups['바탕', 7, False], hchar_unicodes(tables), hchar_alternates(tables), tmp_path / 'out')
    assert (entry['file'], entry['style'], entry['weight'], entry['glyphs']) == ('HFT-KO.ttf', 'Bold', 700, 11174)
    with TTFont(tmp_path / 'out' / entry['file']) as font:
        cmap = font.getBestCmap()
        glyf, hmtx = font['glyf'], font['hmtx']
        # Alternate code 0x42 fills '%' because no primary mapping claims it.
        a, percent = cmap[ord('A')], cmap[ord('%')]
        assert a != percent and set(cmap) == {ord('A'), ord('%'), *range(0xAC00, 0xD7A4)}
        # Hanyang: baseline 0.15 em (150) below the outline origin.
        assert list(glyf[a].getCoordinates(glyf)[0]) == [(10, -140), (30, -140)]
        assert hmtx[a] == (500, 10) and hmtx[percent] == (600, 10)
        syllable = glyf[cmap[ord('가')]]
        assert syllable.isComposite() and [(c.x, c.y) for c in syllable.components] == [(10, 0), (20, 0)]
        # Human font with a header descent: no baseline shift; Hangul without a width is 1 em.
        assert list(glyf[syllable.components[0].glyphName].getCoordinates(glyf)[0]) == [(10, 10), (30, 10)]
        assert hmtx[cmap[ord('가')]][0] == 1000 and cmap[ord('힣')]
        assert font['OS/2'].usWeightClass == 700 and font['head'].macStyle == 1
        assert font['name'].getName(1, 3, 1, 0x412).toUnicode() == '바탕'


def test_drawing_after_close_starts_a_new_contour():
    from tools.hft_build import _outline
    glyph = _outline({'paths': [['M0,0', 'L10,0', 'L10,10', 'Z', 'L20,20', 'Z']], 'scale': 1, 'shift': 0})
    coordinates, ends, _ = glyph.getCoordinates(None)
    assert list(coordinates) == [(0, 0), (10, 0), (10, 10), (0, 0), (20, 20)] and list(ends) == [2, 4]


def test_language_files_with_different_weights_are_one_face(tmp_path):
    key = STREAM_CIPHERS[HANYANG]
    latin = hft_file(hft_level(1000, hft_block(0, 0x41, 0x42, [LINE, LINE], key=key)), fmt=HANYANG)
    hangul = hft_file(hft_level(1000, hft_block(4, 0x8000, 0xFFFF, [LINE] * 67, mapping=composition_mapping())), fmt=HUMAN)
    files = {'ENPG.HFT': named(latin, '필기', weight=2), 'HGPG.HFT': named(hangul, '필기', weight=4, descent=122),
             'ENX.HFT': named(latin, '산세리프'), 'ENXB.HFT': named(latin, '산세리프', weight=7)}
    for name, data in files.items():
        (tmp_path / name).write_bytes(data)
    groups = group_files(tmp_path.glob('*.HFT'))
    assert {k: [n for n, _ in v] for k, v in groups.items()} == {
        ('필기', 4, False): ['ENPG.HFT', 'HGPG.HFT'],
        ('산세리프', 4, False): ['ENX.HFT'], ('산세리프', 7, False): ['ENXB.HFT']}

    codes = tmp_path / 'code'
    codes.mkdir()
    tables = load_tables(code_dir(codes, gen={0x41: 0x41}))
    entry = build_group(groups['필기', 4, False], hchar_unicodes(tables), hchar_alternates(tables), tmp_path / 'out', 4)
    assert (entry['file'], entry['style'], entry['weight']) == ('HFT-HGPG.ttf', 'Regular', 400)


def test_stored_and_composed_hangul_for_one_code_in_one_level_fails():
    from tools.hft_build import file_glyphs
    stored = hft_block(0, 0x8861, 0x8861, [LINE])  # johab '가'
    composed = hft_block(4, 0x8000, 0xFFFF, [LINE] * 67, mapping=composition_mapping())
    with pytest.raises(ValueError, match='order unverified'):
        file_glyphs(named(hft_file(hft_level(1000, stored, composed), fmt=HUMAN), '바탕', descent=122), 'KO.HFT')
    # In separate levels the larger level wins as before.
    glyphs, _ = file_glyphs(named(hft_file(hft_level(1000, stored), hft_level(900, composed), fmt=HUMAN), '바탕', descent=122), 'KO.HFT')
    assert 'paths' in glyphs[0x8861] and 'parts' in glyphs[0x8862]
