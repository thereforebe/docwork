#!/usr/bin/env python3
"""한/글 PDF(정답지)와 편집기 엔진의 조판 결과를 대조해 지표 M1~M9를 낸다.

쌍 폴더의 manifest.tsv(tools/hancom_pairs.py 결과)에서 등급이 맞는 행을 (doc_sha256, pdf_sha256) 기준으로
중복 없이 고른다. 엔진 결과는 tools/hancom_layout_probe.sh의 `<doc id>.<경로>.json`과 summary.tsv,
PDF 결과는 tools/hancom_pdf_glyphs.py의 `<pdf id>.json`과 summary.tsv를 읽는다. id는 sha256 앞 16자다.
경로는 엔진 summary.tsv에 실제로 있는 것만 open, reflow, edit1, edit 순서로 쓴다. open은 연 그대로, reflow는
줄 정보를 지우고 다시 조판한 것, edit1은 한 문단에 글자 하나를 넣었다 지운 것, edit는 2줄 이상인 본문·표 칸 문단
전부에 같은 일을 한 것이다(상세는 tools/hancom_layout_probe.rs 머리말). open·reflow만 있는 옛 출력도 그대로 읽는다.

줄 만들기는 양쪽에 같은 기하 규칙을 쓴다(엔진의 문단·칸 정보로 줄을 나누지 않는다).
- 공백(str.isspace)은 뺀다. 한/글 PDF에는 공백 글리프가 없는 것이 있다.
- 엔진 run은 화면 글자 displayText·displayCharX가 있으면 그것을 쓴다(자동 번호, 사용자 정의 영역 글자).
  PDF 글자 층 값 pdfText(화면 글자와 글자 수가 같다)가 있으면 글자는 그것을 쓴다(한컴 15평면 PUA는 한/글 PDF처럼
  U+F000, 2026-11-24 사용자 결정, 등록 output/hancom-fidelity/comp/pua1/rules.md). 위치는 그대로다.
- 세로 묶기: run의 기준선 차이가 VERTICAL_PDF_EM × 작은 쪽 글자 크기 이하이면 같은 묶음이다. PDF는 run 기준선,
  엔진은 출력기 baselines(run별 기준선)를 쓰고 두 쪽이 같은 함수(baseline_lines)를 탄다. run은 (기준선, 첫 글자 x)
  순으로 보며 묶음의 기준은 첫 run이라 연쇄로 번지지 않는다.
  baselines가 없거나 쪽·run 수가 layout과 맞지 않는 엔진 출력(옛 출력)만 옛 규칙을 쓴다: 상자가 작은 쪽 높이의
  VERTICAL_ENGINE_OVERLAP 이상 겹치면 같은 묶음, 묶음 위치는 첫 run의 상자 위끝이다.
- 가로 나누기: 묶음 안 글자를 x로 늘어놓고 원점→다음 원점 거리가 GAP_EM × 왼쪽 글자 크기를 넘으면 나눈다.
- 줄의 열쇠는 처음 KEY_CHARS 글자(짧은 줄은 전체)다. 쪽 안 순서는 묶음 기준선(옛 엔진 출력은 상자 위끝) 위→아래,
  같은 묶음 안은 왼쪽부터다.

지표(쌍 × 경로마다 분자·분모, 전체는 합):
- M1 쪽 수 일치. M2 PDF 쪽마다 같은 번호 엔진 쪽의 첫 줄 열쇠 일치(반복 줄 제외, 2쪽 이후 따로).
  반복 줄은 숫자 묶음을 `#` 한 글자로 바꾼 열쇠가 그쪽 쪽 수의 절반 이상이고 REPEAT_MIN_PAGES쪽 이상에 나오는 줄이다.
  양쪽 다 첫 줄이 없는 쪽은 일치로 본다.
- M3 문서 전체 줄 열쇠 열을 SequenceMatcher(autojunk=False)로 맞춰 짝지어진 PDF 줄 비율.
  엔진 쪽 비율은 칸 줄(첫 글자가 cellPath를 가진 run)과 본문 줄로 나눠 낸다.
- M4 짝지어진 줄에서 앞에서부터 같은 글자인 동안 i ≥ 1인 글자마다
  |(PDF x_i − x_0) × 엔진 쪽 폭(pt) / PDF 쪽 폭 − (엔진 x_i − x_0)|(pt)가 PDF 글자 크기의 0.02·0.05·0.1배 이내인 비율.
- M5 표 칸 넘침 쪽 수와 문서 수(엔진 summary.tsv, 문서 단위로 한 번만 센다).
- M6 M4에서 견준 글자(첫 글자 포함) 가운데 PDF 글꼴과 엔진 fontFamily의 첫 이름이 같은 비율.
  공백 제거·소문자·끝의 굵기/기울임 꼬리표 제거 뒤 FONT_ALIAS(영문·한글 이름이 다른 같은 글꼴)로 통일한다.
  PDF 글꼴이 Type3인 글자는 분모에서 빼고 따로 센다.

쪽 안 평면 위치(M7~M9). 좌표는 pt, 쪽 왼쪽 위 원점, y는 아래로 증가한다. 엔진 px는 PX_TO_PT배 한다.
PDF 좌표는 쪽마다 축별 배율을 곱해 엔진 좌표에 맞춘다. 한/글은 쪽 크기를 정수 pt mediabox(A4는 595×841, 엔진 A4는
595.28×841.89pt)로 내고, 글자는 600dpi 단위 좌표에 cm 배율을 걸어 그린다. 그 배율(추출기의 content_scale, 첫 BT 시점
누적 CTM의 |a|·|d|)이 공칭 0.12(72/600)이면 내용을 줄이지 않은 쪽(595.28×841.89pt 내용을 그대로 둠)이고,
0.11993·0.11987처럼 0.12보다 조금 작으면 쪽 크기에 맞춰 줄인 쪽이다. 한 PDF 안에서도 쪽마다 다르다.
- M7 글자 배율(glyph_scale): 글자마다 그 글자 run의 cs(추출기가 run마다 낸, 글리프를 그린 시점 CTM의 |a|·|d|)로 정한다.
  한/글은 한 쪽 안에서도 칠하기 연산 뒤 BT의 배율이 줄인 값에서 0.12로 바뀌기도 해서(정책브리핑 972쌍 PDF 441쪽,
  반대 방향 0) 쪽 하나의 값으로는 정할 수 없다. run에 cs가 없는 옛 추출 결과는 쪽 content_scale로 정한다(text_scale).
  배율 값은 분류에만 쓴다. 두 값이 모두 0.12이면(6자리 기록 기준 차이 < 5e-7) (1, 1),
  그 밖(줄인 쪽, null, 범위 밖)은 쪽 크기 비율(page_scale: 엔진 쪽 폭·높이 pt / PDF 쪽 폭·높이 pt)이다.
  줄인 쪽의 후보는 쪽 크기 비율과 0.12/배율 둘이다. 줄인 쪽은 한/글이 내용을 쪽 크기에 맞춰 줄인 것이라 쪽 크기
  비율과 뜻이 같고, 0.12/배율에는 600dpi 단위 정수 반올림이 섞이므로 쪽 크기 비율을 쓴다.
- M8·M9 선·그림 배율: 모든 쪽에 쪽 크기 비율을 쓴다. 한/글은 선·그림을 0.12 cm 밖에서 pt 좌표로 바로 그리므로
  글자와 다르게 다룬다. 줄이지 않은 쪽에서 선·그림이 실제로 줄었는지는 독립 신호로 확인하지 않았다.
- 배율은 쌍 자신의 PDF에서만 나오며 데이터에 맞춰 정하지 않는다(쪽 크기가 많이 다른 PDF는 위 pdf_page_size로 이미
  빠진다). M4는 이 규칙을 쓰지 않고 지금처럼 쪽 폭 비율만 쓴다.
같은 쪽 번호끼리만 견주고, 차이는 max(|dx|, |dy|)다. 문턱 POSITION_LIMITS(0.5·1·2pt)
셋을 함께 내며 판정 기준은 0.5pt다.
- M7 글자: 분모는 PDF 쪽의 공백 아닌 글자 전부(pdf_lines가 만든 줄의 글자, Type3 글자는 빼고 따로 센다).
  M3에서 짝지어진 줄 쌍 안에서 글자열을 글자 단위로 SequenceMatcher(autojunk=False) 정렬해 같은 글자끼리 짝짓는다
  (M4와 달리 첫 불일치에서 멈추지 않는다). 다른 쪽 번호로 밀린 줄과 짝 없는 글자는 실패다.
  PDF는 (글리프 원점 x, 기준선 y), 엔진은 (run x + charX(화면 글자면 displayCharX), 엔진 출력기 baselines의 기준선 y)다.
  M7_matched_0.5pt는 짝지어진 글자 가운데 0.5pt 안인 비율(보조값)이다. 일정한 어긋남이 있어도 빼지 않는다.
- M7g 글자 단위(줄 짝 없음): 분모는 M7과 같다(m7_den 공유). 같은 쪽 번호에서 같은 글자끼리, 좌표·배율·거리는 M7과
  같게 두고, 거리가 POSITION_LIMITS의 가장 큰 값(2pt) 안인 후보 전체를 (거리, 쪽 안 PDF 글자 순서, 쪽 안 엔진 글자
  순서)로 정렬해 탐욕적으로 한 번 일대일 배정한다. 엔진 글자는 engine_lines 줄의 글자 전부(공백 제외)다.
  0.5·1·2pt 통과 수는 그 한 배정에서 거리로 세므로 세 문턱이 포개진다. 줄 묶기 경계(기준선 차 0.3em)를 넘는
  작은 이동이 다른 글자의 줄 짝을 바꾸는 M7의 측정 오차가 없다. 대신 2pt 안에 같은 글자가 또 있으면(점선 리더 등)
  다른 동일 글자와 짝지어질 수 있다. M7과 달리 글자마다 M7 이상을 보장하지 않는다(가까운 쌍이 먼저 배정되므로).
- M8 가로·세로 선: PDF는 hancom_pdf_glyphs.py의 lines(stroke한 곧은 선분)와 rects(채운 축 나란 사각형) 가운데
  짧은 변이 THIN_RECT_PT 이하인 것(가운데 선을 중심선으로), 엔진은 출력기의 lines(레이어 트리 line과 stroke한 rectangle의 네 변 — PDF가 stroke한 re를 네 선분으로 세는 것과
  대칭, 2026-12-04 사용자 승인)와 같은 규칙의 rects다.
  얇은 채운 사각형은 먼저 같은 방향끼리 가장자리 간격이 FILL_GAP_PT 이하로 맞닿거나 겹치면 외접 사각형으로 합치고,
  합친 뒤 짧은 변이 THIN_RECT_PT를 넘으면 면 채움(그라데이션 띠 등)으로 보고 선에서 뺀다. 뺀 면 수와 면적은
  M8_fill_removed_pdf·M8_fill_removed_engine 행(num 면 수, den 면적 pt², 비율 없음)으로 따로 낸다.
  양 끝 좌표 차가 AXIS_TOLERANCE_PT 이하인 것만 가로·세로 선분으로 쓰고 기울어진 선·곡선은 뺀다. 선 두께는 쓰지 않는다.
  같은 선을 두 번 그린 것을 한 번으로 세려고, 쪽·방향마다 중심선 차가 AXIS_TOLERANCE_PT 이내인 선분을 묶어
  겹치는 구간을 합집합으로 만든다(문턱과 무관해 세 문턱의 분모가 같다). 점선(한/글 PDF는 1pt 미만 조각 여럿으로
  그린다)을 한 선으로 보려고, 합집합 구간 가운데 MIN_LINE_PT 미만 조각끼리 간격이 DASH_GAP_PT 이하이면 한 선으로 잇는다.
  MIN_LINE_PT 이상인 선분은 잇지 않으므로 긴 선분 사이의 실제 끊김은 남는다. 그 뒤 MIN_LINE_PT 미만은 뺀다.
  값은 PDF 선 길이 가운데 엔진 선(중심선 차 ≤ 문턱, 구간을 양 끝으로 문턱만큼 늘린 합집합)이 덮는 길이의 비율이다.
  긴 선 하나와 칸마다 나눈 선은 길이로 견주므로 서로 덮는다. M8_engine_only_0.5pt는 엔진 선 길이 가운데
  PDF 선이 0.5pt 문턱으로 덮지 못한 길이다.
- M9 그림: PDF는 Image XObject Do마다 CTM 사각형을 추적한 클립과 교집합한 것, 엔진은 출력기 images(imagePaintBBox를
  paintClip·조상 clipRect로 자른 보이는 사각형)다. 변이 MIN_IMAGE_PT 미만인 그림은 양쪽에서 뺀다. 같은 쪽에서
  IoU가 0보다 큰 쌍을 IoU 큰 순서로 1:1 짝짓고, 네 변(왼·위·오른·아래) 차가 모두 문턱 안인 그림 수를 PDF 그림 수로 나눈다.
  M9_engine_only는 짝 없는 엔진 그림 수다. 짝짓기 전에, 한/글이 그림 하나를 같은 폭 가로띠 여럿으로 나눠 그린 것을
  하나로 보려고 같은 쪽에서 좌우 끝이 TILE_TOLERANCE_PT 안으로 같고 위아래가 맞닿은(간격 TILE_TOLERANCE_PT 이하)
  그림을 합친다(양쪽 같은 규칙). 합쳐 없어진 수는 M9_tiles_merged_pdf·M9_tiles_merged_engine 행으로 낸다.
- 엔진 출력에 baselines가 없거나 쪽·run 수가 layout과 맞지 않으면 M7을, 엔진 lines·images나 PDF 쪽의 lines가 없거나
  엔진 쪽 값이 null(레이어 트리 실패)이면 M8·M9를 쌍 단위로 비운다. 다른 지표는 그대로 낸다.
  필드가 아예 없는 옛 출력은 세지 않고, 수 불일치·null로 비운 것은 M7_unmeasured·M8_unmeasured·M9_unmeasured 행
  (num 쌍 수, den 쪽 수, 비율 없음)으로 낸다.

열기 대비 안정성(edit1·edit 경로에만 낸다. 같은 문서의 open 엔진 출력과 견주며, PDF는 쓰지 않는다):
- S1 쪽 수가 open과 같으면 1, 다르면 0이다(실제 편집한 고유 문서마다 분모 1).
- S2 open의 쪽마다 같은 번호 편집 쪽의 첫 줄 열쇠(first_keys, 반복 줄 제외)가 같은 쪽 수를 open 쪽 수로 나눈 것이다.
  양쪽 다 첫 줄이 없는 쪽은 같은 것으로 본다.
- S3 문서 전체 줄 열쇠 열을 SequenceMatcher(autojunk=False)로 맞춰 짝지어진 open 줄 수를 open 줄 수로 나눈 것이다.
- 줄은 engine_lines의 상자 겹침 규칙(baselines를 넘기지 않음)으로 만든다. open·편집 모두 엔진 출력이라 양쪽 규칙이
  같으므로 M2·M3의 기준선 규칙으로 바꾸지 않았다. 편집 행이 지표에 들어가는 쌍(오류 없음)에서만 세며,
  open 행이 엔진 오류이거나 출력이 없으면 그 쌍의 S 값은 비워 합에서 뺀다.
- edits가 0인 문서는 S에서 제외하고, edit_fail이 양수인 경로는 engine_edit_error로 제외한다.
  summary의 S1~S3는 같은 문서의 PDF 참조가 여러 개여도 한 번만 센다.

제외와 부분집합:
- 첫 쪽 크기가 엔진과 PAGE_SIZE_TOLERANCE 넘게 다른 PDF는 오류 `pdf_page_size`로 빼고 지표에 넣지 않는다.
  문서에 저장된 인쇄 설정대로 한/글이 2쪽 모아 찍기로 저장한 PDF(A4 가로, 글자 약 0.71배)가 여기에 든다.
- font_ok는 열기 경로에서 Type3 글자가 0이고 M6이 FONT_OK_M6 이상인 쌍이다(모든 경로 행에 같은 값).
  대응된 글자의 이름에 따른 후보 선별이며 실제 글꼴 파일·문자별 대체·폭의 동일성을 보장하지 않는다.
  summary-fontok.tsv가 이 쌍만으로 낸 지표다. font_ok는 측정기(줄 짝)에 따라 움직이므로 측정기끼리 비교할 때는
  --docs로 고정 문서 목록을 주어 summary-docs.tsv(그 문서만의 지표)를 쓴다.

출력(`--out`): pairs.tsv(쌍 × 경로, M7~M9 열은 맨 뒤, 나중에 더한 m7g 열은 그 끝), summary.tsv(경로 × 지표, 표준 출력에도 찍음,
M7~M9 행은 M5 다음, M7g 행은 M7_type3 다음,
S 행은 편집 경로 블록 끝),
summary-fontok.tsv, fonts.tsv(불일치 글꼴 조합 경로별 상위 50), worst.tsv(유형·경로별 가장 나쁜 쌍 20). 본문 글자와 파일 이름은 넣지 않는다.

사용: python3 -I tools/hancom_compare.py <쌍 폴더> [--engine <폴더>] [--pdf <폴더>] [--out <폴더>] [--grade A] [--jobs N]
결과는 Git 제외 폴더(output/)에 둔다.
"""
import argparse
import csv
import json
import os
import re
from bisect import bisect_left, bisect_right
from collections import Counter
from difflib import SequenceMatcher
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
P1 = ROOT / "output/hancom-fidelity/p1"
MODES = ("open", "reflow", "edit1", "edit")
PX_TO_PT = 0.75
KEY_CHARS = 8
GAP_EM = 3.0
VERTICAL_PDF_EM = 0.3
BOUNDARY_EPS = 1e-6  # 좌표 변환 왕복의 부동소수 오차(1e-14대)가 규칙 상수의 정확한 경계에서 판정을 뒤집지 않게 한다.
VERTICAL_ENGINE_OVERLAP = 0.5
REPEAT_MIN_PAGES = 3
M4_LIMITS = (0.02, 0.05, 0.1)
PAGE_SIZE_TOLERANCE = 0.05
FONT_OK_M6 = 0.99
TOP_FONTS = 50
TOP_WORST = 20
POSITION_LIMITS = (0.5, 1.0, 2.0)
LIMIT_KEYS = ("05", "1", "2")
AXIS_TOLERANCE_PT = 0.1
THIN_RECT_PT = 3.0
MIN_LINE_PT = 1.0
MIN_IMAGE_PT = 2.0
FILL_GAP_PT = 0.05
HANCOM_UNIT_SCALE = 0.12  # 600dpi 단위 → pt(72/600)
UNIT_SCALE_EPS = 5e-7  # content_scale은 소수 6자리로 기록된다.
DASH_GAP_PT = 3.0
TILE_TOLERANCE_PT = 0.1
FIELDS = [
    "doc", "pdf", "mode", "engine_pages", "pdf_pages",
    "m1_num", "m1_den", "m2_num", "m2_den", "m2_from2_num", "m2_from2_den",
    "m3_num", "m3_den", "m3_body_num", "m3_body_den", "m3_cell_num", "m3_cell_den",
    "m4_002_num", "m4_005_num", "m4_01_num", "m4_den",
    "m6_num", "m6_den", "m6_type3", "s1_num", "s1_den", "s2_num", "s2_den", "s3_num", "s3_den",
    "m5_pages", "font_ok", "error",
    "m7_05_num", "m7_1_num", "m7_2_num", "m7_den", "m7_matched", "m7_type3",
    "m8_05_num", "m8_1_num", "m8_2_num", "m8_den", "m8_engine_only", "m8_engine_den",
    "m9_05_num", "m9_1_num", "m9_2_num", "m9_den", "m9_engine_only", "m9_engine_den",
    "m7_skip_pages", "m8_fill_count", "m8_fill_area", "m8_engine_fill_count", "m8_engine_fill_area", "m8_skip_pages",
    "m9_merged", "m9_engine_merged", "m9_skip_pages",
    "m7g_05_num", "m7g_1_num", "m7g_2_num",
]
POSITION_KEYS = [name for name in FIELDS if name[:2] in ("m7", "m8", "m9")]
FONT_TAIL = re.compile(r"[,-]?(bold|italic|oblique)+$")
# 같은 글꼴의 다른 이름(PDF의 PostScript 이름 → 문서의 한글 이름). 정리한 이름 기준.
# shortcut: 기준선 불일치 상위 50개에서 확인한 것만 넣었다, 새 묶음에서 fonts.tsv 상위에 같은 글꼴 쌍이 보이면 더한다.
FONT_ALIAS = {
    "malgungothic": "맑은고딕", "batang": "바탕", "batangche": "바탕체", "gulim": "굴림", "gulimche": "굴림체",
    "dotum": "돋움", "dotumche": "돋움체", "hcrbatang": "함초롬바탕", "hcrdotum": "함초롬돋움",
    "haansoftbatang": "한컴바탕", "haansoftdotum": "한컴돋움", "hancomgothic": "한컴고딕",
    "h2mjsm": "hy신명조", "hysinmyeongjo-medium": "hy신명조", "h2hdrm": "hy헤드라인m", "h2gtrm": "hy중고딕",
    "kopubworldbatanglight": "kopubworld바탕체light", "timesnewromanpsmt": "timesnewroman",
    "palatinolinotype-roman": "palatinolinotype",
    # Windows 직접 변환 묶음(2026-11-15)에서 더한 것. 굵기 꼬리표(Bold)는 위에서 먼저 떨어진다.
    "kopubbatang": "kopub바탕체", "kopubbatanglight": "kopub바탕체light", "kopubbatangmedium": "kopub바탕체medium",
    "kopubdotum": "kopub돋움체", "kopubdotumlight": "kopub돋움체light", "kopubdotummedium": "kopub돋움체medium",
    "nanummyeongjo": "나눔명조", "arialmt": "arial", "haanygodic23": "한컴윤고딕230",
    "hancomgothicregular": "한컴고딕", "h2gtre": "hy견고딕",
}


