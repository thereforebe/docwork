#!/usr/bin/env python3
"""두 독립 PDF 추출기(tools/hancom_pdf_glyphs.py, pdfminer.six)의 글리프 위치가 ε 안에서 맞는지 대조한다.

기존 추출기 결과 JSON(<pdf-json>/<id>.json)의 run을 글리프 단위로 풀고, 같은 PDF를 pdfminer.six로 다시 읽어 쪽마다
같은 글자끼리 가장 가까운 것부터 일대일로 짝짓는다(반경 PAIR_CAP pt 안, 이미 짝지은 것은 제외). 남은 것끼리는 글자를
보지 않고 TEXT_CAP pt 안에서 한 번 더 짝지어 "위치는 같고 글자 옮김이 다른 것"으로 센다.

pdfminer 좌표는 기존 규약(pt, 원점 쪽 왼쪽 위, y 아래로 증가, x=글리프 원점, y=기준선, size=Tf×세로 배율)으로 옮긴다.
- 원점: LTChar.matrix는 Tm×CTM×쪽 행렬을 글리프 원점으로 옮긴 것이다(pdfdevice.render_string_horizontal이
  translate_matrix(matrix, (x, y))로 넘김). 쪽 행렬은 pdfinterp.process_page가 mediabox 원점과 /Rotate를 반영해
  왼쪽 아래 원점·y 위로 증가인 공간을 만든다. 글자 오름(Ts)은 matrix에 들어 있지 않고 bbox에만 더해지므로
  원점 = matrix로 옮긴 (0, rise)이고, 표시 y = 쪽 높이(LTPage.height) − 그 y다.
- 크기: LTChar.size는 가로쓰기에서 bbox 높이이고 bbox는 (0, descent+rise)~(adv, descent+rise+fontsize)를 matrix로
  옮긴 외접 사각형이라, 기준선이 가로(b=0)인 글자에서 fontsize×|d|로 기존 size와 같은 정의다.
- 기존 추출기가 건너뛰는 글리프(Form XObject 안, 세로쓰기 글꼴, Tr 3·7, 기준선이 돌아가거나 뒤집힌 글자)는 같은 규칙으로
  가려 짝짓기에서 빼고 사유별로 센다(pdfminer만 있는 것으로 집계).
pdfminer는 laparams=None으로 돌려 배치 분석이 지어내는 공백(LTAnno)을 만들지 않는다.

`<출력>/summary.tsv`: 문서별 글리프 수(양쪽), 짝 수, |dx|·|dy|·|dsize| 최대와 99.9 분위, ε 초과 짝 수, 짝 없는 수(사유별), 오류.
`<출력>/examples.tsv`: 문서·종류별 앞 EXAMPLES개 사례(id, 쪽, 글자 코드포인트, 수치). 글자 자체는 적지 않는다.
dx·dy·dsize는 pdfminer − 기존 추출기 값이다.

사용: .venv/bin/python -I tools/hancom_pdf_crosscheck.py --pdf-json <기존 결과 폴더> --root <쌍 폴더> --ids <파일>
      --out <폴더> [--jobs N]
"""
import argparse
import csv
import json
import logging
import math
import os
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

from pdfminer.converter import PDFLayoutAnalyzer
from pdfminer.layout import LTChar, LTContainer, LTFigure
from pdfminer.pdfinterp import PDFPageInterpreter, PDFResourceManager
from pdfminer.pdfpage import PDFPage

EPS = 0.01
PAIR_CAP = 2.0
TEXT_CAP = EPS
EXAMPLES = 20
SKIP_REASONS = ("form", "vertical", "invisible", "rotated")
LEFT_REASONS = ("space", "other")
FIELDS = (["id", "pages", "old_glyphs", "new_glyphs", "pairs", "text_diff",
           "dx_max", "dx_p999", "dy_max", "dy_p999", "dsize_max", "over_eps", "over_eps_size"]
          + [f"old_only_{r}" for r in LEFT_REASONS] + [f"new_only_{r}" for r in LEFT_REASONS]
          + [f"new_skip_{r}" for r in SKIP_REASONS] + ["error"])
