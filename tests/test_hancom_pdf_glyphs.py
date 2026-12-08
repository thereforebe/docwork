import csv
import json
from pathlib import Path

from pypdf import PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    FloatObject,
    NameObject,
    NumberObject,
    RectangleObject,
)

from tools.hancom_pdf_glyphs import check, extract, process, select


def _name(value):
    return NameObject(value)


def _array(values):
    return ArrayObject(NumberObject(v) if isinstance(v, int) else FloatObject(v) if isinstance(v, float) else v
                       for v in values)


def _stream(writer, data: bytes):
    stream = DecodedStreamObject()
    stream.set_data(data)
    return writer._add_object(stream)


def _to_unicode(writer, body: str):
    return _stream(writer, (
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n"
        f"{body}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n"
    ).encode())


def _type0(writer):
    """한/글 PDF 모양의 Identity-H 글꼴. 1=가(500), 2=A(600), 3=fi(500), 4=옮길 글자 없음, 10~12=0~2(250)."""
    cid = DictionaryObject({
        _name("/Type"): _name("/Font"),
        _name("/Subtype"): _name("/CIDFontType2"),
        _name("/BaseFont"): _name("/ABCDEF+TestSans"),
        _name("/DW"): NumberObject(1000),
        _name("/W"): _array([1, _array([500, 600, 500]), 10, 12, 250]),
    })
    cmap = ("1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n"
            "3 beginbfchar\n<0001> <AC00>\n<0002> <0041>\n<0003> <00660069>\nendbfchar\n"
            "1 beginbfrange\n<000A> <000C> <0030>\nendbfrange")
    return writer._add_object(DictionaryObject({
        _name("/Type"): _name("/Font"),
        _name("/Subtype"): _name("/Type0"),
        _name("/BaseFont"): _name("/ABCDEF+TestSans"),
        _name("/Encoding"): _name("/Identity-H"),
        _name("/DescendantFonts"): _array([writer._add_object(cid)]),
        _name("/ToUnicode"): _to_unicode(writer, cmap),
    }))


def _simple(writer):
    """ToUnicode 없는 단일 바이트 글꼴. 공백 250, A 600, B와 나머지 500."""
    widths = [250] + [500] * 32 + [600, 500]  # 32..66
    return writer._add_object(DictionaryObject({
        _name("/Type"): _name("/Font"),
        _name("/Subtype"): _name("/TrueType"),
        _name("/BaseFont"): _name("/Plain"),
        _name("/Encoding"): _name("/WinAnsiEncoding"),
        _name("/FirstChar"): NumberObject(32),
        _name("/LastChar"): NumberObject(66),
        _name("/Widths"): _array(widths),
    }))


def _type3(writer):
    """FontMatrix 0.002인 Type3 글꼴. 0=X, 1=Y, 2=옮길 글자 없음. 폭 300은 글자 크기 1당 0.6이다."""
    procs = DictionaryObject({_name(f"/g{i}"): _stream(writer, b"300 0 d0") for i in range(3)})
    return writer._add_object(DictionaryObject({
        _name("/Type"): _name("/Font"),
        _name("/Subtype"): _name("/Type3"),
        _name("/Name"): _name("/T1"),
        _name("/FontBBox"): _array([0, 0, 500, 500]),
        _name("/FontMatrix"): _array([0.002, 0, 0, 0.002, 0, 0]),
        _name("/CharProcs"): procs,
        _name("/Encoding"): DictionaryObject({
            _name("/Type"): _name("/Encoding"),
            _name("/Differences"): _array([0, _name("/g0"), _name("/g1"), _name("/g2")]),
        }),
        _name("/FirstChar"): NumberObject(0),
        _name("/LastChar"): NumberObject(2),
        _name("/Widths"): _array([300, 300, 300]),
        _name("/ToUnicode"): _to_unicode(writer, (
            "1 begincodespacerange\n<00> <FF>\nendcodespacerange\n"
            "2 beginbfchar\n<00> <0058>\n<01> <0059>\nendbfchar")),
    }))


