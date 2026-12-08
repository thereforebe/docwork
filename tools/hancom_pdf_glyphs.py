#!/usr/bin/env python3
"""한/글이 만든 PDF에서 쪽마다 글리프별 원점·글자·글꼴·크기와 선·채운 사각형·그림 사각형을 뽑아 JSON으로 낸다.

쌍 폴더의 manifest.tsv(tools/hancom_pairs.py 결과)에서 등급이 맞는 행의 PDF를 pdf_sha256 기준으로
중복 없이 고른다. id는 pdf_sha256 앞 16자다.
`<출력>/<id>.json`: {"pages": N, "layout": [{"width", "height", "runs": [{"font", "size", "y", "x", "text", "cs"}],
"lines", "rects", "images", "content_scale"}]}.
좌표와 크기는 pt이고 원점은 쪽 왼쪽 위(y는 아래로 증가)다. x는 글리프 원점, y는 기준선이다.
CTM·Tm·글자 오름(Ts)·/Rotate·mediabox 원점을 반영한다. size는 Tf 크기에 행렬의 세로 배율을 곱한 값이다.
run은 같은 글꼴·크기·기준선·CTM 배율로 이어 그린 글리프 묶음이다. 글꼴·크기·기준선·cs가 바뀌거나, x가 뒤로 가거나,
건너뛴 글리프가 끼면 끊는다.
cs: run의 글리프를 그린 시점 누적 CTM의 배율 [|a|, |d|](content_scale과 같은 소수 6자리). 한/글 PDF는 한 쪽 안에서도
칠하기 연산 뒤 BT의 배율이 줄인 값(0.119869 등)에서 0.12로 바뀌기도 해서, 대조기 M7은 글자마다 이 값으로 배율을 정한다.
공백처럼 PDF가 그리지 않은 글자는 지어내지 않는다.
글자는 ToUnicode(없으면 단순 글꼴의 /Encoding)로 옮긴다. 옮기지 못한 글리프는 U+FFFD로 두고 unmapped에 센다.
글리프 하나가 글자 1개가 아니면 그 run에만 글리프별 글자 수 목록 "len"을 넣는다.
기준선이 돌아간·뒤집힌 글자, 세로쓰기 글꼴, 보이지 않는 글자(Tr 3·7), Form XObject는 건너뛰고 skipped에 센다.
기울임꼴처럼 기준선이 가로인 밀림 행렬은 그대로 뽑는다.
도형(위치 지표 M7~M9용, 좌표는 글자와 같은 표시 좌표 pt):
- lines: stroke(S, s, B, B*, b, b*)한 경로의 곧은 선분 [x1, y1, x2, y2, 두께]. m·l·h·re에서 생긴 선분이고 곡선(c, v, y)은
  넣지 않는다. 두께는 선 두께(w) × CTM 배율(2×2 행렬식 절댓값의 제곱근)이다. 기울어진 선분도 그대로 내고
  가로·세로 판정은 tools/hancom_compare.py가 한다.
- rects: fill(f, F, f*, B, B*, b, b*)한 경로에서 축에 나란한 사각형 하위 경로의 [x, y, 폭, 높이]. re뿐 아니라
  한/글이 쓰는 m과 l 3~4개(닫는 점 반복 유무 무관)로 닫은 사각형도 같은 것으로 본다. 얇은 것만 고르는 일은 대조기가 한다.
- images: Image XObject를 그린 Do마다 단위 정사각형을 CTM으로 옮긴 외접 사각형 [x, y, 폭, 높이]을 그 순간의 클립으로 자른 것.
  클립은 W/W* 다음 경로 칠하기 연산에서 그 경로 점(제어점 포함)의 외접 사각형을 이전 클립과 교집합해 q/Q로 쌓는다.
  사각형이 아닌 클립은 외접 사각형으로 줄이고, 글자 클립(Tr 4~7)과 선·사각형의 클립은 따지지 않는다.
  한/글은 그림 하나를 같은 폭의 가로띠 여러 개로 나눠 그리기도 하며, 그때도 Do마다 그림 하나로 낸다.
  인라인 그림(BI)과 Form XObject 안은 보지 않는다(A급 표본에 없음).
- content_scale: 쪽의 첫 BT 시점 누적 CTM의 배율 [|a|, |d|](옛 결과와의 호환용. 쪽 안에서 바뀌면 run의 cs가 맞다). 쪽에 BT가 없으면 첫 그리기 연산(경로 칠하기(n 제외)·Do)
  시점 값이고, 그것도 없으면 null이다. 한/글은 쪽 내용을 600dpi 단위 좌표에 cm 0.12 배율을 걸어 그리고, 쪽 크기에 맞춰
  줄인 쪽은 이 배율이 0.12보다 조금 작다(tools/hancom_compare.py 머리말).
`--widths`(pdf-v4)는 run마다 글자 전진을 다시 셈할 값을 cs 뒤에 덧붙인다. 키를 지우면 v3 출력과 바이트 동일하다.
값이 run의 모든 글자에서 같으면 수 하나, 다르면 x와 길이가 같은 글자별 목록이다(아래 set만 예외).
- fs: Tf 글자 크기(PDF 원값, 행렬 배율 전). size는 fs × 표시 행렬 세로 배율을 3자리로 반올림한 값이라 따로 둔다.
- ws: 글리프 폭 단위를 글자 공간으로 바꾸는 배율. Type0·단순 글꼴은 0.001, Type3은 /FontMatrix 첫 값.
- w0: 글리프 폭 원값(Type0은 /W, 없으면 /DW. 단순 글꼴은 /Widths, 없으면 /MissingWidth). 글리프 공간 단위다.
- tc: 그 글자에 적용된 Tc(글자 공간 단위). tw: 그 글자에 적용된 Tw로, 단일 바이트 코드 32에만 Tw 값이고 나머지는 0.
- tz: 그 글자에 적용된 Tz(가로 비율, %). hx: 표시 행렬(Tm × CTM × 쪽 행렬)의 가로 성분 a(소수 6자리).
- tj: 앞 글자와 이 글자 사이에 TJ 배열의 숫자 조정 합(원값, 글자 공간 1/1000 단위, 양수면 왼쪽으로). 없으면 0.
- set: run 안에서 위치를 앞 글자의 전진이 아니라 텍스트 위치 연산(BT, Tm, Td, TD, T*, ', ")으로 새로 받은 글자의 번호 목록.
PDF 규칙대로 글자 i 다음 원점까지의 표시 거리는 ((w0·ws − tj(i+1)/1000)·fs + tc + tw)·tz/100·hx이다(i+1이 set에 없을 때).
가로 비율 근거: 한/글 PDF(정책브리핑 discovery 779문서)에서 글자 가로 비율은 BT 안의 Tz로만 나타난다("90.322578 Tz" 다음
"1 0 0 -1 x y Tm"). 같은 PDF의 Tm 575426개는 모두 a=1, d=−1이고 e·f가 정수다. CTM a·d가 조금 다른 것(0.119935·0.119869)은
쪽 맞춤 배율이다. Tz 값은 정수 %가 아니라 작은 정수 비(21/23, 40/43, 36/43 등, 161가지)여서 HWP 장평 값과의 대응은 확인하지 않았다.
한/글은 Tc·Tw를 쓰지 않고(같은 PDF 글자 1822222개 모두 0) 글자 사이 조정을 TJ 숫자로 적는다(2026-11-17 확인).
`<출력>/summary.tsv`: id, pages, glyphs, unmapped, skipped, error(PDF 단위 실패 사유).
`--check`는 pypdf extract_text와 글자열을, visitor_text와 쪽별 첫 원점을 견줘 `<출력>/check.tsv`에 남긴다.

사용: python3 -I tools/hancom_pdf_glyphs.py <쌍 폴더> [--out <출력 폴더>] [--grade A] [--jobs N] [--check] [--widths]
결과에는 문서 본문이 들어가므로 Git 제외 폴더(output/)에만 둔다.
"""
import argparse
import csv
import json
import os
import re
import sys
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