EXAMPLE_FIELDS = ["id", "page", "kind", "codepoints", "old_x", "old_y", "new_x", "new_y", "dx", "dy", "dsize"]


def to_top_left(matrix, rise, height):
    """LTChar.matrix와 글자 오름으로 왼쪽 위 원점 표시 좌표의 (원점 x, 기준선 y)를 낸다."""
    a, b, c, d, e, f = matrix
    return e + c * rise, height - (f + d * rise)


def skip_reason(matrix, vertical, render, in_form):
    """기존 추출기가 건너뛰는 글리프면 사유, 아니면 None. 똑바로 섬은 y 위로 증가 공간에서 판정한다(기존은 y 뒤집힌 공간)."""
    a, b, _c, d, _e, _f = matrix
    if in_form:
        return "form"
    if vertical:
        return "vertical"
    if render in (3, 7):
        return "invisible"
    if not (abs(b) <= 1e-6 * abs(a) and a > 0 and d > 0):
        return "rotated"
    return None


class Collector(PDFLayoutAnalyzer):
    """LTChar를 만들 때 matrix 밖의 값(글자 오름·세로쓰기·Tr)을 붙여 두고, 쪽마다 (높이, 글리프 목록)을 모은다."""

    def __init__(self, rsrcmgr):
        super().__init__(rsrcmgr, laparams=None)
        self.pages = []
        self._render = 0

    def render_string(self, textstate, seq, ncs, graphicstate):
        self._render = textstate.render
        super().render_string(textstate, seq, ncs, graphicstate)

    def render_char(self, matrix, font, fontsize, scaling, rise, cid, ncs, graphicstate):
        adv = super().render_char(matrix, font, fontsize, scaling, rise, cid, ncs, graphicstate)
        item = self.cur_item._objs[-1]
        item.extra = (rise, font.is_vertical(), self._render)
        return adv

    def receive_layout(self, ltpage):
        glyphs, skipped = [], Counter()

        def walk(container, in_form):
            for item in container:
                if isinstance(item, LTChar):
                    rise, vertical, render = item.extra
                    reason = skip_reason(item.matrix, vertical, render, in_form)
                    if reason:
                        skipped[reason] += 1
                    else:
                        x, y = to_top_left(item.matrix, rise, ltpage.height)
                        glyphs.append((item.get_text(), x, y, item.size))
                elif isinstance(item, LTContainer):
                    walk(item, in_form or isinstance(item, LTFigure))

        walk(ltpage, False)
        self.pages.append((glyphs, skipped))


def pdfminer_pages(path):
    """[(글리프 [(글자, x, y, size)], 건너뛴 사유 Counter)] 쪽 순서대로."""
    rsrcmgr = PDFResourceManager(caching=True)
    device = Collector(rsrcmgr)
    interpreter = PDFPageInterpreter(rsrcmgr, device)
    with open(path, "rb") as f:
        for page in PDFPage.get_pages(f):
            interpreter.process_page(page)
    return device.pages


def old_pages(doc):
    """기존 추출기 JSON을 쪽별 글리프 [(글자, x, y, size)]로 푼다. len이 있으면 글리프마다 글자 수가 다르다."""
    pages = []
    for page in doc["layout"]:
        glyphs = []
        for run in page["runs"]:
            lengths = run.get("len") or [1] * len(run["x"])
            start = 0
            for x, n in zip(run["x"], lengths):
                glyphs.append((run["text"][start:start + n], x, run["y"], run["size"]))
                start += n
        pages.append(glyphs)
    return pages


