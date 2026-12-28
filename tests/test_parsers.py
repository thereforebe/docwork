import struct
import zipfile
from io import BytesIO
from pathlib import Path

import pytest

import docanalyzer.parsers.hwp as hwp
from docanalyzer.parsers.base import ParseError
from docanalyzer.parsers.hwp import _extract_text_from_records
from docanalyzer.parsers.hwpx import parse_hwpx
from docanalyzer.parsers.registry import parse_document

_SECTION_XML = """<?xml version="1.0" encoding="UTF-8"?>
<hp:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p>
    <hp:run>
      <hp:t>안녕하세요</hp:t>
    </hp:run>
  </hp:p>
  <hp:p>
    <hp:run>
      <hp:t>Hello world</hp:t>
    </hp:run>
  </hp:p>
</hp:sec>
"""


def _make_hwpx(path: Path) -> Path:
    hwpx_path = path / "sample.hwpx"
    with zipfile.ZipFile(hwpx_path, "w") as zf:
        zf.writestr("mimetype", "application/hwp+zip")
        zf.writestr("Contents/section0.xml", _SECTION_XML)
    return hwpx_path


def test_parse_hwpx_extracts_text(tmp_path: Path):
    hwpx_path = _make_hwpx(tmp_path)

    doc = parse_hwpx(hwpx_path)

    assert "안녕하세요" in doc.text
    assert "Hello world" in doc.text


def test_parse_document_dispatches_by_extension(tmp_path: Path):
    hwpx_path = _make_hwpx(tmp_path)

    doc = parse_document(hwpx_path)

    assert "안녕하세요" in doc.text


def test_parse_document_rejects_unsupported_extension(tmp_path: Path):
    unsupported = tmp_path / "notes.rtf"
    unsupported.write_text("hello")

    with pytest.raises(ParseError):
        parse_document(unsupported)


def test_hwp_para_text_skips_extended_control_ids():
    def units(text):
        return list(struct.unpack(f"<{len(text)}H", text.encode("utf-16le")))
    # An extended or inline control takes 8 UTF-16 units: code, 4-char ID, 2 more units, code again.
    control = [11, *units("dces"), 0, 0, 11]
    tab = [9, *units("tab "), 0, 0, 9]
    payload = struct.pack("<20H", *units("가"), *control, *units("나"), *tab, *units("다"), 13)
    record = struct.pack("<I", 0x43 | (len(payload) << 20)) + payload
    assert _extract_text_from_records(record) == "가나\t다\n"


def test_hwp_para_text_preserves_newlines_and_unicode():
    payload = "앞😀\n중\r끝\x00\x18\x1e묶음\x1f고정\n".encode("utf-16le")
    record = struct.pack("<I", 0x43 | (len(payload) << 20)) + payload
    assert _extract_text_from_records(record) == "앞😀\n중\n끝 묶음 고정\n"


def _para_record(payload: bytes, declared: int | None = None) -> bytes:
    return struct.pack("<I", 0x43 | ((len(payload) if declared is None else declared) << 20)) + payload


@pytest.mark.parametrize(
    "data",
    [
        _para_record("본문".encode("utf-16le")[:18], declared=500),  # 선언 길이 500, 실제 4바이트
        _para_record("가".encode("utf-16le")) + struct.pack("<I", 0x43 | (0xFFF << 20)) + b"\x01\x00",  # 확장 길이 잘림
        _para_record("가".encode("utf-16le")) + b"\x43\x00",  # 레코드 헤더 잘림
        _para_record("가".encode("utf-16le") + b"\x00"),  # PARA_TEXT 홀수 바이트
        _para_record(struct.pack("<3H", 0xAC00, 11, 0x6463)),  # 확장 제어 코드 중간에서 끝남
    ],
    ids=["declared-500", "extended-length", "header", "odd-bytes", "control"],
)
def test_truncated_hwp_records_are_parse_errors(data: bytes):
    with pytest.raises(ParseError) as error:
        _extract_text_from_records(data)
    assert "본문" not in str(error.value) and "가" not in str(error.value)


def test_hwp_records_read_empty_and_multiple_paragraphs():
    other = struct.pack("<I", 0x42 | (2 << 20)) + b"\x00\x00"
    data = _para_record(b"") + other + _para_record("가".encode("utf-16le")) + _para_record("나".encode("utf-16le"))
    assert _extract_text_from_records(data) == "\n가\n나"


