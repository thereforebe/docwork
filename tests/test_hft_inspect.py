import struct

import pytest

from tools.hft_inspect import MAGIC, decode_outline, inspect_hft, render_sample


def integer(value):
    if -123 <= value <= 123:
        return bytes((value & 255,))
    if abs(value) > 1147:
        return b'\x80' + struct.pack('<h', value)
    quotient, remainder = divmod(abs(value) - 124, 256)
    prefix = 124 + quotient
    return bytes((prefix if value > 0 else (-prefix & 255), remainder))


@pytest.mark.parametrize('value', [0, 123, 124, 379, 380, 1147, -123, -124, -379, -380, -1403])
def test_signed_variable_operands(value):
    result = decode_outline(b'\x03' + integer(value) + b'\0\0')
    assert result['paths'] == [[f'M{value},0', 'Z']]


def test_close_restores_contour_start():
    result = decode_outline(bytes([3, 10, 10, 7, 5, 0, 4, 3, 0, 5, 5, 2, 0]))
    assert result['paths'] == [['M10,10', 'L15,10', 'Z'], ['M10,15', 'L12,15', 'Z']]
    assert result['control_point_bounds'] == [10, 10, 15, 15]


@pytest.mark.parametrize(('opcode', 'operands', 'curve'), [
    (9, [1, 2, 3, 4], 'C1,0 3,3 3,7'),
    (10, [1, 2, 3, 4], 'C0,1 2,4 6,4'),
    (11, [1, 2, 3, 4, 5, 6], 'C1,2 4,6 9,12'),
])
def test_cubic_controls(opcode, operands, curve):
    result = decode_outline(bytes([3, 0, 0, opcode, *operands, 0]))
    assert result['paths'][0][1] == curve


def test_hint_group_lengths_and_optional_prefix():
    prefix = bytes([32, 2, 10, 0, 20, 0, 0, 1, 30, 0, 33, 2, 1, 1, 1, 0])
    result = decode_outline(prefix + bytes([34, 0, 35, 0, 3, 1, 2, 0]))
    assert result['hints_unapplied'] == {
        'x_values_raw_u16': [10, 20], 'y_values_raw_u16': [30], 'groups': [[1], [0]]}
    assert result['paths'][0][0] == 'M1,2'


@pytest.mark.parametrize('program', [b'', b'\x03', b'\x03\x7c', b'\x08', b'\0\0', b'\x04\0', b'\x05\x01\0'])
def test_bad_outline_rejected(program):
    with pytest.raises(ValueError):
        decode_outline(program)


