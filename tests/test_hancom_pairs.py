import zipfile
from pathlib import Path

import pytest
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from tools.hancom_pairs import build_manifest, find_pairs, grade, hancom_year

BODY = "The quick brown fox jumps over the lazy dog near the river bank"


def _hwpx(path: Path, text: str) -> Path:
    section = (
        '<hp:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">'
        f"<hp:p><hp:run><hp:t>{text}</hp:t></hp:run></hp:p></hp:sec>"
    )
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("mimetype", "application/hwp+zip")
        zf.writestr("Contents/section0.xml", section)
    return path


def _pdf(path: Path, text: str, creator: str) -> Path:
    writer = PdfWriter()
    page = writer.add_blank_page(width=595, height=842)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): writer._add_object(font)}),
    })
    stream = DecodedStreamObject()
    stream.set_data(f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode())
    page[NameObject("/Contents")] = writer._add_object(stream)
    writer.add_metadata({"/Creator": creator})
    with open(path, "wb") as f:
        writer.write(f)
    return path


@pytest.mark.parametrize(("creator", "year"), [
    ("Hwp 2022 12.0.0.4605", 2022),
    ("Hwp 2024 0.0.0.0", 2024),
    ("Hwp 2020 11.0.0.5178", 2020),
    ("Hancom PDF 1.3.0.550", 0),
    ("Microsoft Word", None),
    ("", None),
    (None, None),
])
def test_hancom_year_reads_the_edition(creator, year):
    assert hancom_year(creator) == year


def test_grade_separates_version_text_and_generator():
    assert grade("Hwp 2022 12.0.0.4605", BODY, BODY.replace(" ", "\n"))[:2] == ("A", "")
    assert grade("Hwp 2024 13.0.0.1", BODY, BODY)[:2] == ("A", "")
    assert grade("Hwp 2024 0.0.0.0", BODY, BODY)[:2] == ("A", "")
    assert grade("Hwp 2020 11.0.0.5178", BODY, BODY)[:2] == ("B", "")
    assert grade("Hancom PDF 1.3.0.550", BODY, BODY)[:2] == ("U", "")
    assert grade("Acrobat Distiller", BODY, BODY)[:2] == ("X", "not_hancom")
    assert grade("Hwp 2022 12.0.0.4605", BODY, BODY[::-1])[:2] == ("X", "text_mismatch")
    assert grade("Hwp 2022 12.0.0.4605", BODY, BODY + BODY[:20][::-1])[:2] == ("X", "text_partial")
    assert grade("Hwp 2022 12.0.0.4605", BODY, "")[:2] == ("X", "no_text")


def test_find_pairs_strips_the_year_tail_and_keeps_unpaired_pdfs(tmp_path: Path):
    for name in ("a/x.hwpx", "a/y.hwp", "a/w.hwp", "a/w.hwpx", "b/x-2022.pdf", "b/y.pdf", "b/z-2024.pdf", "b/w-hwpx-2024.pdf"):
        (tmp_path / name).parent.mkdir(exist_ok=True)
        (tmp_path / name).touch()

    pairs = {pdf.name: [doc.name for doc in docs] for pdf, docs in find_pairs(tmp_path)}

    assert pairs == {"x-2022.pdf": ["x.hwpx"], "y.pdf": ["y.hwp"], "z-2024.pdf": [], "w-hwpx-2024.pdf": ["w.hwpx"]}


def test_find_pairs_prefers_the_document_next_to_the_pdf(tmp_path: Path):
    for name in ("hwp/v.hwp", "hwp/v.pdf", "hwpx/v.hwpx", "hwpx/v.pdf"):
        (tmp_path / name).parent.mkdir(exist_ok=True)
        (tmp_path / name).touch()

    pairs = {str(pdf.relative_to(tmp_path)): [doc.name for doc in docs] for pdf, docs in find_pairs(tmp_path)}

    assert pairs == {"hwp/v.pdf": ["v.hwp"], "hwpx/v.pdf": ["v.hwpx"]}


def test_build_manifest_grades_a_synthetic_pair(tmp_path: Path):
    _hwpx(tmp_path / "same.hwpx", BODY)
    _pdf(tmp_path / "same-2022.pdf", BODY, "Hwp 2022 12.0.0.4605")
    _hwpx(tmp_path / "other.hwpx", BODY)
    _pdf(tmp_path / "other-2022.pdf", "An unrelated sentence that shares nothing with the document", "Hwp 2022 12.0.0.4605")
    _pdf(tmp_path / "alone-2020.pdf", BODY, "Hwp 2020 11.0.0.5178")
    (tmp_path / "broken.pdf").write_bytes(b"not a pdf")

    rows = {row["pdf"]: row for row in build_manifest(tmp_path)}

    assert (rows["same-2022.pdf"]["grade"], rows["same-2022.pdf"]["doc"]) == ("A", "same.hwpx")
    assert rows["same-2022.pdf"]["pdf_pages"] == 1
    assert rows["other-2022.pdf"]["reason"] == "text_mismatch"
    assert rows["alone-2020.pdf"]["reason"] == "no_doc"
    assert rows["broken.pdf"]["reason"] == "pdf_error"