def test_truncated_compressed_hwp_body_is_a_parse_error(tmp_path: Path, monkeypatch):
    import zlib

    compressor = zlib.compressobj(wbits=-15)
    full = compressor.compress(_para_record("본문".encode("utf-16le")) * 200) + compressor.flush()

    class Compressed:
        def __init__(self, *args): pass
        def exists(self, *args): return True
        def listdir(self): return [["BodyText", "Section0"]]
        def openstream(self, entry):
            return BytesIO(bytes(36) + b"\x01" + bytes(3) if entry == "FileHeader" else full[: len(full) // 2])
        def close(self): pass
    monkeypatch.setattr(hwp.olefile, "OleFileIO", Compressed)
    with pytest.raises(ParseError):
        parse_document(tmp_path / "synthetic.hwp")


def _hwpx_with(path: Path, sections: list[bytes], extra: int = 0) -> Path:
    with zipfile.ZipFile(path, "w") as zf:
        for i, body in enumerate(sections):
            zf.writestr(f"Contents/section{i}.xml", body)
        for i in range(extra):
            zf.writestr(f"BinData/x{i}", b"")
    return path


def test_hwpx_entry_and_size_limits_are_exact(tmp_path: Path, monkeypatch):
    import docanalyzer.parsers.hwpx as hwpx

    body = b'<sec xmlns:hp="h"><hp:p><hp:t>AB</hp:t></hp:p></sec>'
    monkeypatch.setattr(hwpx, "MAX_ENTRIES", 3)
    monkeypatch.setattr(hwpx, "MAX_UNCOMPRESSED_BYTES", 2 * len(body))
    # 경계값(항목 3개, 두 section 합계 = 한도)은 허용
    assert parse_document(_hwpx_with(tmp_path / "edge.hwpx", [body, body], extra=1)).text == "AB\nAB"
    for name, sections, extra in [("entries.hwpx", [body], 3), ("size.hwpx", [body, body + b" "], 0)]:
        with pytest.raises(hwpx.ArchiveLimitError):
            parse_document(_hwpx_with(tmp_path / name, sections, extra))


def test_hwpx_read_is_capped_even_if_declared_sizes_pass(tmp_path: Path, monkeypatch):
    import docanalyzer.parsers.hwpx as hwpx

    body = b'<sec xmlns:hp="h"><hp:p><hp:t>AB</hp:t></hp:p></sec>'
    path = _hwpx_with(tmp_path / "lying.hwpx", [body, body])
    monkeypatch.setattr(hwpx, "MAX_UNCOMPRESSED_BYTES", 2 * len(body) - 1)
    monkeypatch.setattr(hwpx, "check_archive_limits", lambda zf: None)  # 선언값 검사를 건너뛴 경우
    with pytest.raises(hwpx.ArchiveLimitError):
        parse_document(path)


def test_hwpx_spaces_and_section_limit(tmp_path: Path, monkeypatch):
    import docanalyzer.parsers.hwpx as hwpx

    body = b'<sec xmlns:hp="h"><hp:p><hp:t>A<hp:nbSpace/>B<hp:fwSpace/>C</hp:t></hp:p></sec>'
    assert parse_document(_hwpx_with(tmp_path / "space.hwpx", [body])).text == "A B C"
    monkeypatch.setattr(hwpx, "MAX_SECTION_BYTES", len(body) - 1)
    with pytest.raises(hwpx.ArchiveLimitError):
        parse_document(_hwpx_with(tmp_path / "big.hwpx", [body]))


def test_parse_hwpx_orders_sections_by_number(tmp_path: Path):
    hwpx_path = tmp_path / "many.hwpx"
    with zipfile.ZipFile(hwpx_path, "w") as zf:
        for i in range(12):
            zf.writestr(f"Contents/section{i}.xml", _SECTION_XML.replace("안녕하세요", f"S{i:02d}"))

    doc = parse_hwpx(hwpx_path)

    marks = [line for line in doc.text.split() if line.startswith("S")]
    assert marks == [f"S{i:02d}" for i in range(12)]


def test_encrypted_pdf_is_a_parse_error(tmp_path: Path):
    from pypdf import PdfWriter

    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    writer.encrypt("secret")
    pdf_path = tmp_path / "locked.pdf"
    with pdf_path.open("wb") as f:
        writer.write(f)

    with pytest.raises(ParseError):
        parse_document(pdf_path)
    from docanalyzer.web.storage import Storage, StorageError
    with pytest.raises(StorageError) as refused:
        Storage.validate(pdf_path)
    assert "암호가 걸린 PDF" in str(refused.value)


@pytest.mark.parametrize("algorithm", ["RC4-128", "AES-128", "AES-256"])
def test_pdf_with_only_an_owner_password_is_read(tmp_path: Path, algorithm: str):
    # 인쇄·복사 제한만 건 PDF는 빈 암호로 열린다. 서버와 CLI가 같은 파서를 쓴다.
    # 본문이 있어야 복호화가 일어난다: AES는 cryptography가 없으면 여기서 실패한다(빈 쪽은 통과했다).
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(width=200, height=100)
    font = DictionaryObject({NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
                             NameObject("/BaseFont"): NameObject("/Helvetica")})
    page[NameObject("/Resources")] = DictionaryObject(
        {NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)})})
    content = DecodedStreamObject()
    content.set_data(b"BT /F1 12 Tf 10 50 Td (Hello body) Tj ET")
    page[NameObject("/Contents")] = writer._add_object(content)
    writer.encrypt("", owner_password="owner", algorithm=algorithm)
    pdf_path = tmp_path / "restricted.pdf"
    with pdf_path.open("wb") as f:
        writer.write(f)
    assert parse_document(pdf_path).text.strip() == "Hello body"


