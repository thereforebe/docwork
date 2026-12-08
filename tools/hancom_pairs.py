#!/usr/bin/env python3
"""한/글 문서(HWP·HWPX)와 한/글이 만든 PDF의 쌍에 정답지 등급을 매긴다.

폴더 아래의 PDF마다 이름이 같은 HWP·HWPX를 찾는다. PDF 이름 끝의 `-2022` 같은 연도 꼬리는 떼고 견준다.
연도 앞에 `-hwp`·`-hwpx`가 있으면(`<이름>-hwpx-2024.pdf`) 그 형식의 문서와만 짝짓는다.
PDF와 같은 폴더에 이름이 같은 문서가 있으면 그 문서와만 짝짓는다(변환 결과를 원본 옆에 둔 경우).
등급: A = 한/글 2022 이후 판이 만든 PDF이고 글자열이 일치, B = 그 이전 판이고 글자열이 일치,
U = 한/글 PDF 엔진이 만들었지만 판을 적지 않았고 글자열이 일치, X = 제외(사유 열).
글자열 일치는 공백을 뺀 본문을 SHINGLE 글자 조각으로 잘라, 한쪽 조각이 다른 쪽에 들어 있는 비율로 본다.
비율이 MATCH_MIN 이상이면 일치, PARTIAL_MIN 이상이면 `text_partial`(자동 번호·머리말 반복·글자 순서 차이로
낮아진 같은 문서가 섞여 있어 줄 단위 대조에서 다시 본다), 그 아래는 `text_mismatch`(다른 문서)다.
몇 군데만 고친 개정본은 이 비율로 걸러지지 않으므로 줄 단위 대조(지표 측정)에서 따로 본다.

사용: python3 -I tools/hancom_pairs.py <폴더> [--out <manifest.tsv>] [--jobs N]
결과에는 파일 이름이 들어가므로 Git 제외 폴더에만 둔다.
"""
import argparse
import csv
import hashlib
import os
import re
import sys
import unicodedata
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from docanalyzer.parsers.registry import parse_document  # noqa: E402

# 한/글 PDF 저장이 남기는 /Creator. 예: `Hwp 2022 12.0.0.4605`, `Hwp 2024 13.0.0.3622`.
# 판 번호가 `0.0.0.0`인 한/글 2024 PDF가 있어 판은 연도로 가린다.
HANCOM_CREATOR = re.compile(r"^Hwp (\d{4}) ")
# /Creator에 PDF 엔진 이름만 있는 PDF. 한/글이 만들었지만 어느 판인지 적혀 있지 않다.
HANCOM_PDF_ENGINE = re.compile(r"^Hancom PDF ")
FIRST_ACCEPTED_YEAR = 2022
YEAR_TAIL = re.compile(r"-20\d\d$")
FORMAT_TAIL = re.compile(r"-(hwpx?)$", re.IGNORECASE)
SHINGLE = 6
MATCH_MIN = 0.9
PARTIAL_MIN = 0.5
FIELDS = [
    "doc", "pdf", "doc_sha256", "pdf_sha256", "creator", "producer", "hancom_year",
    "pdf_pages", "doc_chars", "pdf_chars", "doc_in_pdf", "pdf_in_doc", "grade", "reason",
]


def hancom_year(creator):
    """한/글 판의 연도. 판을 적지 않은 한/글 PDF 엔진이면 0, 한/글이 아니면 None."""
    found = HANCOM_CREATOR.match(creator or "")
    if found:
        return int(found.group(1))
    return 0 if HANCOM_PDF_ENGINE.match(creator or "") else None


def squeeze(text):
    return "".join(text.split())


def coverage(a, b):
    """a의 글자 조각 가운데 b에도 있는 비율."""
    pieces = {a[i:i + SHINGLE] for i in range(len(a) - SHINGLE + 1)}
    other = {b[i:i + SHINGLE] for i in range(len(b) - SHINGLE + 1)}
    return len(pieces & other) / len(pieces)