from pypdf import PdfReader
from pypdf._cmap import get_encoding
from pypdf.generic import ContentStream, IndirectObject, NameObject

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# 한/글은 한국어 글꼴 이름을 cp949 바이트로 적는다. pypdf 기본값은 gbk로 먼저 풀어 글자가 깨진다.
NameObject.CHARSETS = ("utf-8", "cp949", "gbk", "latin1")

DEFAULT_OUT = ROOT / "output/hancom-fidelity/p1/pdf"
FIELDS = ["id", "pages", "glyphs", "unmapped", "skipped", "error"]
CHECK_FIELDS = ["id", "text_min", "text_pages", "first_origin_same"]
SUBSET = re.compile(r"^[A-Z]{6}\+")
IDENTITY = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
# --widths가 글리프 튜플 9번부터 덧붙이는 값의 run 키(머리말 설명).
WIDTH_KEYS = ("fs", "ws", "w0", "tc", "tw", "tz", "hx", "tj")
DIGITS = 3
ORIGIN_TOLERANCE = 0.01
RECT_EPS = 0.001
# 경로 칠하기 연산 → (stroke, fill, 먼저 닫기).
PAINT = {b"S": (True, False, False), b"s": (True, False, True), b"f": (False, True, True), b"F": (False, True, True),
         b"f*": (False, True, True), b"B": (True, True, False), b"B*": (True, True, False), b"b": (True, True, True),
         b"b*": (True, True, True), b"n": (False, False, False)}