def test_deeply_nested_hwpx_is_parsed(tmp_path: Path):
    path = tmp_path / "deep.hwpx"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("Contents/section0.xml", "<sec>" + "<p>" * 1500 + "<t>x</t>" + "</p>" * 1500 + "</sec>")
    assert parse_document(path).text == "x"


def test_short_hwp_header_is_a_parse_error(tmp_path: Path, monkeypatch):

    class ShortHeader:
        def __init__(self, *args): pass
        def exists(self, *args): return True
        def openstream(self, *args): return BytesIO(b"broken")
        def close(self): pass
    monkeypatch.setattr(hwp.olefile, "OleFileIO", ShortHeader)
    with pytest.raises(ParseError):
        parse_document(tmp_path / "synthetic.hwp")


def test_hwp_body_over_limit_is_a_parse_error(tmp_path: Path, monkeypatch):
    import zlib

    compressor = zlib.compressobj(wbits=-15)
    body = compressor.compress(b"\0" * 4096) + compressor.flush()

    class Compressed:
        def __init__(self, *args): pass
        def exists(self, *args): return True
        def listdir(self): return [["BodyText", "Section0"]]
        def openstream(self, entry):
            return BytesIO(bytes(36) + b"\x01" + bytes(3) if entry == "FileHeader" else body)
        def close(self): pass
    monkeypatch.setattr(hwp.olefile, "OleFileIO", Compressed)
    monkeypatch.setattr(hwp, "_MAX_BODY_BYTES", 1024)
    with pytest.raises(ParseError):
        parse_document(tmp_path / "synthetic.hwp")


@pytest.mark.parametrize("flags", [0x03, 0x05])  # 압축+암호, 압축+배포용(요청 C3 한/글 저장본과 같은 bit)
def test_encrypted_hwp_is_not_read_as_body_text(tmp_path: Path, monkeypatch, flags):
    # 배포용 문서의 BodyText에는 한/글 안내문이 정상 레코드로 들어 있어, bit를 보지 않으면 그 안내문이 본문이 된다.
    import zlib
    from docanalyzer.parsers.base import EncryptedDocumentError

    compressor = zlib.compressobj(wbits=-15)
    notice = compressor.compress(_para_record("이 문서는 상위 버전의 배포용 문서입니다.".encode("utf-16le"))) + compressor.flush()

    class Distribution:
        def __init__(self, *args): pass
        def exists(self, *args): return True
        def listdir(self): return [["BodyText", "Section0"], ["ViewText", "Section0"]]
        def openstream(self, entry):
            return BytesIO(bytes(36) + bytes([flags]) + bytes(3) if entry == "FileHeader" else notice)
        def close(self): pass
    monkeypatch.setattr(hwp.olefile, "OleFileIO", Distribution)
    with pytest.raises(EncryptedDocumentError) as error:
        parse_document(tmp_path / "synthetic.hwp")
    assert error.value.distribution == (flags == 0x05)
    # 업로드 검증은 같은 파서 판정을 사용자 문구로 바꾼다(판정을 따로 두지 않는다).
    from docanalyzer.web.storage import Storage, StorageError
    path = tmp_path / "synthetic.hwp"
    path.write_bytes(b"\xd0\xcf\x11\xe0" + bytes(60))
    with pytest.raises(StorageError) as refused:
        Storage.validate(path)
    assert ("배포용 HWP" if flags == 0x05 else "암호가 걸린 HWP") in str(refused.value)