def font_name(name):
    """글꼴 이름 견주기용: 엔진 대체 목록은 첫 이름, 공백 제거, 소문자, 끝의 굵기/기울임 꼬리표 제거, 별칭 통일."""
    name = FONT_TAIL.sub("", re.sub(r"\s+", "", name.split(",")[0]).lower())
    return FONT_ALIAS.get(name, name)


def split_lines(groups):
    """groups: [(묶음 y, [(글자, x, 크기, 글꼴, 칸 여부, 기준선 y)])]. 가로 간격으로 나눈 줄 목록(위→아래, 왼쪽→오른쪽)."""
    lines = []
    for y, chars in groups:
        chars = sorted(chars, key=lambda c: c[1])
        start = 0
        for i in range(1, len(chars) + 1):
            if i == len(chars) or chars[i][1] - chars[i - 1][1] > GAP_EM * chars[i - 1][2] + BOUNDARY_EPS:
                lines.append((y, chars[start][1], chars[start:i]))
                start = i
    lines.sort(key=lambda line: (line[0], line[1]))
    return [{"chars": chars, "key": "".join(c[0] for c in chars[:KEY_CHARS]), "cell": chars[0][4]}
            for _, _, chars in lines]


def baseline_lines(items):
    """items: [(기준선 y, 글자 크기, 글자 목록)] (run 하나에 하나, pt). 기준선 근접으로 묶어 split_lines로 줄을 낸다.
    PDF와 기준선이 있는 엔진 출력이 함께 쓴다. 묶음의 기준은 (기준선, 첫 글자 x) 순으로 첫 run이다."""
    items = sorted(items, key=lambda item: (item[0], item[2][0][1]))
    groups = []
    for y, size, chars in items:
        if groups and y - groups[-1][0] <= VERTICAL_PDF_EM * min(size, groups[-1][1]) + BOUNDARY_EPS:
            groups[-1][2].extend(chars)
        else:
            groups.append([y, size, list(chars)])
    return split_lines([(y, chars) for y, _, chars in groups])