def _page(writer, box, content: bytes, fonts, rotate=0):
    page = writer.add_blank_page(width=box[2] - box[0], height=box[3] - box[1])
    page[_name("/MediaBox")] = RectangleObject(box)
    if rotate:
        page[_name("/Rotate")] = NumberObject(rotate)
    page[_name("/Resources")] = DictionaryObject({
        _name("/Font"): DictionaryObject({_name(key): font for key, font in fonts.items()}),
    })
    page[_name("/Contents")] = _stream(writer, content)


def _write(writer, path: Path) -> Path:
    with open(path, "wb") as f:
        writer.write(f)
    return path


def _hancom_like(path: Path) -> Path:
    """y를 뒤집은 cm과 Tm, Tz·TJ 간격·Tc, x가 뒤로 가는 run 경계, 기울임꼴(밀림) Tm."""
    writer = PdfWriter()
    content = (b"q 0.5 0 0 -0.5 0 841 cm BT /F1 20 Tf 1 0 0 -1 100 200 Tm 50 Tz "
               b"[<0001> -500 <0002>] TJ 2 Tc <000A> Tj ET "
               b"BT 1 0 0 -1 60 200 Tm <00030004> Tj ET BT 1 0 0.333 -1 200 200 Tm <0002> Tj ET Q")
    _page(writer, [0, 0, 595, 841], content, {"/F1": _type0(writer)})
    return _write(writer, path)


def _moves(path: Path) -> Path:
    """mediabox 원점이 (10, 20)인 쪽에서 Td·Tw·Ts."""
    writer = PdfWriter()
    content = b"BT /F2 10 Tf 30 40 Td (A B) Tj 0 -12 Td 5 Tw (A B) Tj 3 Ts (A) Tj ET"
    _page(writer, [10, 20, 310, 420], content, {"/F2": _simple(writer)})
    return _write(writer, path)


def _rotated(path: Path) -> Path:
    """/Rotate 90 쪽. 표시 좌표에서 똑바로 선 Type3 글자와, 표시 좌표에서 누운 글자 1개."""
    writer = PdfWriter()
    content = b"BT /F3 10 Tf 0 1 -1 0 20 30 Tm <000102> Tj ET BT /F3 10 Tf 1 0 0 1 50 50 Tm <00> Tj ET"
    _page(writer, [0, 0, 200, 100], content, {"/F3": _type3(writer)}, rotate=90)
    return _write(writer, path)


def test_flipped_ctm_and_text_matrix_give_top_left_origins_with_tj_tz_and_tc(tmp_path: Path):
    doc, stats, _ = extract(_hancom_like(tmp_path / "a.pdf"))

    # 원점 (100, 200)은 cm을 거쳐 사용자 공간 (50, 741), 왼쪽 위 기준 (50, 100)이 된다. 크기는 20 × 0.5.
    # 가: 폭 500 → 20×0.5=10, TJ -500 → 10, Tz 50%로 글자 공간 10, cm 0.5배로 5pt. A: 폭 600 → 3pt.
    # 0은 A 뒤 55+3=58에서 시작한다. 두 번째 BT는 x가 뒤로 가므로 새 run이고, fi는 (10+Tc 2)×0.5×0.5=3pt 나아간다.
    # 기울임꼴 A는 기준선이 같으므로 같은 run에 이어진다(원점 (200, 200) → (100, 100)).
    assert doc == {"pages": 1, "layout": [{"width": 595.0, "height": 841.0, "runs": [
        {"font": "TestSans", "size": 10.0, "y": 100.0, "x": [50.0, 55.0, 58.0], "text": "가A0", "cs": [0.5, 0.5]},
        {"font": "TestSans", "size": 10.0, "y": 100.0, "x": [30.0, 33.0, 100.0], "text": "fi\ufffdA", "len": [2, 1, 1],
         "cs": [0.5, 0.5]},
    ], "lines": [], "rects": [], "images": [], "content_scale": [0.5, 0.5]}]}
    assert (stats["glyphs"], stats["unmapped"], stats["skipped"]) == (6, 1, 0)