def pair(old, new, cap=PAIR_CAP, same_text=True):
    """old·new 글리프를 거리 가까운 순으로 일대일 짝짓는다. [(old 번호, new 번호)]를 돌려준다.
    같은 글자(same_text)이고 거리 cap 이하인 후보만 보고, 전체 후보를 거리순으로 정렬해 탐욕적으로 고른다."""
    grid = {}
    for j, (text, x, y, _s) in enumerate(new):
        grid.setdefault((text if same_text else None, math.floor(x / cap), math.floor(y / cap)), []).append(j)
    candidates = []
    for i, (text, x, y, _s) in enumerate(old):
        cx, cy = math.floor(x / cap), math.floor(y / cap)
        for gx in (cx - 1, cx, cx + 1):
            for gy in (cy - 1, cy, cy + 1):
                for j in grid.get((text if same_text else None, gx, gy), ()):
                    dist = math.hypot(new[j][1] - x, new[j][2] - y)
                    if dist <= cap:
                        candidates.append((dist, i, j))
    candidates.sort()
    used_old, used_new, pairs = set(), set(), []
    for _dist, i, j in candidates:
        if i not in used_old and j not in used_new:
            used_old.add(i)
            used_new.add(j)
            pairs.append((i, j))
    return pairs


def codepoints(text):
    if text.startswith("(cid:"):  # pdfminer가 옮기지 못한 글리프 표기. 문서 글자가 아니다.
        return text
    return " ".join(f"U+{ord(ch):04X}" for ch in text)


def quantile(values, q):
    """가장 가까운 순위 방식 분위수. 빈 목록이면 빈 문자열."""
    if not values:
        return ""
    ordered = sorted(values)
    return ordered[max(math.ceil(q * len(ordered)) - 1, 0)]


def fmt(value):
    return "" if value == "" else f"{value:.4f}"


def compare(pdf_id, olds, news):
    """문서 하나를 대조한다. (요약 행, 사례 행 목록, |dx|·|dy|·|dsize| 0.0001pt 구간 Counter 3개)."""
    row = dict.fromkeys(FIELDS, 0) | {"id": pdf_id, "pages": len(olds), "error": ""}
    examples, kinds = [], Counter()
    hist = (Counter(), Counter(), Counter())
    adx, ady, ads = [], [], []

    def example(page, kind, cps, o=None, n=None):
        if kinds[kind] >= EXAMPLES:
            return
        kinds[kind] += 1
        ex = dict.fromkeys(EXAMPLE_FIELDS, "") | {"id": pdf_id, "page": page, "kind": kind, "codepoints": cps}
        if o:
            ex.update(old_x=o[1], old_y=o[2])
        if n:
            ex.update(new_x=f"{n[1]:.4f}", new_y=f"{n[2]:.4f}")
        if o and n:
            ex.update(dx=f"{n[1] - o[1]:.4f}", dy=f"{n[2] - o[2]:.4f}", dsize=f"{n[3] - o[3]:.4f}")
        examples.append(ex)

    for page, (old, (new, skipped)) in enumerate(zip(olds, news), 1):
        row["old_glyphs"] += len(old)
        row["new_glyphs"] += len(new) + sum(skipped.values())
        for reason, count in skipped.items():
            row[f"new_skip_{reason}"] += count
        pairs = pair(old, new)
        for i, j in pairs:
            o, n = old[i], new[j]
            dx, dy, ds = abs(n[1] - o[1]), abs(n[2] - o[2]), abs(n[3] - o[3])
            adx.append(dx)
            ady.append(dy)
            ads.append(ds)
            for h, v in zip(hist, (dx, dy, ds)):
                h[round(v, 4)] += 1
            if max(dx, dy) > EPS:
                row["over_eps"] += 1
                example(page, "over_eps", codepoints(o[0]), o, n)
            if ds > EPS:
                row["over_eps_size"] += 1
                example(page, "over_eps_size", codepoints(o[0]), o, n)
        row["pairs"] += len(pairs)
        done_old, done_new = {i for i, _ in pairs}, {j for _, j in pairs}
        sub_old = [g for k, g in enumerate(old) if k not in done_old]
        sub_new = [g for k, g in enumerate(new) if k not in done_new]
        moved = pair(sub_old, sub_new, TEXT_CAP, same_text=False)
        row["text_diff"] += len(moved)
        for i, j in moved:
            example(page, "text_diff", f"{codepoints(sub_old[i][0])} / {codepoints(sub_new[j][0])}", sub_old[i], sub_new[j])
        gone_old, gone_new = {i for i, _ in moved}, {j for _, j in moved}
        for side, glyphs, gone in (("old", sub_old, gone_old), ("new", sub_new, gone_new)):
            for k, g in enumerate(glyphs):
                if k in gone:
                    continue
                reason = "space" if g[0].isspace() else "other"
                row[f"{side}_only_{reason}"] += 1
                example(page, f"{side}_only_{reason}", codepoints(g[0]), g if side == "old" else None, g if side == "new" else None)
    row.update(dx_max=fmt(max(adx, default="")), dx_p999=fmt(quantile(adx, 0.999)),
               dy_max=fmt(max(ady, default="")), dy_p999=fmt(quantile(ady, 0.999)),
               dsize_max=fmt(max(ads, default="")))
    return row, examples, hist