def mul(a, b):
    """PDF 행렬 곱 a×b(점은 행 벡터라 a를 먼저 적용)."""
    return (a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
            a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
            a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5])


def apply(m, x, y):
    return x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]


def num(value):
    """고정 자릿수로 반올림한다. -0.0은 0.0으로 맞춰 출력이 결정적이게 한다."""
    return round(value, DIGITS) + 0.0


def page_matrix(page):
    """PDF 사용자 공간을 표시 좌표(왼쪽 위 원점, y 아래로, /Rotate 반영)로 옮기는 행렬과 표시 폭·높이."""
    box = page.mediabox
    x0, y0, x1, y1 = (float(v) for v in (box.left, box.bottom, box.right, box.top))
    rotate = int(page.get("/Rotate", 0) or 0) % 360
    if rotate == 90:
        return (0.0, 1.0, 1.0, 0.0, -y0, -x0), y1 - y0, x1 - x0
    if rotate == 180:
        return (-1.0, 0.0, 0.0, 1.0, x1, -y0), x1 - x0, y1 - y0
    if rotate == 270:
        return (0.0, -1.0, -1.0, 0.0, y1, x1), y1 - y0, x1 - x0
    return (1.0, 0.0, 0.0, -1.0, -x0, y1), x1 - x0, y1 - y0


def font_name(font):
    descriptor = font.get("/FontDescriptor")
    name = font.get("/BaseFont") or (descriptor.get_object().get("/FontName") if descriptor else None)
    # 한/글 Type3 글꼴은 /BaseFont가 없고 /Name도 자원 이름(/T1 등)뿐이라 종류만 적는다.
    return SUBSET.sub("", str(name)[1:]) if name else str(font.get("/Subtype", ""))[1:]


def load_font(font):
    """글꼴 하나를 글리프 계산에 쓸 값으로 바꾼다. 폭은 글자 크기 1에 대한 글자 공간 단위다."""
    subtype = font.get("/Subtype")
    encoding, to_unicode = get_encoding(font)
    widths = {}
    if subtype == "/Type0":
        descendant = font["/DescendantFonts"][0].get_object()
        default, scale = float(descendant.get("/DW", 1000)), 0.001
        w = descendant.get("/W", [])
        i = 0
        while i < len(w):
            start = int(w[i])
            if isinstance(w[i + 1], list):
                widths.update((start + k, float(v)) for k, v in enumerate(w[i + 1]))
                i += 2
            else:
                widths.update((code, float(w[i + 2])) for code in range(start, int(w[i + 1]) + 1))
                i += 3
        two_byte = True
        vertical = str(font.get("/Encoding", "")).endswith("-V")
    else:
        descriptor = font.get("/FontDescriptor")
        default = float(descriptor.get_object().get("/MissingWidth", 0)) if descriptor else 0.0
        scale = float(font["/FontMatrix"][0]) if subtype == "/Type3" else 0.001
        first = int(font.get("/FirstChar", 0))
        widths = {first + k: float(v) for k, v in enumerate(font.get("/Widths", []))}
        two_byte = vertical = False
        if not isinstance(encoding, dict):
            encoding = {}
    return {"name": font_name(font), "widths": widths, "default": default, "scale": scale,
            "two_byte": two_byte, "vertical": vertical, "to_unicode": to_unicode, "encoding": encoding}


def glyph_text(font, raw, code):
    key = raw.decode("utf-16-be" if font["two_byte"] else "charmap", "surrogatepass")
    text = font["to_unicode"].get(key)
    if text is None and not font["two_byte"]:
        text = font["encoding"].get(code)
        if text and text.startswith("/"):  # 글자로 풀지 못한 글리프 이름.
            text = None
    return text or None