def grade(creator, doc_text, pdf_text):
    """(등급, 사유, 문서 조각이 PDF에 있는 비율, PDF 조각이 문서에 있는 비율)을 돌려준다."""
    year = hancom_year(creator)
    if year is None:
        return "X", "not_hancom", None, None
    doc, pdf = squeeze(doc_text), squeeze(pdf_text)
    if len(doc) < SHINGLE or len(pdf) < SHINGLE:
        return "X", "no_text", None, None
    doc_in_pdf, pdf_in_doc = coverage(doc, pdf), coverage(pdf, doc)
    lowest = min(doc_in_pdf, pdf_in_doc)
    if lowest < MATCH_MIN:
        return "X", ("text_partial" if lowest >= PARTIAL_MIN else "text_mismatch"), doc_in_pdf, pdf_in_doc
    level = "U" if not year else "A" if year >= FIRST_ACCEPTED_YEAR else "B"
    return level, "", doc_in_pdf, pdf_in_doc


def find_pairs(root):
    """(PDF, 이름이 같은 문서 목록)을 낸다. 문서가 없으면 빈 목록이다."""
    def key(path):
        return unicodedata.normalize("NFC", path.stem)

    docs = {}
    for path in sorted(root.rglob("*")):
        if path.suffix.lower() in (".hwp", ".hwpx"):
            docs.setdefault(key(path), []).append(path)
    for pdf in sorted(root.rglob("*")):
        if pdf.suffix.lower() == ".pdf":
            stem = YEAR_TAIL.sub("", key(pdf))
            found = docs.get(key(pdf)) or docs.get(stem) or []
            tail = FORMAT_TAIL.search(stem)
            if not found and tail:
                suffix = "." + tail.group(1).lower()
                found = [doc for doc in docs.get(stem[:tail.start()], []) if doc.suffix.lower() == suffix]
            yield pdf, [doc for doc in found if doc.parent == pdf.parent] or found


def sha256(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def rows_for_pdf(job):
    root, pdf, docs = job
    row = dict.fromkeys(FIELDS, "")
    row.update(pdf=str(pdf.relative_to(root)), pdf_sha256=sha256(pdf), grade="X")
    try:
        reader = PdfReader(str(pdf))
        if reader.is_encrypted and not reader.decrypt(""):
            raise ValueError("password")
        info = reader.metadata or {}
        creator = str(info.get("/Creator") or "")
        row.update(creator=creator, producer=str(info.get("/Producer") or ""), pdf_pages=len(reader.pages))
    except Exception:  # 깨졌거나 잠긴 PDF는 사유만 남긴다.
        return [row | {"reason": "pdf_error"}]
    year = hancom_year(creator)
    if year is None:
        return [row | {"reason": "not_hancom"}]
    row["hancom_year"] = year or ""
    if not docs:
        return [row | {"reason": "no_doc"}]
    try:
        pdf_text = "\n".join(page.extract_text() or "" for page in reader.pages)
    except Exception:
        return [row | {"reason": "pdf_error"}]
    rows = []
    for doc in docs:
        item = row | {"doc": str(doc.relative_to(root)), "doc_sha256": sha256(doc)}
        try:
            doc_text = parse_document(doc).text
        except Exception:  # 암호 문서와 읽지 못한 문서.
            rows.append(item | {"reason": "doc_error"})
            continue
        item.update(doc_chars=len(squeeze(doc_text)), pdf_chars=len(squeeze(pdf_text)))
        item["grade"], item["reason"], doc_in_pdf, pdf_in_doc = grade(creator, doc_text, pdf_text)
        if doc_in_pdf is not None:
            item.update(doc_in_pdf=f"{doc_in_pdf:.4f}", pdf_in_doc=f"{pdf_in_doc:.4f}")
        rows.append(item)
    return rows


def build_manifest(root, jobs=1):
    work = [(root, pdf, docs) for pdf, docs in find_pairs(root)]
    if jobs > 1:
        with Pool(jobs) as pool:
            parts = pool.map(rows_for_pdf, work, chunksize=1)
    else:
        parts = map(rows_for_pdf, work)
    return sorted((row for part in parts for row in part), key=lambda row: (row["pdf"], row["doc"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("root", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1)
    args = parser.parse_args()
    rows = build_manifest(args.root, args.jobs)
    out = args.out or args.root / "manifest.tsv"
    with open(out, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, FIELDS, delimiter="\t")
        writer.writeheader()
        writer.writerows(rows)
    for (level, reason), count in sorted(Counter((row["grade"], row["reason"]) for row in rows).items()):
        print(level, reason or "-", count, sep="\t")


if __name__ == "__main__":
    main()