def pdf_lines(page):
    """PDF 쪽 하나의 줄. x는 pt, 크기는 PDF 글자 크기(pt). 글자는 (글자, x, 크기, 글꼴, False, 기준선 y, cs)."""
    items = []
    for run in page["runs"]:
        # shortcut: 글리프 하나가 글자 여러 개인 run("len")은 건너뛴다. 현재 데이터에 없음, 생기면 글자별로 펼친다.
        if "len" in run:
            continue
        # 일곱째 값은 run의 CTM 배율 cs(옛 추출 결과는 None). 엔진 글자는 여섯 값이다.
        chars = [(ch, x, run["size"], run["font"], False, run["y"], run.get("cs"))
                 for ch, x in zip(run["text"], run["x"]) if not ch.isspace()]
        if chars:
            items.append((run["y"], run["size"], chars))
    return baseline_lines(items)


def engine_lines(page, baselines=None):
    """엔진 쪽 하나의 줄. px를 pt로 바꾼다. baselines는 run마다 기준선 y(px)다. 있으면 PDF와 같은 기준선 규칙
    (baseline_lines)으로 묶고, 없으면(옛 출력) 상자 겹침으로 묶으며 글자의 기준선은 None이다."""
    items = []
    for index, run in enumerate(page["runs"]):
        text = run.get("pdfText") or run.get("displayText", run["text"])
        offsets = run.get("displayCharX", run["charX"])
        size = run["fontSize"] * PX_TO_PT
        cell = "cellPath" in run
        base = None if baselines is None else float(baselines[index]) * PX_TO_PT
        chars = [(ch, (run["x"] + dx) * PX_TO_PT, size, run["fontFamily"], cell, base)
                 for ch, dx in zip(text, offsets) if not ch.isspace()]
        if chars:
            items.append((run["y"], run["h"], chars) if base is None else (base, size, chars))
    if baselines is not None:
        return baseline_lines(items)
    items.sort(key=lambda item: (item[0], item[2][0][1]))
    groups = []
    for top, height, chars in items:
        if groups:
            ref_top, ref_height = groups[-1][0], groups[-1][1]
            overlap = min(top + height, ref_top + ref_height) - max(top, ref_top)
            if overlap >= VERTICAL_ENGINE_OVERLAP * min(height, ref_height):
                groups[-1][2].extend(chars)
                continue
        groups.append([top, height, list(chars)])
    return split_lines([(top, chars) for top, _, chars in groups])