def bounds(points):
    xs, ys = [x for x, _ in points], [y for _, y in points]
    return min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)


def clip_to(box, clip):
    """[x, y, 폭, 높이] 두 개의 교집합. clip이 None이면 box 그대로. 겹치지 않으면 폭·높이 0."""
    if clip is None:
        return box
    x0, y0 = max(box[0], clip[0]), max(box[1], clip[1])
    x1, y1 = min(box[0] + box[2], clip[0] + clip[2]), min(box[1] + box[3], clip[1] + clip[3])
    return x0, y0, max(x1 - x0, 0.0), max(y1 - y0, 0.0)


def axis_rect(points):
    """표시 좌표 점 목록이 축에 나란한 사각형(꼭짓점 4개, 닫는 점 반복 허용)이면 외접 사각형, 아니면 None."""
    if len(points) == 5 and max(abs(points[0][0] - points[4][0]), abs(points[0][1] - points[4][1])) <= RECT_EPS:
        points = points[:4]
    if len(points) != 4:
        return None
    for (x0, y0), (x1, y1) in zip(points, points[1:] + points[:1]):
        if abs(x0 - x1) > RECT_EPS and abs(y0 - y1) > RECT_EPS:
            return None
    box = bounds(points)
    return box if box[2] > RECT_EPS and box[3] > RECT_EPS else None


def ctm_scale(ctm):
    """CTM의 배율 (|a|, |d|). 0.11993처럼 소수 다섯째 자리가 뜻을 가지므로 DIGITS(3)보다 길게 남긴다."""
    return round(abs(ctm[0]), 6), round(abs(ctm[3]), 6)