def test_td_tw_and_rise_on_a_page_with_an_offset_mediabox(tmp_path: Path):
    path = _moves(tmp_path / "b.pdf")
    doc, stats, firsts = extract(path)

    # 쪽 왼쪽 위는 사용자 공간 (10, 420)이다. 공백 폭 2.5에 Tw 5가 더해지는 것은 둘째 줄뿐이다.
    assert doc["layout"][0]["runs"] == [
        {"font": "Plain", "size": 10.0, "y": 380.0, "x": [20.0, 26.0, 28.5], "text": "A B", "cs": [1.0, 1.0]},
        {"font": "Plain", "size": 10.0, "y": 392.0, "x": [20.0, 26.0, 33.5], "text": "A B", "cs": [1.0, 1.0]},
        {"font": "Plain", "size": 10.0, "y": 389.0, "x": [38.5], "text": "A", "cs": [1.0, 1.0]},
    ]
    assert (doc["layout"][0]["width"], doc["layout"][0]["height"]) == (300.0, 400.0)
    assert firsts == [(30.0, 40.0)]
    lowest, counted, same = check(path, doc, firsts)
    assert (counted, same) == (1, 1)


def test_rotate_90_type3_widths_and_skipped_glyphs(tmp_path: Path):
    doc, stats, _ = extract(_rotated(tmp_path / "c.pdf"))

    # 표시 좌표는 x' = y, y' = x다. Type3 폭 300 × 0.002 × 10 = 6pt씩 나아간다.
    assert doc["layout"] == [{"width": 100.0, "height": 200.0, "runs": [
        {"font": "Type3", "size": 10.0, "y": 20.0, "x": [30.0, 36.0, 42.0], "text": "XY\ufffd", "cs": [1.0, 1.0]},
    ], "lines": [], "rects": [], "images": [], "content_scale": [1.0, 1.0]}]
    assert (stats["glyphs"], stats["unmapped"], stats["skipped"]) == (3, 1, 1)