def _encrypted_hwpx(path: Path) -> Path:
    # 암호·배포용 HWPX: manifest에 encryption-data, section은 XML이 아닌 암호문(요청 C3 저장본과 같은 구조).
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("Contents/section0.xml", b"\x8f\x02encrypted")
        zf.writestr("META-INF/manifest.xml", '<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">'
                    '<odf:file-entry full-path="Contents/section0.xml">'
                    '<odf:encryption-data checksum-type="sha256"/></odf:file-entry></odf:manifest>')
    return path


def test_encrypted_hwpx_is_reported_as_encrypted(tmp_path: Path):
    from docanalyzer.parsers.base import EncryptedDocumentError
    with pytest.raises(EncryptedDocumentError):
        parse_document(_encrypted_hwpx(tmp_path / "synthetic.hwpx"))


def test_hwpx_manifest_names_alone_do_not_mean_encrypted(tmp_path: Path):
    # 파일 이름에 encryption-data가 들어가거나 manifest가 깨져도 평문 HWPX는 그대로 읽는다.
    for manifest in ['<m><file-entry full-path="BinData/encryption-data.png"/></m>', "<m><broken"]:
        path = tmp_path / "plain.hwpx"
        with zipfile.ZipFile(path, "w") as zf:
            zf.writestr("Contents/section0.xml", "<sec><p><t>본문</t></p></sec>")
            zf.writestr("META-INF/manifest.xml", manifest)
        assert parse_document(path).text == "본문"


def test_encrypted_hwpx_without_section_names_is_still_encrypted(tmp_path: Path):
    from docanalyzer.parsers.base import EncryptedDocumentError
    path = tmp_path / "enc.hwpx"
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("META-INF/manifest.xml", "<m><encryption-data/></m>")
    with pytest.raises(EncryptedDocumentError):
        parse_document(path)


def _zip(path: Path, entries: dict) -> Path:
    with zipfile.ZipFile(path, "w") as archive:
        for name, text in entries.items():
            archive.writestr(name, text)
    return path


S = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"'


def test_xlsx_rows_follow_sheet_order_with_shared_and_inline_strings(tmp_path: Path):
    path = _zip(tmp_path / "표.xlsx", {
        "xl/workbook.xml": f'<workbook {S}><sheets><sheet name="예산" r:id="rId2"/><sheet name="인력" r:id="rId1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                                      '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
        "xl/sharedStrings.xml": f'<sst {S}><si><t>사업명</t></si><si><r><t>의사</t></r><r><t>과학자</t></r></si></sst>',
        "xl/worksheets/sheet2.xml": f'<worksheet {S}><sheetData><row><c t="s"><v>0</v></c><c><v>1200</v></c></row>'
                                    f'<row><c t="s"><v>1</v></c><c t="inlineStr"><is><t>신규  사업</t></is></c><c/></row></sheetData></worksheet>',
        "xl/worksheets/sheet1.xml": f'<worksheet {S}><sheetData><row><c><v>3</v></c></row></sheetData></worksheet>',
    })
    assert parse_document(path).text == "[예산]\n사업명\t1200\n의사과학자\t신규 사업\n[인력]\n3"


def test_docx_paragraphs_and_table_rows(tmp_path: Path):
    body = (f'<w:document {W}><w:body><w:p><w:r><w:t>제목 </w:t></w:r><w:r><w:t>문단</w:t></w:r></w:p>'
            '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>구분</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>금액</w:t></w:r></w:p></w:tc></w:tr>'
            '<w:tr><w:tc><w:p><w:r><w:t>가</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>10</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
            '<w:p/></w:body></w:document>')
    assert parse_document(_zip(tmp_path / "a.docx", {"word/document.xml": body})).text == "제목 문단\n구분\t금액\n가\t10"


def test_office_tabs_and_line_breaks_separate_words(tmp_path: Path):
    body = ('<w:document xmlns:w="w"><w:body><w:p><w:pPr><w:tabs><w:tab w:pos="1"/></w:tabs></w:pPr><w:r><w:t>성명</w:t><w:tab/><w:t>홍길동</w:t>'
            '<w:br/><w:t>둘째</w:t></w:r></w:p></w:body></w:document>')
    assert parse_document(_zip(tmp_path / "a.docx", {"word/document.xml": body})).text == "성명 홍길동 둘째"
    slide = '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>위</a:t></a:r><a:br/><a:r><a:t>아래</a:t></a:r></a:p></p:sld>'
    assert "위 아래" in parse_document(_zip(tmp_path / "a.pptx", {"ppt/slides/slide1.xml": slide})).text