def page_glyphs(page, fonts, stats):
    """쪽의 글리프 목록과 도형. 글리프는 (글꼴 키, 글꼴 이름, 크기, x, y, 글자, 사용자 공간 x, y, cs, WIDTH_KEYS 값…, set 여부)이고
    None은 run 경계다.
    도형은 {"lines", "rects", "images"}(머리말 설명)다."""
    to_page, width, height = page_matrix(page)
    glyphs = []
    shapes = {"lines": [], "rects": [], "images": []}
    state = {"ctm": IDENTITY, "tm": IDENTITY, "lm": IDENTITY, "font": None, "size": 0.0,
             "tc": 0.0, "tw": 0.0, "tz": 100.0, "tl": 0.0, "rise": 0.0, "tr": 0, "lw": 1.0, "clip": None}
    # 현재 경로는 q/Q로 쌓지 않는다(PDF 규칙). 하위 경로는 (사용자 공간 점 목록, 곡선 포함 여부, 닫힘 여부).
    subpaths, segments, clip_pending = [], [], False
    # 다음 글자까지 쌓인 TJ 숫자 조정과, 그 사이 텍스트 위치 연산이 있었는지. q/Q와 무관하다.
    pen = {"tj": 0.0, "set": True}
    first_ctm = first_draw_ctm = None
    stack = []
    resources = page.get("/Resources") or {}
    font_resources = (resources.get("/Font") or {})
    xobjects = (resources.get("/XObject") or {})

    def move(tx, ty):
        state["tm"] = mul((1.0, 0.0, 0.0, 1.0, tx, ty), state["tm"])

    def reposition():
        pen["tj"], pen["set"] = 0.0, True

    def next_line(tx, ty):
        state["lm"] = state["tm"] = mul((1.0, 0.0, 0.0, 1.0, tx, ty), state["lm"])
        reposition()

    def show(string):
        ref = font_resources.raw_get(state["font"])
        key = ref.idnum if isinstance(ref, IndirectObject) else id(ref)
        if key not in fonts:
            fonts[key] = load_font(ref.get_object())
        font = fonts[key]
        raw = string.original_bytes if hasattr(string, "original_bytes") else bytes(string)
        step = 2 if font["two_byte"] else 1
        size, tz = state["size"], state["tz"] / 100
        for k in range(0, len(raw) - step + 1, step):
            code = int.from_bytes(raw[k:k + step], "big")
            w0 = font["widths"].get(code, font["default"])
            tw = state["tw"] if step == 1 and code == 32 else 0.0
            m = mul(mul(state["tm"], state["ctm"]), to_page)
            # 기준선이 가로이고 뒤집히지 않았으면 원점을 쓴다. 기울임꼴(Tm의 c ≠ 0, 한/글은 0.333)은 기준선이
            # 가로라 그대로 쓰고, 기준선이 돌아간 글자(b ≠ 0)는 가로쓰기 원점으로 볼 수 없어 건너뛴다.
            upright = abs(m[1]) <= 1e-6 * abs(m[0]) and m[0] > 0 and m[3] < 0
            if font["vertical"] or not upright or state["tr"] in (3, 7):
                stats["skipped"] += 1
                glyphs.append(None)
            else:
                text = glyph_text(font, raw[k:k + step], code)
                if text is None:
                    stats["unmapped"] += 1
                    text = "\ufffd"
                x, y = apply(m, 0.0, state["rise"])
                ux, uy = apply(mul(state["tm"], state["ctm"]), 0.0, state["rise"])
                glyphs.append((key, font["name"], num(size * -m[3]), num(x), num(y), text, ux, uy, ctm_scale(state["ctm"]),
                               size, font["scale"], w0, state["tc"], tw, state["tz"], round(m[0], 6) + 0.0, pen["tj"],
                               pen["set"]))
            pen["tj"], pen["set"] = 0.0, False
            advance = w0 * font["scale"] * size + state["tc"] + tw
            move(advance * tz, 0.0)

    def paint(stroke, fill, close):
        nonlocal subpaths, segments, clip_pending
        m = mul(state["ctm"], to_page)
        if close and subpaths and not subpaths[-1][2] and len(subpaths[-1][0]) > 1:
            segments.append((subpaths[-1][0][-1], subpaths[-1][0][0]))
        if stroke:
            scale = abs(m[0] * m[3] - m[1] * m[2]) ** 0.5
            for a, b in segments:
                (x1, y1), (x2, y2) = apply(m, *a), apply(m, *b)
                if (x1, y1) != (x2, y2):
                    shapes["lines"].append([num(x1), num(y1), num(x2), num(y2), num(state["lw"] * scale)])
        if fill:
            for points, curved, _ in subpaths:
                box = None if curved else axis_rect([apply(m, *pt) for pt in points])
                if box:
                    shapes["rects"].append([num(v) for v in box])
        if clip_pending:
            points = [apply(m, *pt) for path in subpaths for pt in path[0]]
            if points:
                state["clip"] = clip_to(bounds(points), state["clip"])
        subpaths, segments, clip_pending = [], [], False

    def current():
        points, _, closed = subpaths[-1]
        return points[0] if closed else points[-1]

    contents = page.get_contents()
    for args, op in ContentStream(contents, page.pdf).operations if contents is not None else []:
        if op == b"m":
            subpaths.append(([(float(args[0]), float(args[1]))], False, False))
        elif op == b"l" and subpaths:
            point = (float(args[0]), float(args[1]))
            segments.append((current(), point))
            subpaths[-1][0].append(point)
        elif op in (b"c", b"v", b"y") and subpaths:
            values = [float(v) for v in args]
            subpaths[-1] = (subpaths[-1][0] + list(zip(values[::2], values[1::2])), True, False)
        elif op == b"h" and subpaths:
            points = subpaths[-1][0]
            if len(points) > 1 and points[-1] != points[0]:
                segments.append((points[-1], points[0]))
            subpaths[-1] = (points, subpaths[-1][1], True)
        elif op == b"re":
            x, y, w, h = (float(v) for v in args)
            points = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
            segments.extend(zip(points, points[1:] + points[:1]))
            subpaths.append((points, False, True))
        elif op in (b"W", b"W*"):
            clip_pending = True
        elif op in PAINT:
            if first_draw_ctm is None and op != b"n":
                first_draw_ctm = state["ctm"]
            paint(*PAINT[op])
        elif op == b"w":
            state["lw"] = float(args[0])
        elif op == b"q":
            stack.append(dict(state))
        elif op == b"Q":
            if stack:
                state = stack.pop()
        elif op == b"cm":
            state["ctm"] = mul(tuple(float(v) for v in args), state["ctm"])
        elif op == b"BT":
            if first_ctm is None:
                first_ctm = state["ctm"]
            state["tm"] = state["lm"] = IDENTITY
            reposition()
        elif op == b"Tm":
            state["tm"] = state["lm"] = tuple(float(v) for v in args)
            reposition()
        elif op == b"Td":
            next_line(float(args[0]), float(args[1]))
        elif op == b"TD":
            state["tl"] = -float(args[1])
            next_line(float(args[0]), float(args[1]))
        elif op == b"T*":
            next_line(0.0, -state["tl"])
        elif op == b"Tf":
            state["font"], state["size"] = args[0], float(args[1])
        elif op in (b"Tc", b"Tw", b"Tz", b"TL", b"Ts", b"Tr"):
            name = {b"Tc": "tc", b"Tw": "tw", b"Tz": "tz", b"TL": "tl", b"Ts": "rise", b"Tr": "tr"}[op]
            state[name] = int(args[0]) if op == b"Tr" else float(args[0])
        elif op == b"Tj":
            show(args[0])
        elif op == b"'":
            next_line(0.0, -state["tl"])
            show(args[0])
        elif op == b'"':
            state["tw"], state["tc"] = float(args[0]), float(args[1])
            next_line(0.0, -state["tl"])
            show(args[2])
        elif op == b"TJ":
            for item in args[0]:
                if isinstance(item, (int, float)):
                    move(-float(item) / 1000 * state["size"] * state["tz"] / 100, 0.0)
                    pen["tj"] += float(item)
                else:
                    show(item)
        elif op == b"Do":
            if first_draw_ctm is None:
                first_draw_ctm = state["ctm"]
            xobject = xobjects.get(args[0])
            # shortcut: Form XObject 안은 따라가지 않고 Form 하나를 skipped 1로 센다.
            # A급 한/글 PDF 282개에는 Form XObject가 없다. 나오면 상태를 쌓고 /Matrix를 곱해 재귀로 바꾼다.
            if xobject is not None and xobject.get_object().get("/Subtype") == "/Form":
                stats["skipped"] += 1
                glyphs.append(None)
            elif xobject is not None and xobject.get_object().get("/Subtype") == "/Image":
                m = mul(state["ctm"], to_page)
                box = clip_to(bounds([apply(m, x, y) for x, y in ((0, 0), (1, 0), (1, 1), (0, 1))]), state["clip"])
                if box[2] > 0 and box[3] > 0:
                    shapes["images"].append([num(v) for v in box])
    first_ctm = first_ctm or first_draw_ctm
    shapes["content_scale"] = None if first_ctm is None else list(ctm_scale(first_ctm))
    return glyphs, width, height, shapes