def test_select_and_process_write_one_json_per_distinct_pdf(tmp_path: Path):
    pdf = _moves(tmp_path / "b.pdf")
    with open(tmp_path / "manifest.tsv", "w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, delimiter="\t")
        writer.writerow(["doc", "pdf", "pdf_sha256", "grade"])
        writer.writerow(["x.hwp", "b.pdf", "ab" * 32, "A"])
        writer.writerow(["x.hwpx", "b.pdf", "ab" * 32, "A"])
        writer.writerow(["y.hwp", "broken.pdf", "cd" * 32, "A"])
        writer.writerow(["z.hwp", "b.pdf", "ef" * 32, "B"])
    (tmp_path / "broken.pdf").write_bytes(b"not a pdf")
    out = tmp_path / "out"
    out.mkdir()

    chosen = select(tmp_path, "A")
    rows = [process((path, out, pdf_id, False))[0] for pdf_id, path in chosen.items()]

    assert chosen == {"abababababababab": pdf, "cdcdcdcdcdcdcdcd": tmp_path / "broken.pdf"}
    assert rows[0] == {"id": "abababababababab", "pages": 1, "glyphs": 7, "unmapped": 0, "skipped": 0, "error": ""}
    assert rows[1]["error"] == "pdf_error"
    assert json.loads((out / "abababababababab.json").read_text(encoding="utf-8"))["pages"] == 1


def _shapes(path: Path) -> Path:
    """선분·채운 사각형·클립 안 그림이 있는 쪽(mediabox 0 0 200 100, 표시 y = 100 − y)."""
    writer = PdfWriter()
    image = DecodedStreamObject()
    image.set_data(b"\x00")
    image.update({_name("/Type"): _name("/XObject"), _name("/Subtype"): _name("/Image"),
                  _name("/Width"): NumberObject(1), _name("/Height"): NumberObject(1),
                  _name("/ColorSpace"): _name("/DeviceGray"), _name("/BitsPerComponent"): NumberObject(8)})
    content = (
        # cm으로 2배 키운 0.5 두께 가로선과 세로선(두께 1pt), 곡선이 낀 경로의 곧은 선분.
        b"q 2 0 0 2 0 0 cm 0.5 w 10 10 m 40 10 l S 10 10 m 10 30 l S Q "
        b"0 0 m 5 5 l 5 6 5 7 6 8 c S "
        # re로 채운 사각형, 한/글처럼 m과 l 4개로 닫은 사각형, 곡선이라 사각형이 아닌 채우기.
        b"20 80 100 1 re f 30 60 m 130 60 l 130 58 l 30 58 l 30 60 l h f* "
        b"0 0 m 1 1 2 2 3 0 c f "
        # 클립(m l l l h W* n) 안에서 cm + Do: 그림 사각형 (50, 40)~(150, 70)을 클립 x 60~120으로 자른다.
        b"q 60 20 m 120 20 l 120 70 l 60 70 l h W* n q 100 0 0 30 50 30 cm /Im1 Do Q Q "
        # 클립이 풀린 뒤의 그림은 그대로.
        b"q 10 0 0 5 0 0 cm /Im1 Do Q")
    _page(writer, [0, 0, 200, 100], content, {})
    page = writer.pages[0]
    page[_name("/Resources")][_name("/XObject")] = DictionaryObject({_name("/Im1"): writer._add_object(image)})
    return _write(writer, path)


def test_lines_filled_rects_and_clipped_images(tmp_path: Path):
    (page,) = extract(_shapes(tmp_path / "d.pdf"))[0]["layout"]
    assert page["lines"] == [[20.0, 80.0, 80.0, 80.0, 1.0], [20.0, 80.0, 20.0, 40.0, 1.0], [0.0, 100.0, 5.0, 95.0, 1.0]]
    assert page["rects"] == [[20.0, 19.0, 100.0, 1.0], [30.0, 40.0, 100.0, 2.0]]
    assert page["images"] == [[60.0, 40.0, 60.0, 30.0], [0.0, 95.0, 10.0, 5.0]]
    assert page["runs"] == []
    assert page["content_scale"] == [2.0, 2.0]  # BT가 없는 쪽: 첫 그리기 연산(S) 시점의 CTM


def test_content_scale_is_ctm_at_first_bt(tmp_path: Path):
    writer = PdfWriter()
    # BT보다 앞선 선(S)과 그림(Do)이 있어도 첫 BT 시점 CTM을 쓴다. 한/글이 줄인 쪽의 배율이다.
    content = (b"q 0 0 m 595 0 l 595 841 l h W* n 10 10 m 20 10 l S 0.11993 0 0 -0.11987 0 841 cm BT /F2 10 Tf 1 0 0 -1 100 100 Tm "
               b"(A) Tj ET Q q 0.12 0 0 -0.12 0 841 cm BT /F2 10 Tf (B) Tj ET Q")
    _page(writer, [0, 0, 595, 841], content, {"/F2": _simple(writer)})
    _page(writer, [0, 0, 595, 841], b"q 0.12 0 0 -0.12 0 841 cm BT /F2 10 Tf (A) Tj ET Q", {"/F2": _simple(writer)})
    _page(writer, [0, 0, 595, 841], b"q 0 0 m 1 1 l h W* n Q", {})
    layout = extract(_write(writer, tmp_path / "e.pdf"))[0]["layout"]
    assert [page["content_scale"] for page in layout] == [[0.11993, 0.11987], [0.12, 0.12], None]


def test_run_breaks_when_ctm_scale_changes_on_a_page(tmp_path: Path):
    writer = PdfWriter()
    # 한/글처럼 한 쪽 안에서 두 번째 BT의 CTM 배율이 바뀐다. Tm으로 크기·기준선을 맞춰 cs만 다르게 한다.
    # 첫 BT: 0.5 cm × 2 Tm → 원점 (10, 10), 크기 10. 둘째 BT: 1 cm × 1 Tm → 원점 (30, 10), 크기 10.
    content = (b"q 0.5 0 0 -0.5 0 100 cm BT /F2 10 Tf 2 0 0 -2 20 20 Tm (A) Tj ET Q "
               b"q 1 0 0 -1 0 100 cm BT /F2 10 Tf 1 0 0 -1 30 10 Tm (AB) Tj ET Q")
    _page(writer, [0, 0, 200, 100], content, {"/F2": _simple(writer)})
    (page,) = extract(_write(writer, tmp_path / "f.pdf"))[0]["layout"]
    assert page["runs"] == [
        {"font": "Plain", "size": 10.0, "y": 10.0, "x": [10.0], "text": "A", "cs": [0.5, 0.5]},
        {"font": "Plain", "size": 10.0, "y": 10.0, "x": [30.0, 36.0], "text": "AB", "cs": [1.0, 1.0]},
    ]
    assert page["content_scale"] == [0.5, 0.5]  # 쪽 값은 첫 BT 그대로(하위 호환)


def test_widths_fields_for_tz_tc_tj_w_range_and_text_matrix_scale(tmp_path: Path):
    writer = PdfWriter()
    # cm 0.5 × Tm 가로 2 → hx 1, 세로는 0.5배라 size 10. Tz 50·Tc 3에서 가(500)와 TJ -500, /W 범위(10~12=250)의 0을 그리고
    # Tz 80으로 1을 그린다. 둘째 BT는 Tm 가로 1(hx 0.5)로 같은 기준선 오른쪽에 이어져 같은 run에 set으로 들어간다.
    content = (b"q 0.5 0 0 -0.5 0 841 cm BT /F1 20 Tf 2 0 0 -1 100 200 Tm 50 Tz 3 Tc [<0001> -500 <000A>] TJ "
               b"80 Tz <000B> Tj ET BT 1 0 0 -1 200 200 Tm <0002> Tj ET Q")
    _page(writer, [0, 0, 595, 841], content, {"/F1": _type0(writer)})
    path = _write(writer, tmp_path / "w.pdf")
    (run,) = extract(path, widths=True)[0]["layout"][0]["runs"]
    # 가: (0.5×20 + 3)×0.5×1 = 6.5, TJ: 0.5×20×0.5×1 = 5 → 0은 61.5. 0: (0.25×20 + 3)×0.5 = 4 → 1은 65.5.
    assert run == {"font": "TestSans", "size": 10.0, "y": 100.0, "x": [50.0, 61.5, 65.5, 100.0], "text": "가01A",
                   "cs": [0.5, 0.5], "fs": 20.0, "ws": 0.001, "w0": [500.0, 250.0, 250.0, 600.0], "tc": 3.0, "tw": 0.0,
                   "tz": [50.0, 50.0, 80.0, 80.0], "hx": [1.0, 1.0, 1.0, 0.5], "tj": [0.0, -500.0, 0.0, 0.0], "set": [0, 3]}
    # 머리말의 전진 식이 set이 아닌 이웃 글자 x 차이를 다시 낸다.
    for i in range(2):
        w0, tz, hx, tj = run["w0"][i], run["tz"][i], run["hx"][i], run["tj"][i + 1]
        step = ((w0 * run["ws"] - tj / 1000) * run["fs"] + run["tc"] + run["tw"]) * tz / 100 * hx
        assert abs(run["x"][i + 1] - run["x"][i] - step) < 1e-9
    # 옛 출력은 그대로다.
    assert list(extract(path)[0]["layout"][0]["runs"][0]) == ["font", "size", "y", "x", "text", "cs"]


def test_widths_tw_applies_only_to_single_byte_space(tmp_path: Path):
    writer = PdfWriter()
    # 단순 글꼴의 코드 32에만 Tw가 붙고, Type0 글꼴의 코드 0x0020(/DW 1000)에는 붙지 않는다. Type3은 ws가 FontMatrix 값이다.
    content = (b"BT /F2 10 Tf 1 0 0 1 0 300 Tm 5 Tw 1 Tc (A B) Tj ET "
               b"BT /F1 10 Tf 1 0 0 1 0 200 Tm 5 Tw <00200001> Tj ET "
               b"BT /F3 10 Tf 0 Tc 1 0 0 1 0 100 Tm <0001> Tj ET")
    _page(writer, [0, 0, 300, 400], content, {"/F1": _type0(writer), "/F2": _simple(writer), "/F3": _type3(writer)})
    plain, cid, t3 = extract(_write(writer, tmp_path / "t.pdf"), widths=True)[0]["layout"][0]["runs"]
    # A 6 + Tc 1 = 7, 공백 2.5 + 1 + Tw 5 = 8.5. Tc는 BT를 넘어 남아 0x0020은 10 + 1 = 11 나아간다.
    assert (plain["x"], plain["w0"], plain["tc"], plain["tw"]) == ([0.0, 7.0, 15.5], [600.0, 250.0, 500.0], 1.0, [0.0, 5.0, 0.0])
    assert (cid["x"], cid["w0"], cid["tc"], cid["tw"], cid["set"]) == ([0.0, 11.0], [1000.0, 500.0], 1.0, 0.0, [0])
    assert (t3["x"], t3["ws"], t3["w0"], t3["hx"]) == ([0.0, 6.0], 0.002, 300.0, 1.0)