def process(job):
    pdf_id, json_path, pdf_path = job
    empty = dict.fromkeys(FIELDS, "") | {"id": pdf_id}
    if pdf_path is None or not pdf_path.exists():
        return empty | {"error": "missing_pdf"}, [], None
    if not json_path.exists():
        return empty | {"error": "missing_json"}, [], None
    olds = old_pages(json.loads(json_path.read_text(encoding="utf-8")))
    try:
        news = pdfminer_pages(pdf_path)
    except Exception as exc:  # 깨진 PDF 등. 종류만 남긴다.
        return empty | {"error": f"pdfminer:{type(exc).__name__}"}, [], None
    row, examples, hist = compare(pdf_id, olds, news)
    if len(olds) != len(news):
        row["error"] = f"page_count:{len(olds)}/{len(news)}"
    return row, examples, hist


def pdf_paths(root):
    """manifest.tsv의 pdf_sha256 앞 16자 → PDF 경로(처음 나온 행)."""
    with open(root / "manifest.tsv", encoding="utf-8", newline="") as f:
        paths = {}
        for row in csv.DictReader(f, delimiter="\t"):
            if row["pdf"]:
                paths.setdefault(row["pdf_sha256"][:16], root / row["pdf"])
    return paths


def hist_quantile(hist, q):
    total = sum(hist.values())
    if not total:
        return None
    rank, seen = max(math.ceil(q * total), 1), 0
    for value in sorted(hist):
        seen += hist[value]
        if seen >= rank:
            return value
    return None


def write_tsv(path, fields, rows):
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fields, delimiter="\t", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--pdf-json", type=Path, required=True)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--ids", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1)
    args = parser.parse_args()
    logging.getLogger("pdfminer").setLevel(logging.ERROR)
    args.out.mkdir(parents=True, exist_ok=True)
    paths = pdf_paths(args.root)
    ids = [line.strip() for line in args.ids.read_text(encoding="utf-8").splitlines() if line.strip()]
    work = [(pdf_id, args.pdf_json / f"{pdf_id}.json", paths.get(pdf_id)) for pdf_id in ids]
    if args.jobs > 1:
        with Pool(args.jobs, initializer=logging.getLogger("pdfminer").setLevel, initargs=(logging.ERROR,)) as pool:
            results = pool.map(process, work, chunksize=1)
    else:
        results = list(map(process, work))
    rows = [row for row, _, _ in results]
    write_tsv(args.out / "summary.tsv", FIELDS, rows)
    write_tsv(args.out / "examples.tsv", EXAMPLE_FIELDS, [ex for _, exs, _ in results for ex in exs])
    totals = Counter()
    hists = (Counter(), Counter(), Counter())
    for row, _, hist in results:
        if hist is None:
            continue
        for key in FIELDS[1:]:
            if isinstance(row[key], int):
                totals[key] += row[key]
        for total, h in zip(hists, hist):
            total.update(h)
    print("docs", len(rows), "errors", sum(bool(row["error"]) for row in rows), sep="\t")
    for key in FIELDS[1:]:
        if key in totals:
            print(key, totals[key], sep="\t")
    for name, h in zip(("dx", "dy", "dsize"), hists):
        print(f"{name}_max", max(h, default=""), f"{name}_p999", hist_quantile(h, 0.999), sep="\t")
    for reason, count in sorted(Counter(row["error"] for row in rows if row["error"]).items()):
        print("error", reason, count, sep="\t")


if __name__ == "__main__":
    main()