def runs(glyphs, widths=False):
    """이어 그린 글리프를 run으로 묶는다. widths면 머리말의 --widths 키를 cs 뒤에 붙인다."""
    out, last = [], None
    for glyph in glyphs:
        if glyph is None:
            last = None
            continue
        key, name, size, x, y, text = glyph[:6]
        if last is None or last[0] != key or last[2] != size or last[4] != y or x < last[3] or last[8] != glyph[8]:
            out.append({"font": name, "size": size, "y": y, "x": [], "text": "", "len": [], "cs": list(glyph[8])})
            if widths:
                out[-1].update({k: [] for k in WIDTH_KEYS}, set=[])
        run = out[-1]
        if widths:
            for k, value in zip(WIDTH_KEYS, glyph[9:]):
                run[k].append(value)
            if glyph[-1]:
                run["set"].append(len(run["x"]))
        run["x"].append(x)
        run["text"] += text
        run["len"].append(len(text))
        last = glyph
    for run in out:
        if all(n == 1 for n in run["len"]):
            del run["len"]
        for k in WIDTH_KEYS if widths else ():
            if all(v == run[k][0] for v in run[k]):
                run[k] = run[k][0]
    return out


def extract(path, widths=False):
    """(문서 JSON, 통계, 쪽별 첫 글자 글리프의 사용자 공간 원점)을 돌려준다. widths는 머리말의 --widths."""
    reader = PdfReader(str(path))
    if reader.is_encrypted and not reader.decrypt(""):
        raise PermissionError("encrypted")
    stats = Counter(glyphs=0, unmapped=0, skipped=0)
    fonts, layout, firsts = {}, [], []
    for page in reader.pages:
        glyphs, width, height, shapes = page_glyphs(page, fonts, stats)
        drawn = [g for g in glyphs if g is not None]
        stats["glyphs"] += len(drawn)
        layout.append({"width": num(width), "height": num(height), "runs": runs(glyphs, widths)} | shapes)
        firsts.append(next(((g[6], g[7]) for g in drawn if g[5].strip()), None))
    return {"pages": len(layout), "layout": layout}, stats, firsts


