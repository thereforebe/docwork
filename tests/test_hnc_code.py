import hashlib
import struct

import pytest

import tools.hnc_code as hnc
from tools.hnc_code import MISSING, hchar_alternates, hchar_unicodes, load_tables, unicode_to_hchar

SIZES = {'u300_gen.dat': (0x4000, 2), 'u300_cjk.dat': (0x6F00, 2), 'u300_com.dat': (0xD00, 2),
         'u300_pua.dat': (0x1900, 8)}


def write_table(path, name, cells, count, cell):
    head = f'File name : {name}\r\nData count : {count}        \r\n'.encode()
    path.joinpath(name).write_bytes(head + cells)


def code_dir(tmp_path, gen=None, cjk=None, com=None, pua=None, u2h=(), h2u=()):
    for name, values in (('u300_gen.dat', gen), ('u300_cjk.dat', cjk), ('u300_com.dat', com)):
        count, cell = SIZES[name]
        table = [MISSING] * count
        for index, value in (values or {}).items():
            table[index] = value
        write_table(tmp_path, name, struct.pack(f'<{count}H', *table), count, cell)
    entries = [(MISSING, 0, 0, 0)] * 0x1900
    for index, value in (pua or {}).items():
        entries[index] = (value, 0x3442, 0, 0)
    write_table(tmp_path, 'u300_pua.dat', b''.join(struct.pack('<4H', *e) for e in entries), 0x1900, 8)
    for name, pairs in (('u300_u2h.dat', u2h), ('u300_h2u.dat', h2u)):
        write_table(tmp_path, name, b''.join(struct.pack('<HH', *p) for p in pairs), len(pairs), 4)
    return tmp_path


def foundation(tmp_path, jamo):
    """Smallest PE the RVA walk accepts: one section mapping RVA 0xC0000 at file offset 0x200."""
    data = bytearray(0x200 + 0x10000)
    struct.pack_into('<I', data, 0x3C, 0x40)
    data[0x40:0x44] = b'PE\0\0'
    struct.pack_into('<HH', data, 0x44, 0x14C, 1)
    struct.pack_into('<H', data, 0x40 + 20, 0)
    struct.pack_into('<8sIIII', data, 0x58, b'.rdata', 0x10000, 0xC0000, 0x10000, 0x200)
    table = list(jamo) + [0] * (308 - len(jamo))
    struct.pack_into('<308H', data, 0x200 + 0xCF3E0 - 0xC0000, *table)
    path = tmp_path / 'HncFoundation.dll'
    path.write_bytes(bytes(data))
    return path


def test_range_rules_and_exceptions(tmp_path):
    tables = load_tables(code_dir(
        tmp_path, gen={0x41: 0x41, 0x3131: 0x3521}, u2h=[(0x2192, 0x3446), (0xA002, 0x2004)],
        cjk={0x4F3D - 0x3400: 0x4000, 0x6C01: 0x4001, 0x6D01: 0x4002},
        com={1: 0x2001, 0x701: 0x2002, 0x801: 0x2003, 0xCFF: 0x2005}, pua={1: 0x1F54}))
    expected = {'A': 0x41, '→': 0x3446, '伽': 0x4000, '꜁': 0x4001, '更': 0x4002,
                'ꀁ': 0x2001, 'ꠁ': 0x2002, 'ﬁ': 0x2003, '￿': 0x2005, 'ꀂ': 0x2004,
                '': 0x1F54, '가': 0x8861, '힣': 0xD3BD, 'ㄱ': 0x3521}
    assert {c: unicode_to_hchar(tables, ord(c)) for c in expected} == expected
    assert all(unicode_to_hchar(tables, u) is None for u in range(0xD800, 0xE000))  # hchar_unicodes relies on this
    for missing in ('B', '￾', 'ᄀ', 'ᄓ', '', '一'):
        assert unicode_to_hchar(tables, ord(missing)) is None


def test_old_jamo_needs_the_verified_dll(tmp_path, monkeypatch):
    codes = code_dir(tmp_path)
    jamo = [0] * 0x22 + [0x1113]
    jamo[5] = 0x3165
    jamo[0] = 0x1100
    dll = foundation(tmp_path, jamo)
    with pytest.raises(ValueError, match='verified'):
        load_tables(codes, dll)
    monkeypatch.setattr(hnc, 'FOUNDATION_SHA256', hashlib.sha256(dll.read_bytes()).hexdigest())
    tables = load_tables(codes, dll)
    # Index 0x22: bits 5-8 move to 10-13, bits 0-4 stay.
    assert unicode_to_hchar(tables, 0x1113) == 0x8402
    assert unicode_to_hchar(tables, 0x3165) == 0x8005  # compatibility jamo falls back to the table
    assert unicode_to_hchar(tables, 0x1100) is None  # modern lone jamo is outside the old ranges


def test_table_size_and_count_are_checked(tmp_path):
    codes = code_dir(tmp_path)
    data = (codes / 'u300_com.dat').read_bytes()
    (codes / 'u300_com.dat').write_bytes(data[:-2])
    with pytest.raises(ValueError, match='u300_com.dat'):
        load_tables(codes)


def test_reverse_maps_and_inspector_fields(tmp_path):
    from tests.test_hft_inspect import boxed_fixture
    from tools.hft_inspect import inspect_outlines
    tables = load_tables(code_dir(tmp_path, gen={0x41: 0x41, 0xC0: 0x41}, h2u=[(0x42, 0x25)]))
    unicodes, alternates = hchar_unicodes(tables), hchar_alternates(tables)
    assert unicodes[0x41] == [0x41, 0xC0] and 0x42 not in unicodes
    assert alternates == {0x42: [0x25]}
    glyphs = inspect_outlines(boxed_fixture(), unicodes, alternates)['levels'][0]['blocks'][0]['glyphs']
    assert [(g['unicode'], g.get('unicode_alternate')) for g in glyphs] == [([0x41, 0xC0], None), ([], [0x25])]