def repeated_keys(pages):
    """쪽마다 반복되는 줄의 뭉갠 열쇠 집합."""
    seen = Counter(key for lines in pages for key in {re.sub(r"\d+", "#", line["key"]) for line in lines})
    need = max(REPEAT_MIN_PAGES, len(pages) / 2)
    return {key for key, count in seen.items() if count >= need}


def first_keys(pages):
    repeated = repeated_keys(pages)
    firsts = []
    for lines in pages:
        rest = [line["key"] for line in lines if re.sub(r"\d+", "#", line["key"]) not in repeated]
        firsts.append(rest[0] if rest else None)
    return firsts


def page_size_differs(pdf, engine):
    """첫 쪽의 폭이나 높이가 엔진과 PAGE_SIZE_TOLERANCE 넘게 다르면 참(모아 찍기 PDF)."""
    if not pdf["layout"] or not engine["size"]:
        return False
    page = pdf["layout"][0]
    return any(abs(got / (want * PX_TO_PT) - 1) > PAGE_SIZE_TOLERANCE
               for got, want in zip((page["width"], page["height"]), engine["size"][0]))


def font_clean(row):
    """열기 경로 행 기준: Type3 글자가 없고 견준 글자의 글꼴이 FONT_OK_M6 이상 같다."""
    return bool(not row["error"] and row["m6_type3"] == 0 and row["m6_den"]
                and row["m6_num"] >= FONT_OK_M6 * row["m6_den"])


def page_scale(pdf, engine, p):
    """쪽 p의 쪽 크기 비율 (엔진 쪽 폭 pt / PDF 쪽 폭, 높이도 같음). 어느 한쪽에 그 쪽이 없으면 (1, 1). M8·M9가 쓴다."""
    if p >= len(pdf["layout"]) or p >= len(engine["size"]):
        return 1.0, 1.0
    page, (width, height) = pdf["layout"][p], engine["size"][p]
    return width * PX_TO_PT / page["width"], height * PX_TO_PT / page["height"]


def scale_for(pdf, engine, p, content):
    """CTM 배율 content가 두 값 모두 HANCOM_UNIT_SCALE이면 줄이지 않은 것이라 (1, 1), 아니면(null 포함) 쪽 크기 비율."""
    if content and all(abs(v - HANCOM_UNIT_SCALE) < UNIT_SCALE_EPS for v in content):
        return 1.0, 1.0
    return page_scale(pdf, engine, p)


def text_scale(pdf, engine, p):
    """쪽 content_scale로 정한 M7 글자 배율(run에 cs가 없는 옛 추출 결과용)."""
    return scale_for(pdf, engine, p, pdf["layout"][p].get("content_scale") if p < len(pdf["layout"]) else None)


def glyph_scale(pdf, engine, p, cs):
    """M7 글자 배율. 글자 run의 CTM 배율 cs로 정하고, cs가 None(옛 추출 결과)이면 쪽 content_scale로 정한다."""
    return text_scale(pdf, engine, p) if cs is None else scale_for(pdf, engine, p, cs)


def engine_baselines(engine):
    """(쪽마다 run별 기준선 목록, 미측정 쪽 수). 필드가 없으면 (None, ""), 쪽·run 수가 layout과 맞지 않으면
    (None, 맞지 않는 쪽 수)로 M7을 비운다."""
    bases = engine.get("baselines")
    if bases is None:
        return None, ""
    if len(bases) != len(engine["layout"]):
        return None, len(engine["layout"])
    bad = sum(len(base) != len(page["runs"]) for base, page in zip(bases, engine["layout"]))
    return (None, bad) if bad else (bases, 0)


def char_pairs(pairs):
    """M3 줄 쌍 가운데 같은 쪽 번호인 것에서 글자 단위로 정렬해 짝지은 (쪽, PDF 글자, 엔진 글자). Type3 글자도 낸다."""
    for (pp, pline), (ep, eline) in pairs:
        if pp != ep:
            continue
        pchars, echars = pline["chars"], eline["chars"]
        matcher = SequenceMatcher(None, [c[0] for c in pchars], [c[0] for c in echars], autojunk=False)
        for block in matcher.get_matching_blocks():
            for k in range(block.size):
                yield pp, pchars[block.a + k], echars[block.b + k]


def glyph_position(pdf, engine, pdf_pages, pairs):
    """M7 분자·분모. PDF 좌표는 글자 배율(glyph_scale, 글자 run의 cs)로 엔진 쪽에 맞춘다."""
    chars = [c for lines in pdf_pages for line in lines for c in line["chars"]]
    type3 = sum(c[3] == "Type3" for c in chars)
    within, matched = [0] * len(POSITION_LIMITS), 0
    for p, pc, ec in char_pairs(pairs):
        if pc[3] == "Type3":
            continue
        matched += 1
        sx, sy = glyph_scale(pdf, engine, p, pc[6])
        diff = max(abs(pc[1] * sx - ec[1]), abs(pc[5] * sy - ec[5]))
        for j, limit in enumerate(POSITION_LIMITS):
            within[j] += diff <= limit
    row = {f"m7_{key}_num": n for key, n in zip(LIMIT_KEYS, within)}
    return row | {"m7_den": len(chars) - type3, "m7_matched": matched, "m7_type3": type3}