def test_docx_reads_content_controls_and_custom_xml(tmp_path: Path):
    """Word keeps a table of contents, a cover page and form fields in w:sdt blocks right under w:body."""
    body = (f'<w:document {W}><w:body><w:p><w:r><w:t>바깥</w:t></w:r></w:p>'
            '<w:sdt><w:sdtPr/><w:sdtContent><w:p><w:r><w:t>목차</w:t></w:r></w:p>'
            '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>입력란</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:sdtContent></w:sdt>'
            '<w:customXml><w:p><w:r><w:t>양식</w:t></w:r></w:p></w:customXml></w:body></w:document>')
    assert parse_document(_zip(tmp_path / "a.docx", {"word/document.xml": body})).text == "바깥\n목차\n입력란\n양식"


def test_docx_nested_table_text_once_and_wrapped_rows_and_cells(tmp_path: Path):
    def cell(text, inner=""):
        return f"<w:tc><w:p><w:r><w:t>{text}</w:t></w:r></w:p>{inner}</w:tc>"
    def wrapped(inner):
        return f"<w:sdt><w:sdtPr/><w:sdtContent>{inner}</w:sdtContent></w:sdt>"
    body = (f'<w:document {W}><w:body><w:tbl><w:tr>{cell("바깥", "<w:tbl><w:tr>" + cell("안쪽") + "</w:tr></w:tbl>")}</w:tr>'
            f'{wrapped("<w:tr>" + cell("감싼 행") + "</w:tr>")}<w:tr>{cell("가")}{wrapped(cell("감싼 칸"))}</w:tr></w:tbl></w:body></w:document>')
    assert parse_document(_zip(tmp_path / "a.docx", {"word/document.xml": body})).text == "바깥 안쪽\n감싼 행\n가\t감싼 칸"


def test_pptx_slides_in_number_order(tmp_path: Path):
    slide = lambda text: f'<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" {A}><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:sld>'
    path = _zip(tmp_path / "a.pptx", {"ppt/slides/slide10.xml": slide("열"), "ppt/slides/slide2.xml": slide("둘")})
    assert parse_document(path).text == "[슬라이드 1]\n둘\n[슬라이드 2]\n열"


def test_text_files_utf8_then_cp949_and_bad_office_archive(tmp_path: Path):
    (tmp_path / "a.md").write_bytes("\ufeff# 제목".encode("utf-8"))
    (tmp_path / "b.txt").write_bytes("한글 메모".encode("cp949"))
    assert parse_document(tmp_path / "a.md").text == "# 제목"
    assert parse_document(tmp_path / "b.txt").text == "한글 메모"
    (tmp_path / "locked.xlsx").write_bytes(b"\xd0\xcf\x11\xe0" + b"\0" * 100)  # encrypted Office files are OLE
    with pytest.raises(ParseError):
        parse_document(tmp_path / "locked.xlsx")


def test_office_entry_is_capped_like_an_hwpx_section(tmp_path: Path, monkeypatch):
    import docanalyzer.parsers.hwpx as hwpx

    body = f'<w:document {W}><w:body><w:p><w:r><w:t>{"가" * 100}</w:t></w:r></w:p></w:body></w:document>'
    path = _zip(tmp_path / "big.docx", {"word/document.xml": body})
    monkeypatch.setattr(hwpx, "MAX_SECTION_BYTES", len(body.encode()) - 1)
    with pytest.raises(hwpx.ArchiveLimitError):
        parse_document(path)


def test_pdf_replaces_lone_surrogates_and_text_reads_utf16(tmp_path: Path, monkeypatch):
    import docanalyzer.parsers.pdf as pdf_mod

    class FakePage:
        def extract_text(self):
            return "정상\ud800뒤"

    class FakeReader:
        is_encrypted = False
        pages = [FakePage()]

        def __init__(self, _path):
            pass

    monkeypatch.setattr(pdf_mod, "PdfReader", FakeReader)
    pdf_path = tmp_path / "surrogate.pdf"
    pdf_path.write_bytes(b"%PDF-1.4")
    parsed = parse_document(pdf_path)
    assert parsed.text.encode("utf-8") and parsed.text.startswith("정상") and parsed.text.endswith("뒤")

    for name, enc in (("le.txt", "utf-16-le"), ("be.txt", "utf-16-be")):
        bom = b"\xff\xfe" if enc == "utf-16-le" else b"\xfe\xff"
        p = tmp_path / name
        p.write_bytes(bom + "한글 UTF16 메모".encode(enc))
        assert parse_document(p).text == "한글 UTF16 메모"