def fixture(mode=1, count=2):
    programs = [bytes([3, 10, 10, 5, 20, 0]), bytes([3, 15, 15, 6, 10, 0])]
    programs = (programs * ((count + 1) // 2))[:count]
    records = b''.join(struct.pack('<H', len(p)) + p for p in programs)
    relative = 4 * count + 3
    offsets = []
    for program in programs:
        offsets.append(relative)
        relative += 2 + len(program)
    pointers = struct.pack(f'<{count}I', *offsets)
    default = b'\x01\0\0'
    mapping = (struct.pack('<HH', 4, mode) if mode == 0xFFFF else
               struct.pack('<HHHH', 8, mode, 0x8861, 0x8862))
    block_length = 22 + len(mapping) + len(pointers) + len(default) + len(records)
    block = struct.pack('<I4H5H', block_length, 0x11, 0x8441, 0xD3BD, count, 512, 0, 512, 512, 512)
    block += mapping + pointers + default + records
    level = struct.pack('<IHHHI', 14 + len(block), 512, 1, 1, 14) + block
    root = bytearray(0x228)
    root[:len(MAGIC)] = MAGIC
    root[0x200:0x200 + len(MAGIC)] = MAGIC
    root[0x2C:0x2E] = '가'.encode('johab')
    struct.pack_into('<I', root, 0x1AE, len(root))
    struct.pack_into('<I', root, 0x24, len(root) + len(level))
    return bytes(root) + level


def test_container_boundaries_and_explicit_codes():
    report = inspect_hft(fixture())
    block = report['levels'][0]['blocks'][0]
    assert [g['char'] for g in block['glyphs']] == ['가', '각']
    assert block['glyphs'][-1]['offset'] + block['glyphs'][-1]['length'] + 2 == report['length']
    assert report['family'] == '가'


def test_corrupt_pointer_rejected():
    data = bytearray(fixture())
    base = 0x228 + 14 + 30
    struct.pack_into('<I', data, base + 4, 10)
    with pytest.raises(ValueError, match='boundary mismatch'):
        inspect_hft(data)


def test_truncated_container_rejected():
    with pytest.raises(ValueError, match='length mismatch'):
        inspect_hft(fixture()[:-1])


def test_preview_does_not_substitute_missing_characters():
    with pytest.raises(ValueError):
        render_sample(inspect_hft(fixture(0xFFFF, 2350)), '힣')


def test_inferred_dense_order_and_preview():
    report = inspect_hft(fixture(0xFFFF, 2350))
    glyphs = report['levels'][0]['blocks'][0]['glyphs']
    assert glyphs[0]['char'] == '가'
    assert glyphs[-1]['char'] == '힝'
    assert render_sample(report, '가각').count('<path ') == 2


@pytest.mark.parametrize('value', [-32768, -1403, 1403, 32767])
def test_native_signed_word_escape(value):
    program = b'\x03\x80' + struct.pack('<h', value) + b'\0\0'
    assert decode_outline(program)['paths'] == [[f'M{value},0', 'Z']]


@pytest.mark.parametrize('program', [b'\x03\x80', b'\x03\x80\x85'])
def test_truncated_native_signed_word_escape(program):
    with pytest.raises(ValueError, match='truncated'):
        decode_outline(program)


def test_hint_selector_axes_and_close_nodes():
    result=decode_outline(bytes([35, 2, 34, 3, 3, 10, 20, 5, 4, 4, 0]))
    assert result["nodes"] == [[0,2,3,10,20,0,0,0,0],[1,2,3,14,20,0,0,0,0],[1,2,3,10,20,0,0,0,0]]


def test_modern_composition_and_dense_override():
    from tools.hft_inspect import modern_glyphs
    counts=[[0]+[1]*19+[0]*12,[0]+[1]*21+[0]*10,[0]+[1]*27+[0]*4]
    comp={"mapping":"unresolved","component_variants":counts,"component_dimensions":[1,1,2],
          "component_classes":[[0]*32,[0]*32,[0]+[1]*31],"component_selectors":[[0,0],[0,0],[255,0]],
          "glyphs":[{"index":j,"paths":[[f"M{j},0","Z"]]} for j in range(67)]}
    dense={"mapping":"inferred_ks_x_1001_order","glyphs":[{"char":"가","paths":[["M99,0","Z"]]}]}
    report={"levels":[{"blocks":[comp,dense]}]}
    result=modern_glyphs(report)
    assert len(result)==11172
    assert result["가"]["paths"]==[["M99,0","Z"]]
    assert [g["index"] for g in result["갂"]["parts"]]==[0,19,41]
    comp["component_selectors"][0][1]=1
    with pytest.raises(ValueError,match="variant"):
        modern_glyphs(report)


def test_verified_legacy_pua_and_design_box(monkeypatch):
    import hashlib
    import tools.hft_inspect as inspector
    data=bytearray(fixture(mode=2))
    struct.pack_into('<H',data,0x228+14+26,0xD3C5)
    assert inspector.inspect_hft(data)['levels'][0]['blocks'][0]['glyphs'][0]['char'] is None
    monkeypatch.setattr(inspector,'HMKSM_SHA256',hashlib.sha256(data).hexdigest())
    block=inspector.inspect_hft(data)['levels'][0]['blocks'][0]
    assert block['glyphs'][0]['char']=='\uf53a'
    assert block['design_units_per_em']==512
    assert block['initial_design_box']==[0,0,512,512]


def encrypt(plain, key):
    r, add = key
    out = bytearray()
    for p in plain:
        c = p ^ (r >> 8)
        out.append(c)
        r = (add - ((c + r) & 0xFFFF) * 0x38C2) & 0xFFFF
    return bytes(out)


HANYANG = b'Hanyang outline font for HWP 2.1'
MAPSI = b'Hangul Mapsi font for HWP 2.5'


LINE = bytes([3, 10, 10, 5, 20, 0])
DOWN = bytes([3, 15, 15, 6, 10, 0])
EM = (1000, 0, 1000, 1000, 1000)


def hft_block(kind, lo, hi, programs, mapping=b'', pointers=None, key=None, design=EM, extra=0):
    """One block; `pointers` lists record numbers (None = no glyph) when it differs from the records."""
    boxed = not kind & 0x10
    n = len(programs) if pointers is None else len(pointers)
    offsets, body, relative = [], b'', 4 * n
    for program in programs:
        data = encrypt(program, key) if key else program
        record = (struct.pack('<4h', -1, 900, 30, 40) if boxed else b'') + struct.pack('<H', len(data)) + data
        offsets.append(relative)
        relative += len(record)
        body += record
    table = offsets if pointers is None else [0 if p is None else offsets[p] for p in pointers]
    size = 22 + len(mapping) + 4 * n + len(body)
    return (struct.pack('<I4H5h', size + extra, kind, lo, hi, n, *design) + mapping
            + struct.pack(f'<{n}I', *table) + body)


def hft_level(tag, *blocks):
    body = b''.join(blocks)
    return struct.pack('<IHHHI', 14 + len(body), tag, 1, len(blocks), 14) + body


PIXEL = hft_level(17, hft_block(0x10, 0x41, 0x41, [LINE], design=(17, 0, 17, 8, 16)))


def hft_file(*levels, fmt=b'', widths=(500, 600)):
    root = bytearray(0x200)
    root[:len(MAGIC)] = MAGIC
    root[0x134:0x134 + len(fmt)] = fmt
    root += struct.pack(f'<IHHH{len(widths)}H', 10 + 2 * len(widths), 0x41, 0x40 + len(widths), 1, *widths)
    struct.pack_into('<II', root, 0x1AA, 0x200, len(root))
    data = bytes(root) + b''.join(levels)
    return data[:0x24] + struct.pack('<I', len(data)) + data[0x28:]


def boxed_fixture(fmt=b''):
    from tools.hft_inspect import STREAM_CIPHERS
    key = STREAM_CIPHERS.get(fmt.ljust(32, b'\0'))
    return hft_file(hft_level(1000, hft_block(0, 0x41, 0x42, [LINE, DOWN], key=key)), PIXEL, fmt=fmt)


def composition_mapping(dims=(1, 1, 1), classes=None, offsets_x=(10, 20, 30), flags=1, counts=(19, 21, 27)):
    """Kind-4 mapping: one variant per modern jamo, every class 0, one x offset per component."""
    cells = dims[0] * dims[1] * dims[2]
    variants = [[0] + [1] * c + [0] * (31 - c) for c in counts]
    classes = classes or [[0] * 32] * 3
    content = bytes([*counts, flags]) + b''.join(struct.pack('<32H', *row) for row in variants)
    content += bytes([*dims, 0]) + b''.join(bytes(row) for row in classes) + bytes(3 * cells)
    if flags & 1:
        content += struct.pack(f'<{3 * cells}h', *offsets_x)
    return struct.pack('<Hh', 4 + len(content), 111) + content


def test_extended_hint_opcodes_do_not_move_the_pen():
    program = (bytes([0x40]) + integer(5) + integer(-7) + b'\x03' + integer(1) + integer(2)
               + bytes([0x44, 0x41]) + b''.join(integer(v) for v in range(6)) + b'\0')
    result = decode_outline(program, extended=True)
    assert result['paths'] == [['M1,2', 'Z']]
    assert result['hints_unapplied']['stems_raw'] == [[0x40, 5, -7], [0x44], [0x41, 0, 1, 2, 3, 4, 5]]
    with pytest.raises(ValueError, match='unknown opcode 0x40'):
        decode_outline(program)
    with pytest.raises(ValueError, match='unknown opcode 0x08'):
        decode_outline(b'\x08\0', extended=True)


def test_stream_ciphers_match_native_data():
    from tools.hft_inspect import STREAM_CIPHERS, decrypt
    mapsi = STREAM_CIPHERS[MAPSI.ljust(32, b'\0')]
    # ENBASKVL.HFT space glyph: one encrypted byte that is the empty program.
    assert decrypt(b'\xa7', mapsi) == b'\0'
    plain = bytes(range(256))
    for key in STREAM_CIPHERS.values():
        assert decrypt(encrypt(plain, key), key) == plain


def test_record_cipher_needs_the_exact_format_string():
    from tools.hft_inspect import record_cipher
    def header(text):
        data = bytearray(0x200)
        data[0x134:0x134 + len(text)] = text
        return bytes(data)
    assert record_cipher(header(HANYANG)) == (0xE696, 0xC863)
    assert record_cipher(header(MAPSI)) == (0xA729, 0xE696)
    assert record_cipher(header(b'Human Font for HWP 2.1')) is None
    assert record_cipher(header(MAPSI + b'x')) is None
    assert record_cipher(header(b'')) is None


@pytest.mark.parametrize('fmt', [b'', HANYANG, MAPSI])
def test_boxed_outlines_skip_pixel_levels(fmt):
    from tools.hft_inspect import inspect_outlines
    report = inspect_outlines(boxed_fixture(fmt))
    assert report['cipher'] == (fmt.decode() if fmt else None)
    [level] = report['levels']
    assert level['size_tag_raw'] == 1000
    [block] = level['blocks']
    assert [(g['code_raw'], g['char']) for g in block['glyphs']] == [(0x41, 'A'), (0x42, 'B')]
    assert [g['paths'] for g in block['glyphs']] == [[['M10,10', 'L30,10', 'Z']], [['M15,15', 'L15,25', 'Z']]]
    assert [g['advance_raw'] for g in block['glyphs']] == [500, 600]
    assert block['glyphs'][0]['box_raw'] == (-1, 900, 30, 40)


def test_boxed_program_must_fit_record():
    from tools.hft_inspect import inspect_outlines
    data = bytearray(boxed_fixture())
    struct.pack_into('<H', data, 0x20E + 14 + 22 + 8 + 8, 99)
    with pytest.raises(ValueError, match='overruns'):
        inspect_outlines(bytes(data))


def test_pixel_only_font_rejected():
    from tools.hft_inspect import inspect_outlines
    with pytest.raises(ValueError, match='pixel-only'):
        inspect_outlines(hft_file(PIXEL))


def test_unboxed_records_and_missing_glyph_pointer():
    from tools.hft_inspect import inspect_outlines
    block = hft_block(0x10, 0x41, 0x43, [LINE, DOWN], pointers=[0, None, 1])
    [glyph_a, glyph_c] = inspect_outlines(hft_file(hft_level(1000, block)))['levels'][0]['blocks'][0]['glyphs']
    assert (glyph_a['code_raw'], glyph_c['code_raw']) == (0x41, 0x43)
    assert 'box_raw' not in glyph_a and glyph_c['paths'] == [['M15,15', 'L15,25', 'Z']]


def test_explicit_codes_and_builtin_ks_order():
    from tools.hft_inspect import inspect_outlines
    codes = [0x8861, 0x8862]
    explicit = hft_block(0x11, 0x8441, 0xD3BD, [LINE, DOWN], mapping=struct.pack('<Hh2H', 8, 2, *codes))
    dense = hft_block(0x11, 0x8000, 0xFFFF, [LINE], mapping=struct.pack('<Hh', 4, -1), pointers=[0] * 2350)
    levels = inspect_outlines(hft_file(hft_level(512, dense), hft_level(1000, explicit)))['levels']
    assert [lv['size_tag_raw'] for lv in levels] == [1000, 512]
    assert [g['char'] for g in levels[0]['blocks'][0]['glyphs']] == ['가', '각']
    stored = levels[1]['blocks'][0]['glyphs']
    assert (stored[0]['char'], stored[-1]['char'], stored[0]['code_raw']) == ('가', '힝', 0x8861)
    bad = hft_block(0x11, 0x8000, 0xFFFF, [LINE], mapping=struct.pack('<Hh', 4, -2))
    with pytest.raises(ValueError, match='explicit mapping'):
        inspect_outlines(hft_file(hft_level(1000, bad)))


def test_jamo_composition_with_offsets():
    from tools.hft_inspect import compose_hangul, inspect_outlines
    block = hft_block(4, 0x8000, 0xFFFF, [LINE] * 67, mapping=composition_mapping())
    [block] = inspect_outlines(hft_file(hft_level(1000, block)))['levels'][0]['blocks']
    assert len(block['glyphs']) == 67 and 'code_raw' not in block['glyphs'][0]
    parts = compose_hangul(block['composition'])
    assert len(parts) == 11172
    assert parts['가'] == [(0, 10, 0), (19, 20, 0)]
    assert parts['힣'] == [(18, 10, 0), (39, 20, 0), (66, 30, 0)]


def test_unused_class_slot_may_be_invalid():
    from tools.hft_inspect import composition, compose_hangul
    classes = [[0] * 32, [0] * 22 + [255] * 10, [0] * 32]
    table = composition(composition_mapping(classes=classes)[4:], True)
    assert len(compose_hangul(table)) == 11172
    classes[1][21] = 255
    with pytest.raises(ValueError, match='component class'):
        compose_hangul(composition(composition_mapping(classes=classes)[4:], True))
    with pytest.raises(ValueError, match='composition bounds'):
        composition(composition_mapping()[4:-2], True)


def test_bit_split_johab_index_codes():
    from tools.hft_inspect import inspect_outlines
    block = hft_block(0x13, 0x8000, 0xFFFF, [LINE], pointers=[None] * 33 + [0])
    [glyph] = inspect_outlines(hft_file(hft_level(1000, block)))['levels'][0]['blocks'][0]['glyphs']
    assert (glyph['index'], glyph['code_raw']) == (33, 0x8401)


def test_last_block_may_claim_bytes_past_its_level():
    from tools.hft_inspect import inspect_outlines
    tail = hft_block(0, 0x41, 0x41, [LINE], extra=4)
    assert inspect_outlines(hft_file(hft_level(1000, tail)))['levels'][0]['blocks'][0]['glyphs']
    with pytest.raises(ValueError, match='block bounds'):
        inspect_outlines(hft_file(hft_level(1000, tail, hft_block(0, 0x42, 0x42, [DOWN]))))


def test_width_table_modes_and_bounds():
    from tools.hft_inspect import advance, width_tables
    root = bytearray(0x200)
    tables = (struct.pack('<IHHHH', 12, 0x8441, 0xD3BD, 0, 512) + struct.pack('<IHHH2H', 14, 0x20, 0x21, 1, 250, 300)
              + struct.pack('<IHHH4B', 14, 0x30, 0x31, 2, 1, 2, 3, 4))
    struct.pack_into('<II', root, 0x1AA, 0x200, 0x200 + len(tables))
    parsed = width_tables(bytes(root) + tables)
    assert [advance(parsed, c) for c in (0xE000, 0x8441, 0x21, 0x30, 0x40)] == [None, 512, 300, None, None]
    assert parsed[2]['raw'] == '01020304'
    struct.pack_into('<I', root, 0x1AE, 0x200 + len(tables) + 2)
    with pytest.raises(ValueError, match='width table'):
        width_tables(bytes(root) + tables + b'\0\0')