def glyph_matches(pdf, engine, pdf_pages, eng_pages):
    """M7g 짝: 쪽마다 줄 짝 없이 같은 글자끼리 위치로 일대일 짝지은 [(쪽, PDF 글자, 엔진 글자, 거리)].
    PDF 글자는 M7 분모와 같은 것(Type3 제외), 엔진 글자는 engine_lines 줄의 글자 전부다. 거리는 M7과 같은
    max(|dx|, |dy|)이고 POSITION_LIMITS의 가장 큰 값 안인 후보만 둔다. 후보를 (거리, 쪽 안 PDF 글자 순서,
    쪽 안 엔진 글자 순서)로 정렬해 앞에서부터 양쪽 모두 비어 있으면 배정한다(탐욕적, 한 번)."""
    cap = POSITION_LIMITS[-1]
    out = []
    for p, lines in enumerate(pdf_pages):
        if p >= len(eng_pages):
            break
        buckets = {}
        for ec in (c for line in eng_pages[p] for c in line["chars"]):
            buckets.setdefault(ec[0], []).append(ec)
        # 같은 글자 버킷을 기준선 순으로 두고 ±cap 창만 본다(점선 리더·표 숫자가 많은 쪽의 O(n²)을 피한다).
        index = {}
        for ch, group in buckets.items():
            order = sorted(range(len(group)), key=lambda k: group[k][5])
            index[ch] = ([group[k][5] for k in order], [group[k] for k in order])
        eng_order = {id(ec): k for k, ec in enumerate(c for line in eng_pages[p] for c in line["chars"])}
        pchars = [c for line in lines for c in line["chars"] if c[3] != "Type3"]
        cands = []
        for i, pc in enumerate(pchars):
            if pc[0] not in index:
                continue
            ys, group = index[pc[0]]
            sx, sy = glyph_scale(pdf, engine, p, pc[6])
            x, y = pc[1] * sx, pc[5] * sy
            for ec in group[bisect_left(ys, y - cap - 1):bisect_right(ys, y + cap + 1)]:
                diff = max(abs(x - ec[1]), abs(y - ec[5]))
                if diff <= cap:
                    cands.append((diff, i, eng_order[id(ec)], ec))
        cands.sort(key=lambda c: c[:3])
        used_p, used_e = set(), set()
        for diff, i, k, ec in cands:
            if i not in used_p and k not in used_e:
                used_p.add(i)
                used_e.add(k)
                out.append((p, pchars[i], ec, diff))
    return out


def glyph_position_free(pdf, engine, pdf_pages, eng_pages):
    """M7g 분자(분모는 m7_den 공유). 한 배정(glyph_matches)에서 거리로 세므로 0.5·1·2pt 통과가 포개진다."""
    within = [0] * len(POSITION_LIMITS)
    for _, _, _, diff in glyph_matches(pdf, engine, pdf_pages, eng_pages):
        for j, limit in enumerate(POSITION_LIMITS):
            within[j] += diff <= limit
    return {f"m7g_{key}_num": n for key, n in zip(LIMIT_KEYS, within)}


def merge_thin(rects):
    """짧은 변이 THIN_RECT_PT 이하인 채운 사각형을 같은 방향끼리, 가장자리 간격이 FILL_GAP_PT 이하로 맞닿거나 겹치면
    외접 사각형으로 합친다. 반환: (선으로 쓸 사각형, 면 채움으로 뺀 사각형). 합친 뒤 짧은 변이 THIN_RECT_PT를 넘으면
    면 채움(그라데이션 띠 등)이다."""
    lines, fills = [], []
    for horizontal in (True, False):
        group = sorted((r for r in rects if min(r[2], r[3]) <= THIN_RECT_PT and (r[2] >= r[3]) == horizontal),
                       key=lambda r: r[1])
        parent = list(range(len(group)))

        def find(i):
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i

        for i, a in enumerate(group):
            for j in range(i + 1, len(group)):
                b = group[j]
                if b[1] > a[1] + a[3] + FILL_GAP_PT:
                    break  # 위끝 순서라 뒤는 모두 세로로 떨어져 있다.
                if max(a[0], b[0]) - min(a[0] + a[2], b[0] + b[2]) <= FILL_GAP_PT:
                    parent[find(j)] = find(i)
        parts = {}
        for i, r in enumerate(group):
            parts.setdefault(find(i), []).append(r)
        for part in parts.values():
            x0, y0 = min(r[0] for r in part), min(r[1] for r in part)
            box = (x0, y0, max(r[0] + r[2] for r in part) - x0, max(r[1] + r[3] for r in part) - y0)
            (lines if min(box[2], box[3]) <= THIN_RECT_PT else fills).append(box)
    return lines, fills


def chain_dashes(intervals):
    """한 중심선 위 구간(정렬, 서로 떨어짐)에서 MIN_LINE_PT 미만 조각끼리 간격 DASH_GAP_PT 이하이면 한 선으로 잇는다.
    MIN_LINE_PT 이상인 선분은 잇지 않고, 그 앞뒤에서 사슬을 끊는다."""
    out, run = [], None
    for a, b in intervals:
        if b - a < MIN_LINE_PT:
            if run is not None and a - run[1] <= DASH_GAP_PT:
                run[1] = b
                continue
            if run is not None:
                out.append(run)
            run = [a, b]
        else:
            if run is not None:
                out.append(run)
                run = None
            out.append([a, b])
    if run is not None:
        out.append(run)
    return out


def axis_segments(lines, rects, sx, sy):
    """쪽 하나의 가로·세로 선분을 방향별로 합친 {가로 여부: [(중심선, 시작, 끝)]}(pt)와 면 채움으로 뺀 사각형 목록."""
    raw = []
    for x1, y1, x2, y2, *_ in lines:
        x1, y1, x2, y2 = x1 * sx, y1 * sy, x2 * sx, y2 * sy
        if abs(y1 - y2) <= AXIS_TOLERANCE_PT:
            raw.append((True, (y1 + y2) / 2, min(x1, x2), max(x1, x2)))
        elif abs(x1 - x2) <= AXIS_TOLERANCE_PT:
            raw.append((False, (x1 + x2) / 2, min(y1, y2), max(y1, y2)))
    thin, fills = merge_thin([(x * sx, y * sy, w * sx, h * sy) for x, y, w, h in rects])
    for x, y, w, h in thin:
        raw.append((True, y + h / 2, x, x + w) if w >= h else (False, x + w / 2, y, y + h))
    merged = {True: [], False: []}
    for horizontal in (True, False):
        segments = sorted(seg[1:] for seg in raw if seg[0] == horizontal)
        start = 0
        while start < len(segments):
            # 묶음의 기준은 첫 선분이라 연쇄로 번지지 않는다.
            end = start
            while end < len(segments) and segments[end][0] - segments[start][0] <= AXIS_TOLERANCE_PT:
                end += 1
            group = segments[start:end]
            center = sum(seg[0] for seg in group) / len(group)
            merged[horizontal] += [(center, a, b) for a, b in chain_dashes(union((a, b) for _, a, b in group))
                                   if b - a >= MIN_LINE_PT]
            start = end
        merged[horizontal].sort()
    return merged, fills


def union(intervals):
    """구간 합집합(겹치는 것만 잇는다)."""
    out = []
    for a, b in sorted(intervals):
        if out and a <= out[-1][1]:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return out


def covered(target, cover, limit):
    """target 선분 길이 가운데 cover 선분(중심선 차 ≤ limit, 구간을 양 끝 limit만큼 늘림)이 덮는 길이."""
    centers = [seg[0] for seg in cover]
    total = 0.0
    for center, a, b in target:
        lo, hi = bisect_left(centers, center - limit), bisect_right(centers, center + limit)
        for c, d in union((max(s[1] - limit, a), min(s[2] + limit, b)) for s in cover[lo:hi]):
            total += max(d - c, 0.0)
    return total


def null_pages(*lists):
    """쪽별 목록 여럿에서 값이 null(레이어 트리 실패)인 쪽 수."""
    return len({p for values in lists for p, v in enumerate(values) if v is None})