def check(path, doc, firsts):
    """(양방향 글자 조각 포함 비율의 최솟값, 글자가 있는 쪽 수, 첫 원점이 같은 쪽 수)."""
    from tools.hancom_pairs import SHINGLE, coverage, squeeze  # noqa: PLC0415

    reader = PdfReader(str(path))
    texts, same, counted = [], 0, 0
    for page, first in zip(reader.pages, firsts):
        visits = []

        def visit(text, cm, tm, font, size, visits=visits):
            if text.strip():
                visits.append(apply(cm, float(tm[4]), float(tm[5])))

        texts.append(page.extract_text(visitor_text=visit) or "")
        if visits:
            counted += 1
            same += first is not None and max(abs(visits[0][0] - first[0]), abs(visits[0][1] - first[1])) < ORIGIN_TOLERANCE
    mine = squeeze("".join(run["text"] for page in doc["layout"] for run in page["runs"]))
    theirs = squeeze("\n".join(texts))
    lowest = None
    if len(mine) >= SHINGLE and len(theirs) >= SHINGLE:
        lowest = min(coverage(mine, theirs), coverage(theirs, mine))
    return lowest, counted, same


def process(job):
    path, out, pdf_id, with_check, *widths = job  # widths: 다섯째 값(생략하면 False)
    row = dict.fromkeys(FIELDS, "") | {"id": pdf_id}
    try:
        doc, stats, firsts = extract(path, bool(widths and widths[0]))
    except PermissionError:
        return row | {"error": "encrypted"}, None
    except FileNotFoundError:
        return row | {"error": "missing"}, None
    except Exception:  # 깨진 PDF·내용 스트림. 사유만 남긴다.
        return row | {"error": "pdf_error"}, None
    (out / f"{pdf_id}.json").write_text(json.dumps(doc, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    row.update(pages=doc["pages"], **stats)
    if not with_check:
        return row, None
    lowest, counted, same = check(path, doc, firsts)
    return row, {"id": pdf_id, "text_min": "" if lowest is None else f"{lowest:.4f}",
                 "text_pages": counted, "first_origin_same": same}


def select(root, level):
    """manifest.tsv에서 등급이 맞는 PDF를 pdf_sha256 기준으로 처음 나온 순서대로 고른다."""
    with open(root / "manifest.tsv", encoding="utf-8", newline="") as f:
        rows = [row for row in csv.DictReader(f, delimiter="\t") if row["grade"] == level and row["pdf"]]
    chosen = {}
    for row in rows:
        chosen.setdefault(row["pdf_sha256"][:16], root / row["pdf"])
    return chosen


def write_tsv(path, fields, rows):
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fields, delimiter="\t", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("root", type=Path)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument("--grade", default="A")
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--widths", action="store_true", help="pdf-v4 글자 전진 값(머리말)")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    work = [(path, args.out, pdf_id, args.check, args.widths) for pdf_id, path in select(args.root, args.grade).items()]
    if args.jobs > 1:
        with Pool(args.jobs) as pool:
            results = pool.map(process, work, chunksize=1)
    else:
        results = list(map(process, work))
    rows = [row for row, _ in results]
    write_tsv(args.out / "summary.tsv", FIELDS, rows)
    print("pdfs", len(rows), "pages", sum(row["pages"] or 0 for row in rows), "glyphs", sum(row["glyphs"] or 0 for row in rows),
          "unmapped", sum(row["unmapped"] or 0 for row in rows), "skipped", sum(row["skipped"] or 0 for row in rows), sep="\t")
    for reason, count in sorted(Counter(row["error"] for row in rows if row["error"]).items()):
        print("error", reason, count, sep="\t")
    if args.check:
        checks = [item for _, item in results if item]
        write_tsv(args.out / "check.tsv", CHECK_FIELDS, checks)
        mins = [float(item["text_min"]) for item in checks if item["text_min"]]
        print("text_min>=0.99", sum(v >= 0.99 for v in mins), "text_min<0.9", sum(v < 0.9 for v in mins),
              "no_text", len(checks) - len(mins), sep="\t")
        pages = sum(item["text_pages"] for item in checks)
        same = sum(item["first_origin_same"] for item in checks)
        print("first_origin_same", same, pages, f"{same / pages:.4f}" if pages else "", sep="\t")


if __name__ == "__main__":
    main()