def line_position(pdf, engine):
    """M8 분자·분모(길이, pt)와 면 채움으로 뺀 수·면적. 도형 값이 없으면 미측정 쪽 수만 낸다."""
    pdf_layout, eng_lines, eng_rects = pdf["layout"], engine.get("lines"), engine.get("rects")
    if eng_lines is None or eng_rects is None or any("lines" not in page for page in pdf_layout):
        return {}
    skipped = null_pages(eng_lines, eng_rects)
    if skipped:
        return {"m8_skip_pages": skipped}
    within, den, eng_only, eng_den = [0.0] * len(POSITION_LIMITS), 0.0, 0.0, 0.0
    fills, eng_fills = [], []
    empty = ({True: [], False: []}, [])
    for p in range(max(len(pdf_layout), len(eng_lines))):
        sx, sy = page_scale(pdf, engine, p)
        theirs, their_fills = (axis_segments(pdf_layout[p]["lines"], pdf_layout[p]["rects"], sx, sy)
                               if p < len(pdf_layout) else empty)
        mine, my_fills = (axis_segments(eng_lines[p], eng_rects[p], PX_TO_PT, PX_TO_PT)
                          if p < len(eng_lines) else empty)
        fills += their_fills
        eng_fills += my_fills
        for horizontal in (True, False):
            den += sum(b - a for _, a, b in theirs[horizontal])
            length = sum(b - a for _, a, b in mine[horizontal])
            eng_den += length
            eng_only += length - covered(mine[horizontal], theirs[horizontal], POSITION_LIMITS[0])
            for j, limit in enumerate(POSITION_LIMITS):
                within[j] += covered(theirs[horizontal], mine[horizontal], limit)
    row = {f"m8_{key}_num": round(n, 3) for key, n in zip(LIMIT_KEYS, within)}
    return row | {"m8_den": round(den, 3), "m8_engine_only": round(eng_only, 3), "m8_engine_den": round(eng_den, 3),
                  "m8_fill_count": len(fills), "m8_fill_area": round(sum(w * h for _, _, w, h in fills), 3),
                  "m8_engine_fill_count": len(eng_fills),
                  "m8_engine_fill_area": round(sum(w * h for _, _, w, h in eng_fills), 3), "m8_skip_pages": 0}


def iou(a, b):
    w = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
    h = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    inter = w * h
    return inter / (a[2] * a[3] + b[2] * b[3] - inter)


def merge_tiles(rects):
    """좌우 끝이 TILE_TOLERANCE_PT 안으로 같고 위아래가 맞닿은(간격 TILE_TOLERANCE_PT 이하) 그림을 하나로 합친다
    (한/글 PDF가 그림 하나를 가로띠로 나눠 그린 것). 반환: (그림 목록, 합쳐 없어진 수)."""
    out = []
    for r in sorted(rects, key=lambda r: (r[1], r[0])):
        for g in out:
            if (abs(g[0] - r[0]) <= TILE_TOLERANCE_PT and abs(g[0] + g[2] - r[0] - r[2]) <= TILE_TOLERANCE_PT
                    and abs(r[1] - (g[1] + g[3])) <= TILE_TOLERANCE_PT):
                x0, x1 = min(g[0], r[0]), max(g[0] + g[2], r[0] + r[2])
                g[:] = [x0, g[1], x1 - x0, max(g[1] + g[3], r[1] + r[3]) - g[1]]
                break
        else:
            out.append(list(r))
    return out, len(rects) - len(out)


def image_position(pdf, engine):
    """M9 분자·분모(그림 수)와 가로띠를 합친 수. 도형 값이 없으면 미측정 쪽 수만 낸다."""
    pdf_layout, eng_images = pdf["layout"], engine.get("images")
    if eng_images is None or any("images" not in page for page in pdf_layout):
        return {}
    skipped = null_pages(eng_images)
    if skipped:
        return {"m9_skip_pages": skipped}
    within, den, eng_only, eng_den, merged, eng_merged = [0] * len(POSITION_LIMITS), 0, 0, 0, 0, 0
    for p in range(max(len(pdf_layout), len(eng_images))):
        sx, sy = page_scale(pdf, engine, p)
        theirs, n = merge_tiles([[r[0] * sx, r[1] * sy, r[2] * sx, r[3] * sy]
                                 for r in (pdf_layout[p]["images"] if p < len(pdf_layout) else [])])
        merged += n
        theirs = [r for r in theirs if min(r[2], r[3]) >= MIN_IMAGE_PT]
        mine, n = merge_tiles([[v * PX_TO_PT for v in r] for r in (eng_images[p] if p < len(eng_images) else [])])
        eng_merged += n
        mine = [r for r in mine if min(r[2], r[3]) >= MIN_IMAGE_PT]
        candidates = sorted(((-iou(a, b), i, j) for i, a in enumerate(theirs) for j, b in enumerate(mine)
                             if iou(a, b) > 0))
        used_pdf, used_eng = set(), set()
        for _, i, j in candidates:
            if i in used_pdf or j in used_eng:
                continue
            used_pdf.add(i)
            used_eng.add(j)
            a, b = theirs[i], mine[j]
            diff = max(abs(a[0] - b[0]), abs(a[1] - b[1]),
                       abs(a[0] + a[2] - b[0] - b[2]), abs(a[1] + a[3] - b[1] - b[3]))
            for k, limit in enumerate(POSITION_LIMITS):
                within[k] += diff <= limit
        den += len(theirs)
        eng_den += len(mine)
        eng_only += len(mine) - len(used_eng)
    row = {f"m9_{key}_num": n for key, n in zip(LIMIT_KEYS, within)}
    return row | {"m9_den": den, "m9_engine_only": eng_only, "m9_engine_den": eng_den,
                  "m9_merged": merged, "m9_engine_merged": eng_merged, "m9_skip_pages": 0}


def compare(pdf, engine):
    """PDF·엔진 dict 하나씩을 대조해 지표 분자·분모와 불일치 글꼴 조합 Counter를 낸다."""
    pdf_pages = [pdf_lines(page) for page in pdf["layout"]]
    bases, m7_skip = engine_baselines(engine)
    eng_pages = [engine_lines(page, None if bases is None else bases[p]) for p, page in enumerate(engine["layout"])]
    row = {"engine_pages": engine["pages"], "pdf_pages": pdf["pages"],
           "m1_num": int(engine["pages"] == pdf["pages"]), "m1_den": 1}
    pdf_first, eng_first = first_keys(pdf_pages), first_keys(eng_pages)
    same = [i < len(eng_first) and eng_first[i] == key for i, key in enumerate(pdf_first)]
    row.update(m2_num=sum(same), m2_den=len(same), m2_from2_num=sum(same[1:]), m2_from2_den=len(same[1:]))

    pdf_seq = [(p, line) for p, lines in enumerate(pdf_pages) for line in lines]
    eng_seq = [(p, line) for p, lines in enumerate(eng_pages) for line in lines]
    matcher = SequenceMatcher(None, [line["key"] for _, line in pdf_seq], [line["key"] for _, line in eng_seq],
                              autojunk=False)
    pairs = [(pdf_seq[block.a + k], eng_seq[block.b + k])
             for block in matcher.get_matching_blocks() for k in range(block.size)]
    matched_eng = [line for _, (_, line) in pairs]
    row.update(m3_num=len(pairs), m3_den=len(pdf_seq),
               m3_body_num=sum(not line["cell"] for line in matched_eng),
               m3_body_den=sum(not line["cell"] for _, line in eng_seq),
               m3_cell_num=sum(line["cell"] for line in matched_eng),
               m3_cell_den=sum(line["cell"] for _, line in eng_seq))

    within = [0] * len(M4_LIMITS)
    m4_den = m6_num = m6_den = type3 = 0
    fonts = Counter()
    for (pp, pline), (ep, eline) in pairs:
        # PDF 거리를 엔진 쪽 폭에 맞춰 늘린다(한/글 PDF는 쪽 내용을 조금 줄여 그린다).
        scale = engine["size"][ep][0] * PX_TO_PT / pdf["layout"][pp]["width"]
        p0, e0 = pline["chars"][0][1], eline["chars"][0][1]
        for i, (pc, ec) in enumerate(zip(pline["chars"], eline["chars"])):
            if pc[0] != ec[0]:
                break
            if i:
                diff = abs((pc[1] - p0) * scale - (ec[1] - e0))
                m4_den += 1
                for j, limit in enumerate(M4_LIMITS):
                    within[j] += diff <= limit * pc[2]
            if pc[3] == "Type3":
                type3 += 1
            elif font_name(pc[3]) == font_name(ec[3]):
                m6_num += 1
                m6_den += 1
            else:
                m6_den += 1
                fonts[(pc[3], ec[3])] += 1
    row.update(m4_002_num=within[0], m4_005_num=within[1], m4_01_num=within[2], m4_den=m4_den,
               m6_num=m6_num, m6_den=m6_den, m6_type3=type3)
    row.update(dict.fromkeys(POSITION_KEYS, ""), m7_skip_pages=m7_skip)
    if bases is not None:
        row.update(glyph_position(pdf, engine, pdf_pages, pairs))
        row.update(glyph_position_free(pdf, engine, pdf_pages, eng_pages))
    row.update(line_position(pdf, engine))
    row.update(image_position(pdf, engine))
    return row, fonts


def stability(open_pages, edit_pages):
    """open과 편집 경로의 쪽별 줄 목록(engine_lines 결과)을 견줘 S1~S3 분자·분모를 낸다."""
    open_first, edit_first = first_keys(open_pages), first_keys(edit_pages)
    open_keys = [line["key"] for lines in open_pages for line in lines]
    edit_keys = [line["key"] for lines in edit_pages for line in lines]
    matcher = SequenceMatcher(None, open_keys, edit_keys, autojunk=False)
    return {"s1_num": int(len(open_pages) == len(edit_pages)), "s1_den": 1,
            "s2_num": sum(i < len(edit_first) and edit_first[i] == key for i, key in enumerate(open_first)),
            "s2_den": len(open_first),
            "s3_num": sum(block.size for block in matcher.get_matching_blocks()), "s3_den": len(open_keys)}


def read_tsv(path):
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f, delimiter="\t"))


def process(item):
    """쌍 하나를 경로마다 대조한다. 실패는 오류 사유 행으로 남긴다."""
    doc_id, pdf_id, engine_dir, pdf_dir, engine_status, pdf_error, modes = item
    base = {"doc": doc_id, "pdf": pdf_id}
    pdf_path = pdf_dir / f"{pdf_id}.json"
    pdf = None
    if pdf_error is None or not pdf_path.exists():
        pdf_reason = "pdf_missing"
    elif pdf_error:
        pdf_reason = "pdf_error"
    else:
        pdf_reason = ""
        pdf = json.loads(pdf_path.read_text(encoding="utf-8"))
    results = []
    # 열기 대비 안정성(S1~S3)의 기준: 같은 문서의 open 출력 줄 목록을 쌍마다 한 번 만든다.
    open_pages = None
    open_path = engine_dir / f"{doc_id}.open.json"
    if not pdf_reason and engine_status.get("open", {}).get("error") == "" and open_path.exists():
        open_pages = [engine_lines(page) for page in json.loads(open_path.read_text(encoding="utf-8"))["layout"]]
    empty_engine = {"pages": 0, "layout": [], "size": [], "baselines": [], "lines": [], "rects": [], "images": []}
    for mode in modes:
        row = base | {"mode": mode, "m5_pages": engine_status.get(mode, {}).get("overflow_pages", "")}
        status = engine_status.get(mode)
        path = engine_dir / f"{doc_id}.{mode}.json"
        engine_err = ("engine_error" if status is not None and status["error"]
                      else "engine_missing" if status is None or not path.exists()
                      else "engine_edit_error" if mode.startswith("edit") and int(status.get("edit_fail", 0)) > 0
                      else "")
        if engine_err:
            # 엔진이 죽은 문서를 분모에서 빼면 나쁜 문서가 죽어 점수가 오른다. PDF가 정상이면 빈 엔진 출력으로 분모를 채운다.
            values = compare(pdf, empty_engine)[0] if not pdf_reason else {}
            results.append((row | values | {"error": engine_err}, Counter()))
        elif pdf_reason:
            results.append((row | {"error": pdf_reason}, Counter()))
        else:
            engine = json.loads(path.read_text(encoding="utf-8"))
            if page_size_differs(pdf, engine):
                results.append((row | {"error": "pdf_page_size"}, Counter()))
            else:
                values, fonts = compare(pdf, engine)
                if (mode.startswith("edit") and open_pages is not None
                        and int(status.get("edits", 0)) > 0):
                    values |= stability(open_pages, [engine_lines(page) for page in engine["layout"]])
                results.append((row | values | {"error": ""}, fonts))
    font_ok = int(font_clean(results[0][0]))
    for row, _ in results:
        row["font_ok"] = font_ok
    return results


def select(root, level):
    """manifest.tsv에서 등급이 맞는 (doc id, pdf id) 쌍을 정렬해 중복 없이 고른다."""
    rows = read_tsv(root / "manifest.tsv")
    return sorted({(row["doc_sha256"][:16], row["pdf_sha256"][:16]) for row in rows
                   if row["grade"] == level and row["doc_sha256"] and row["pdf_sha256"]})


def ratio(num, den):
    return f"{num / den:.4f}" if den else ""


def summarize(rows, engine_rows, doc_ids, modes):
    """경로 × 지표의 분자·분모·비율."""
    metrics = [("M1_pages", "m1_num", "m1_den"), ("M2_first_line", "m2_num", "m2_den"),
               ("M2_first_line_from_p2", "m2_from2_num", "m2_from2_den"),
               ("M3_pdf_lines", "m3_num", "m3_den"), ("M3_engine_body_lines", "m3_body_num", "m3_body_den"),
               ("M3_engine_cell_lines", "m3_cell_num", "m3_cell_den"),
               ("M4_0.02em", "m4_002_num", "m4_den"), ("M4_0.05em", "m4_005_num", "m4_den"),
               ("M4_0.1em", "m4_01_num", "m4_den"), ("M6_font", "m6_num", "m6_den")]
    labels = [f"{limit:g}pt" for limit in POSITION_LIMITS]
    position_metrics = (
        [(f"M7_{label}", f"m7_{key}_num", "m7_den") for label, key in zip(labels, LIMIT_KEYS)]
        + [(f"M7_matched_{labels[0]}", "m7_05_num", "m7_matched")]
        + [(f"M7g_{label}", f"m7g_{key}_num", "m7_den") for label, key in zip(labels, LIMIT_KEYS)]
        + [(f"M8_{label}", f"m8_{key}_num", "m8_den") for label, key in zip(labels, LIMIT_KEYS)]
        + [(f"M8_engine_only_{labels[0]}", "m8_engine_only", "m8_engine_den")]
        + [(f"M9_{label}", f"m9_{key}_num", "m9_den") for label, key in zip(labels, LIMIT_KEYS)]
        + [("M9_engine_only", "m9_engine_only", "m9_engine_den")])
    out = []
    for mode in modes:
        ok = [row for row in rows if row["mode"] == mode
              and (not row["error"] or (row["error"].startswith("engine_") and row.get("m1_den", "") != ""))]
        for name, num_key, den_key in metrics:
            num, den = sum(row[num_key] for row in ok), sum(row[den_key] for row in ok)
            out.append({"mode": mode, "metric": name, "num": num, "den": den, "ratio": ratio(num, den)})
        type3 = sum(row["m6_type3"] for row in ok)
        den = type3 + sum(row["m6_den"] for row in ok)
        out.append({"mode": mode, "metric": "M6_type3_chars", "num": type3, "den": den, "ratio": ratio(type3, den)})
        # M5는 문서 단위: 같은 문서가 여러 PDF와 짝지어져도 한 번만 센다.
        docs = [row for row in engine_rows if row["mode"] == mode and row["id"] in doc_ids and not row["error"]
                and not (mode.startswith("edit") and int(row.get("edit_fail", 0)) > 0)]
        pages = sum(int(row["overflow_pages"]) for row in docs)
        out.append({"mode": mode, "metric": "M5_overflow_pages", "num": pages,
                    "den": sum(int(row["pages"]) for row in docs), "ratio": ratio(pages, sum(int(row["pages"]) for row in docs))})
        hit = sum(int(row["overflow_pages"]) > 0 for row in docs)
        out.append({"mode": mode, "metric": "M5_overflow_docs", "num": hit, "den": len(docs), "ratio": ratio(hit, len(docs))})
        # 위치 지표는 값이 있는(새 출력) 행만 더한다.
        for name, num_key, den_key in position_metrics:
            have = [row for row in ok if row.get(den_key, "") != ""]
            num, den = sum(row[num_key] for row in have), sum(row[den_key] for row in have)
            if isinstance(num, float) or isinstance(den, float):
                num, den = round(num, 3), round(den, 3)
            out.append({"mode": mode, "metric": name, "num": num, "den": den, "ratio": ratio(num, den)})
            if name.startswith("M7_matched"):
                type3 = sum(row["m7_type3"] for row in have)
                den = type3 + sum(row["m7_den"] for row in have)
                out.append({"mode": mode, "metric": "M7_type3_chars", "num": type3, "den": den, "ratio": ratio(type3, den)})
        # 면 채움으로 뺀 것(num 수, den 면적 pt²), 합친 그림띠(num 없어진 수, den 그림 수), 미측정(num 쌍, den 쪽).
        for name, num_key, den_key in (("M8_fill_removed_pdf", "m8_fill_count", "m8_fill_area"),
                                       ("M8_fill_removed_engine", "m8_engine_fill_count", "m8_engine_fill_area")):
            have = [row for row in ok if row.get(den_key, "") != ""]
            out.append({"mode": mode, "metric": name, "num": sum(row[num_key] for row in have),
                        "den": round(sum(row[den_key] for row in have), 3), "ratio": ""})
        for name, num_key, den_key in (("M9_tiles_merged_pdf", "m9_merged", "m9_den"),
                                       ("M9_tiles_merged_engine", "m9_engine_merged", "m9_engine_den")):
            have = [row for row in ok if row.get(den_key, "") != ""]
            num, den = sum(row[num_key] for row in have), sum(row[num_key] + row[den_key] for row in have)
            out.append({"mode": mode, "metric": name, "num": num, "den": den, "ratio": ratio(num, den)})
        for metric in ("m7", "m8", "m9"):
            skipped = [row for row in ok if row.get(f"{metric}_skip_pages", "") not in ("", 0)]
            out.append({"mode": mode, "metric": f"{metric.upper()}_unmeasured", "num": len(skipped),
                        "den": sum(row[f"{metric}_skip_pages"] for row in skipped), "ratio": ""})
        if mode.startswith("edit"):
            # PDF 참조가 여러 개여도 같은 엔진 편집 결과는 한 문서로 센다.
            stable = list({row["doc"]: row for row in ok if "s1_den" in row}.values())
            for name, key in (("S1_pages_same_as_open", "s1"), ("S2_first_line_same_as_open", "s2"),
                              ("S3_lines_same_as_open", "s3")):
                num, den = sum(row[key + "_num"] for row in stable), sum(row[key + "_den"] for row in stable)
                out.append({"mode": mode, "metric": name, "num": num, "den": den, "ratio": ratio(num, den)})
    return out


def worst(rows, modes):
    """유형·경로마다 가장 나쁜 쌍. 동점은 분모가 큰 쪽, 그다음 id 순."""
    kinds = [("page", "m2_num", "m2_den", lambda r: -int(r["m1_num"] == 0)),
             ("line", "m3_body_num", "m3_body_den", lambda r: 0),
             ("table", "m3_cell_num", "m3_cell_den", lambda r: -int(r["m5_pages"] or 0)),
             ("width", "m4_002_num", "m4_den", lambda r: 0),
             ("font", "m6_num", "m6_den", lambda r: 0)]
    out = []
    for kind, num_key, den_key, first in kinds:
        for mode in modes:
            ok = [row for row in rows if row["mode"] == mode and not row["error"] and row[den_key]]
            ok.sort(key=lambda r: (first(r), r[num_key] / r[den_key], -r[den_key], r["doc"], r["pdf"]))
            for rank, row in enumerate(ok[:TOP_WORST], 1):
                out.append({"kind": kind, "mode": mode, "rank": rank, "doc": row["doc"], "pdf": row["pdf"],
                            "num": row[num_key], "den": row[den_key], "ratio": ratio(row[num_key], row[den_key]),
                            "engine_pages": row["engine_pages"], "pdf_pages": row["pdf_pages"],
                            "m5_pages": row["m5_pages"]})
    return out


def write_tsv(path, fields, rows):
    with open(path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fields, delimiter="\t", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("root", type=Path)
    parser.add_argument("--engine", type=Path, default=P1 / "engine")
    parser.add_argument("--pdf", type=Path, default=P1 / "pdf")
    parser.add_argument("--out", type=Path, default=P1 / "compare")
    parser.add_argument("--grade", default="A")
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1)
    # 측정기를 바꾸면 font_ok(M6·Type3) 판정도 움직이므로, 측정기끼리 비교할 때는 고정 문서 목록을 쓴다.
    parser.add_argument("--docs", type=Path, help="문서 ID 목록 파일(한 줄 하나). 주면 그 문서만으로 summary-docs.tsv를 더 낸다.")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    engine_rows = read_tsv(args.engine / "summary.tsv")
    engine_status = {}
    for row in engine_rows:
        engine_status.setdefault(row["id"], {})[row["mode"]] = row
    # Pool 일꾼은 모듈을 다시 읽으므로 경로 목록은 전역을 바꾸지 않고 인자로 넘긴다.
    modes = tuple(mode for mode in MODES if any(row["mode"] == mode for row in engine_rows))
    pdf_errors = {row["id"]: row["error"] for row in read_tsv(args.pdf / "summary.tsv")}
    pairs = select(args.root, args.grade)
    work = [(doc_id, pdf_id, args.engine, args.pdf, engine_status.get(doc_id, {}), pdf_errors.get(pdf_id), modes)
            for doc_id, pdf_id in pairs]
    if args.jobs > 1:
        with Pool(args.jobs) as pool:
            parts = pool.map(process, work, chunksize=1)
    else:
        parts = list(map(process, work))
    rows = [row for part in parts for row, _ in part]
    write_tsv(args.out / "pairs.tsv", FIELDS, rows)

    summary = summarize(rows, engine_rows, {doc_id for doc_id, _ in pairs}, modes)
    write_tsv(args.out / "summary.tsv", ["mode", "metric", "num", "den", "ratio"], summary)
    for item in summary:
        print(item["mode"], item["metric"], item["num"], item["den"], item["ratio"], sep="\t")
    for reason, count in sorted(Counter((row["mode"], row["error"]) for row in rows if row["error"]).items()):
        print("error", *reason, count, sep="\t")
    clean = [row for row in rows if row["font_ok"]]
    clean_summary = summarize(clean, engine_rows, {row["doc"] for row in clean}, modes)
    write_tsv(args.out / "summary-fontok.tsv", ["mode", "metric", "num", "den", "ratio"], clean_summary)
    for item in clean_summary:
        print("fontok", item["mode"], item["metric"], item["num"], item["den"], item["ratio"], sep="\t")
    if args.docs:
        fixed = set(args.docs.read_text().split())
        chosen = [row for row in rows if row["doc"] in fixed]
        docs_summary = summarize(chosen, engine_rows, {row["doc"] for row in chosen}, modes)
        write_tsv(args.out / "summary-docs.tsv", ["mode", "metric", "num", "den", "ratio"], docs_summary)

    fonts = []
    for mode in modes:
        total = Counter()
        for part in parts:
            for row, counter in part:
                if row["mode"] == mode:
                    total.update(counter)
        top = sorted(total.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_FONTS]
        fonts += [{"mode": mode, "pdf_font": pdf_font, "engine_font": engine_font, "chars": count}
                  for (pdf_font, engine_font), count in top]
    write_tsv(args.out / "fonts.tsv", ["mode", "pdf_font", "engine_font", "chars"], fonts)
    write_tsv(args.out / "worst.tsv", ["kind", "mode", "rank", "doc", "pdf", "num", "den", "ratio",
                                       "engine_pages", "pdf_pages", "m5_pages"], worst(rows, modes))


if __name__ == "__main__":
    main()
