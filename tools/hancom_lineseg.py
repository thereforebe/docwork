#!/usr/bin/env python3
"""M10(D1, 기준 K3): 한/글이 저장한 줄 정보(lineseg)를 엔진이 재현하는지 잰다. 진단 지표이며 0.99 판정용이 아니다.

입력
- 엔진: tools/hancom_layout_probe.rs 출력 `<id>.<open|reflow>.json`(layout runs, run별 기준선 baselines)과
  `<id>.segs.json`(문단 경로·글자 수·UTF-16 대응 offsets·인라인 컨트롤 위치·모델 줄). 형식은 그 파일 머리 주석이 정본이다.
- 정답(저장 줄): HWPX는 원본 파일 Contents/section*.xml의 hp:lineseg를 직접 읽는다. segs.json open은 로드 보정 뒤
  모델이라 파일과 다를 수 있으므로 정답으로 쓰지 않고, 파일 대 모델 차이는 '로드 보정' 진단으로 따로 센다.
  XML 문단은 경로 정보가 없어 같은 구역의 segs 문단(바탕쪽 제외, 전위 순서)과 순서로 짝짓는다. 구역의 문단 수가
  다르면 그 구역 전체를 측정 못 함(xml-para-count)으로 둔다. HWP5는 독립 파서가 없어 segs open 모델 값을 쓰는
  별도 층(hwp5-model)이다. 합성 줄(tag bit31)은 정답에서 뺀다.
- 층: 저장 판 = HWPX version.xml의 appVersion 첫 숫자(v12 등, 없으면 unknown), HWP5는 hwp5-model.
  줄의 부류: body(본문), cell(표 칸), textbox(글상자), body-multicol(다단 구역 본문, 아래 참조).

단위와 변환
- 길이는 정수 HU. 엔진 px은 1px = 75HU(96dpi), PDF pt는 1pt = 100HU. 엔진 기준선 차는 px로 뺀 뒤 HU로 바꿔
  한 번만 반올림한다.
- 저장 줄 시작: lineseg text_start(UTF-16)를 글자 번호로 바꾼다. 글자 i의 UTF-16 위치는 i 이하 마지막 offsets 항목
  [j, u]로 u + (i − j)이고, text_start t의 글자 번호는 위치가 t 이상인 첫 글자(없으면 글자 수)다. 확장 컨트롤
  (8칸, 글자 없음)에 걸린 t는 그 뒤 첫 글자가 된다.
- 엔진 run 글자 번호: charStart c에서 인라인 컨트롤 칸 수를 뺀다. 인라인 위치를 정렬한 p_k의 칸 자리
  S_k = p_k + k, i = c − #{S_k < c}. 인라인 위치는 열기 경로는 segs open, 재조판 경로는 segs reflow 기록의 같은
  문단 경로에서 읽는다(없으면 open).
  - 인라인 위치는 글자 수 이하로 자른다(logical_inline). 모델 control_text_positions는 char_offsets가 빈 문단(글자 0개)에서
    인라인 컨트롤에 0, 1, 2…를 차례로 주지만 엔진은 그 칸을 모두 글자 0 앞에서 센다(실측: kr discovery 189·eng 101
    문단 기록이 글자 수를 넘는 위치를 가졌고 모두 글자 0개·offsets 없음, 그 문단의 문단 끝 빈 run charStart = 칸 수).
    자르는 것은 목록뿐이고 run 변환 값은 고정하지 않는다.
  - 첫 줄 규칙(열기 경로만): 모델 첫 줄(segs open 줄, 없으면 정답 줄)에 인라인 개체가 있고 엔진이 그 줄에 run을
    하나도 그리지 않았으면(문단 run의 최소 charStart ≥ 모델 둘째 줄 시작 글자) 첫 줄의 칸은 charStart에 들어가지
    않으므로 빼고 변환한다(실측: kr discovery·eng 열기 경로에서 이 조건에 든 문단 3개 모두 이 변환만 저장 줄 시작과
    맞고, 조건 밖에서 첫 줄에 칸이 있는 문단 354개는 기존 변환이 346개에서 낫고 6개에서 같고 2개에서 못하다). 재조판 경로는 모델 줄이 엔진 줄이 아니라
    적용하지 않는다. 적용 문단 수는 unmeasured.tsv의 diag/first-line-slot.
  - 변환 값은 고정하지 않는다(빈 run이 글자 수를 넘어도 그대로). 글자 run이 문단 끝을 넘는 것은 diag/run-beyond-chars로
    센다(모든 문단의 run 수). 측정할 문단에서 그런 run이 있으면 변환이 틀린 증거이므로 그 문단을 기전별 사유로 측정
    못 함에 둔다(overflow_kind 독스트링이 판정 정본): per-line-slot(재조판에서 엔진이 줄 정보 없는 문단을 45글자 자리표시
    줄로 나누고 마지막이 아닌 줄마다 has_line_break를 켜 다음 줄 charStart에 1칸을 더함 — composer stored_lines_runs의
    폴백과 paragraph_layout의 강제 줄바꿈 가산, 글자 컨트롤이 아닌 칸), foreign-run(다른 문단 run이 같은 경로로 들어옴,
    각주·꼬리말 등), ctrl-extra-chars(컨트롤이 글자 수 밖의 글자를 그림), slot-before-char(글자 뒤 개체 칸을 글자 앞에서
    셈). 같은 run이 가짜 입력에도 그대로 남으므로 K1에서도 같은 사유로 빠진다. +1 보정 변환은 하지 않는다.
    보고용 M10a_line_start_slotmiss·M10d_page_start_slotmiss는 per-line-slot 문단의 줄을 빼지 않고 대응 없음으로 센
    값이다(M10a 분모에 그 문단의 첫 줄 아닌 글자 있음 줄을 더함, M10d는 그 줄도 쪽 대표 후보로 넣음, 엔진 흐름은 그대로).
    K1 관문에서는 뺀다.
  - 남은 한계(실측, 열기 경로): 인라인 개체와 그리지 않는 글자(공백 등)만 든 저장 줄은 엔진 run이 없어 M10a에서
    대응 없음으로 남는다(M10a_engine_no_draw로 따로 센다). 첫 줄에 run이 있는데 칸이 빠지는 문단(eng 칸 2개)은 판별할 관측값이 없어 고치지 않았다.
- 같은 vertical_pos의 연이은 lineseg(개체 둘레 배치로 한 줄이 여러 조각)는 한 줄로 합친다(시작은 첫 조각).
- 글자가 없는 저장 줄(다음 줄과 시작 글자 번호가 같거나, 글자가 있는 문단에서 시작이 글자 수 이상인 줄 —
  표만 든 줄 등)은 엔진 run이 없으므로 측정 못 함(no-chars)이다. 그 시작은 엔진만의 줄 시작 판정에는 쓴다.

엔진 줄 묶기
- 문단 경로(본문 (구역, 문단), 칸·글상자는 (구역, 바깥 문단, cellPath 단계))가 같은 run을 (쪽, 글자 번호, run 순서)
  순으로 걸으며, 쪽이 바뀌거나 기준선이 바로 앞 run과 LINE_EM × 두 run 중 큰 글자 크기보다 더 다르면 새 줄이다.
  읽는 순서로 걸으므로 위·아래 첨자 run(기준선이 첨자 보정만큼 옮겨짐)이 줄을 쪼개지 않는다. 상수 근거는
  file=model HWPX 문서 열기 경로 실측(줄 안 run 기준선 차 최대와 연이은 저장 줄의 기준선 차 최소, 시험에 고정).
- 엔진 줄 시작 = 그 줄 run들의 최소 글자 번호. 엔진 줄 기준선 = 글자 수로 가중한 최빈 기준선(첨자 run 배제).
- 한 문단에서 같은 시작 글자의 엔진 줄이 둘 이상이면(반복 표 제목 줄, 머리말 안 표 run 경로 겹침) 그 문단 전체를
  측정 못 함(dup-runs)으로 둔다.

지표(경로 open, reflow 각각; 한도 0·±1·50HU를 포개서 셈, 차이 = 엔진 − 저장)
- M10a 줄 시작: 분모는 측정 가능한 문단(엔진 run이 있는 문단)의 측정 가능한 저장 줄 가운데 문단 첫 줄이 아닌 것,
  분자는 같은 문단에 시작 글자가 같은 엔진 줄이 있는 것. M10a_engine_no_draw(a_nodraw, 분모 a_den) = 분모의 줄 중
  글자가 하나 이상 있고(시작 < 글자 수) 대응이 없고 그 줄 글자 범위(시작부터 다음 저장 줄 시작, 마지막 줄은 글자 수 전까지)에 엔진 글자 run이 하나도 없는
  것(엔진이 그 줄 자리에 아무것도 그리지 않음). 측정 못 함으로 옮기지 않고 M10a의 대응 없음으로 남긴 채 따로 센다.
  M10a_start_engine_no_draw(a_startnodraw, 분모 a_den) = 같은 조건에서 그 줄 범위에 엔진 글자 run은 있으나 시작 글자를
  덮는 글자 run이 없는 것(엔진이 줄 앞부분을 그리지 않음). 이것도 대응 없음으로 남긴 채 따로 센다.
  엔진만의 줄 시작 a_extra = 측정 가능한 문단의 엔진 줄 중
  문단 첫 줄이 아니고 시작이 어느 저장 줄 시작과도 다른 것(분모 a_eng = 문단 첫 줄 아닌 엔진 줄).
- M10b 문단 안 줄 전진: 같은 문단의 연이은 저장 줄 둘이 모두 대응되고, 저장 쪽에서 같은 쪽(vertical_pos가 줄지
  않음)이며 엔진에서 같은 쪽일 때, 저장 (vertical_pos + baseline_distance) 차와 엔진 기준선 차(HU)의 차이.
- M10c 문단 경계 전진: 같은 묶음(본문은 같은 구역, 칸은 같은 칸·글상자는 같은 글상자)의 연이은 문단에서 앞 문단
  마지막 저장 줄과 뒤 문단 첫 저장 줄(둘 다 측정 가능·대응)로 M10b와 같은 비교. M10c_nonempty는 두 문단 모두 글자가
  있는 쌍만 센 분해 값이다(빈 문단이 낀 쌍이 본문 쌍의 대부분이라 판정 값으로 쓰지 않는다).
- M10d 쪽 나눔: 저장 정답의 쪽 시작 = 구역 본문 흐름(본문 문단 저장 줄을 문서 순서로)에서 구역 첫 줄이거나
  vertical_pos가 바로 앞 줄보다 작아지는 줄. 그 자리부터 다음 쪽 시작 전까지의 첫 측정 가능 줄을 대표로 삼는다.
  엔진 쪽 시작 = 측정 가능한 본문 문단의 엔진 줄을 문서 순서(문단, 시작 글자)로 걸어 구역 첫 줄이거나 쪽 번호가
  앞 줄보다 커지는 줄. 구역 첫 줄은 양쪽 모두 측정 가능한 줄 목록의 첫 줄이다: 저장은 대표가 있는 첫 저장 쪽 시작
  (대표 = 구역의 첫 측정 가능 줄), 엔진은 엔진 흐름의 첫 줄. 그래서 측정 못 하는 문단(빈 문단 등) 뒤에서 구역이
  시작해도 양쪽이 같은 줄을 첫 줄로 보고 뺀다. 분모는 대표가 있는 저장 쪽 시작(구역 첫 줄 제외), 분자는 대표에
  대응된 엔진 줄이 엔진 쪽 시작인 것. d_extra = 대표가 아닌 엔진 쪽 시작(구역 첫 줄 제외, 분모 d_eng = 엔진 쪽 시작).
- 다단: vertical_pos는 단이 바뀔 때도 작아진다. HWPX 구역 XML에 colCount > 1인 hp:colPr가 있으면 그 구역 본문은
  body-multicol로 따로 내고 M10d에서 뺀다. HWP5는 단 수를 읽지 않으므로 다단 구역도 body에 섞인다(한계).
- 문서별 첫 차이: 문서 순서(segs 문단 순서, 줄 번호)로 처음 어긋나는 자리. a = 대응 없는 저장 줄 시작 또는 엔진만의
  줄 시작, b·c = |차이| > EVENT_HU(빈 문단이 낀 c는 c-empty), d = 대표가 엔진 쪽 시작이 아니거나 대응 없음, 또는 엔진만의 쪽 시작. 첫 차이 뒤는
  연쇄로 보고 종류별 개수만 더한다.
- M10k 연쇄 전진(주 지표, chain 함수 독스트링이 정본): 같은 묶음에서 그려진 줄(글자가 있는 측정 가능 문단의 대응된
  줄)에서 다음 그려진 줄까지의 전진을, 저장은 두 줄의 (vertical_pos + baseline_distance) 차로, 엔진은 기준선 차로
  견준다. 사이 부류: in(같은 문단, 사이 없음 = M10b와 같은 쌍), none(다른 문단, 사이 없음), empty(빈 문단만 낌),
  host(표·개체 호스트 문단이나 표만 든 줄이 낌 = 표 들어감·나옴), other(글자가 있는데 측정 못 한 문단 등이 낌).
  M10k_cross = in을 뺀 합. M10c는 진단으로 남긴다.
- c-empty 상쇄: 빈 문단이 낀 M10c 쌍의 |차이| > EVENT_HU 사건마다 그 경계를 감싸는 연쇄 쌍의 |차이| ≤ EVENT_HU이면
  상쇄(M10c_empty_cancel), 감싸는 연쇄 쌍이 없으면(뒤 그려진 줄이 같은 저장 쪽에 없거나 엔진 쪽이 다름)
  M10c_empty_open. 둘 다 아니면 상쇄되지 않은 것이다.
- CENTER 층(R1): 두 줄 중 하나라도 저장 baseline = line_height/2(±2HU)인 쌍(b·c·k)은 흐름 부류에서 빼서 center
  부류로 낸다. a·d는 흐름 부류 그대로다.
- 측정 비율(summary.tsv measured): 부류마다 대응된 저장 줄 / 저장 줄(머리말류·캡션 등 부류에서 빼는 사유가 없는
  문단의 줄). center 행은 CENTER 줄만, all 행은 center를 뺀 합이다.
- D_vpos_only_5HU·D_vpos_base_5HU(계획 D '열기 경로 문단 경계에서 저장 vpos와 다른 쌍 23~35%' 정의 맞추기용):
  본문 연쇄 쌍(in 제외, CENTER 포함)에서 엔진 전진이 저장 vertical_pos만의 차, 또는 vertical_pos + baseline_distance
  차와 5HU(0.05pt) 안인 비율.
- 측정 못 함(사유별 줄 수): 머리말·꼬리말·각주·미주·바탕쪽(header 등), 캡션(caption), 캡션 run과 경로가 겹치는
  칸·글상자 0번 문단(caption-overlap), 머리말류 안 표 run과 경로가 겹치는 문단(note-overlap), 엔진 run 없음
  (no-runs, 글자 없이 확장 컨트롤만 든 문단은 no-runs-host), dup-runs, 변환 넘침 네 사유(위), no-chars, offsets 없음(no-offsets), xml-para-count. run 단위 사유(좌표 없음, 칸 번호 65534 이상,
  머리말·꼬리말 본문 run, 본문 문단 수 밖, 모르는 경로)는 runs 단위로 센다.

정답 타당성(관문 c, --pdf): open 경로에서 tools/hancom_compare.glyph_matches(M7g)로 짝지은 글자를 엔진 줄로 모아,
M10b·c와 같은 줄 쌍에서 PDF 기준선 차(pt × 100, glyph_scale로 엔진 쪽 크기에 맞춤)와 저장 줄 전진을 견준다.
첨자 run·화면 글자(displayText) run 글자는 빼고, 두 줄의 글자 배율 부류가 같을 때만 쓴다(unscaled = (1, 1)).
줄의 PDF 기준선은 그 줄 짝 글자들의 최빈값이다. 표본은 M7g 짝(엔진과 2pt 안)이 있는 줄로 한정되므로 엔진에서
2pt 넘게 벗어난 줄은 빠진다(엔진과 맞는 쪽으로 치우친 표본).
연쇄 쌍 삼자 대조(--pdf, pdfchain.tsv): 줄 열쇠 짝(M3)으로 PDF 줄을 엔진 줄에 잇고 엔진 줄을 M10 줄에 이어, 연쇄
쌍마다 PDF 기준선 전진이 저장·엔진 전진과 50HU 안인지(저장만·엔진만·둘 다·둘 다 아님)를 판·층·사이 부류별로 낸다.
엔진과의 거리로 거르지 않는다. 정의와 버림 사유는 pdf_chain 독스트링이 정본이다.

계기 관문(K1, --k1): 실제 엔진 출력의 run 구조를 두고 run을 저장 줄 위치에 옮긴 가짜 엔진 출력(fake_engine 독스트링이
생성 계약)으로 같은 측정을 돌린다. M10a~d·M10b/c/k 0HU는 분자 = 분모, 엔진만의 줄·쪽 시작은 0, 측정 못 함은
사유별로 실제 입력과 같아야 한다(지표는 k1_failures, 사유 비교는 main). M10a_engine_no_draw·M10a_start_engine_no_draw는 생성기가 그런 줄의
시작 글자에 run을 합성하므로 0이어야 한다. 생성기는 측정기의 run 변환을 그대로 쓰므로 변환 자체는 검사하지 않는다.

출력(--out): docs.tsv(문서별), summary.tsv(경로 × 층 × 부류 × 지표), first.tsv(첫 차이), unmeasured.tsv(사유별),
loadfix.tsv(파일 대 모델 차이 종류), pdfcheck.tsv(관문 c, --pdf), pdfchain.tsv·pdfchain_drop.tsv(연쇄 쌍 삼자 대조,
--pdf), k1.tsv·k1_unmeasured.tsv(사유별 실제·가짜, unit=gen은 생성기 진단 readback·synth)·k1_fail.tsv(계기 관문, --k1).
"""
import argparse
import json
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from bisect import bisect_left
from difflib import SequenceMatcher
from collections import Counter, defaultdict
from multiprocessing import Pool
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.hancom_compare import (engine_baselines, engine_lines, glyph_matches, glyph_scale, page_size_differs,  # noqa: E402
                                  pdf_lines, ratio, read_tsv, select)

MODES = ("open", "reflow")
HU_PER_PX = 75
HU_PER_PT = 100
LIMITS = (0, 1, 50)
EVENT_HU = 1  # 첫 차이에서 b·c를 차이로 보는 문턱(반올림 한 번의 ±1HU는 차이로 보지 않는다).
# 줄 묶기 문턱(글자 크기 배수). kr discovery file=model HWPX 200문서 열기 경로 실측: 같은 저장 줄 안 이웃 run의
# 기준선 차 최대 0.30(첨자 보정), 연이은 저장 줄 사이 최소 0.70. 그 사이 가운데 값이다.
LINE_EM = 0.5
TAG_SYNTHETIC = 1 << 31
HEADER_LIKE = ("header", "footer", "footnote", "endnote", "master")
USIZE_MAX = 2 ** 64 - 1
CELL_LIMIT = 65534
HP = "{http://www.hancom.co.kr/hwpml/2011/paragraph}"
XML_ATTRS = ("textpos", "vertpos", "vertsize", "textheight", "baseline", "spacing", "horzpos", "horzsize", "flags")
FIELDS = ("text_start", "vertical_pos", "line_height", "text_height", "baseline_distance", "line_spacing",
          "column_start", "segment_width", "tag")
CLASSES = ("body", "cell", "textbox", "body-multicol", "center")


# ---------- 글자 번호 변환 ----------

def utf16_pos(offsets, i):
    """글자 번호 i의 UTF-16 위치. offsets = [[글자 번호, UTF-16 위치]...](차이가 바뀌는 자리만)."""
    k = bisect_left([j for j, _ in offsets], i + 1) - 1
    if k < 0:
        return i
    j, u = offsets[k]
    return u + (i - j)


def start_char(offsets, chars, t):
    """UTF-16 위치 t에서 시작하는 줄의 글자 번호: 위치가 t 이상인 첫 글자(없으면 chars)."""
    lo, hi = 0, chars
    while lo < hi:
        mid = (lo + hi) // 2
        if utf16_pos(offsets, mid) >= t:
            hi = mid
        else:
            lo = mid + 1
    return lo


def logical_inline(para):
    """segs 기록의 inline을 글자 수 이하로 자른 목록. 모델 `control_text_positions`는 char_offsets가 빈 문단(글자 0개)에서
    인라인 컨트롤에 0, 1, 2…를 차례로 주지만(model/paragraph.rs 폴백 분기) 글자 위치는 글자 수를 넘을 수 없고, 엔진은
    그 칸을 모두 문단 끝(글자 0 앞)에서 센다(실측: 그런 문단의 문단 끝 빈 run charStart = 칸 수). 근거가 있는 이 조건
    (글자 0개, offsets 없음)에서만 0으로 두고 그 밖은 그대로 둔다(kr discovery·eng에서 조건 밖에 글자 수를 넘는 위치는 0개)."""
    if para["chars"] == 0 and not para["offsets_len"]:
        return [0] * len(para["inline"])
    return list(para["inline"])


def run_char(inline, c):
    """run charStart c(글자 번호 + 앞선 인라인 칸 수)의 글자 번호."""
    slots = [p + k for k, p in enumerate(sorted(inline))]
    return c - sum(s < c for s in slots)


def run_start(inline, i):
    """run_char의 역: 글자 번호 i로 되읽히는 가장 작은 charStart."""
    c = i
    while run_char(inline, c) < i:
        c += 1
    return c


def run_index(para, inline, c, n):
    """run(charStart c, 글자 n개)의 글자 번호. 고정하지 않는다(빈 run도 변환 값 그대로).
    반환 (글자 번호, 진단: None·"run-beyond-chars"(글자가 문단 끝을 넘는 글자 run))."""
    i = run_char(inline, c)
    return i, ("run-beyond-chars" if n and i + n > para["chars"] else None)


def counted_inline(para, cmin):
    """열기 경로에서 엔진 charStart에 칸이 들어간 인라인 위치. 모델 첫 줄(segs open, 없으면 정답 줄)에 인라인
    개체가 있고 엔진이 그 줄에 run을 하나도 그리지 않았으면(가장 작은 charStart cmin이 모델 둘째 줄 시작 글자
    이상) 첫 줄의 인라인 칸은 charStart에 들어가지 않는다. 그 밖에는 inline 전부."""
    inline = para["inline"]
    segs = para.get("segs") or para.get("truth") or []
    if not inline or not segs:
        return inline
    lines = saved_lines(segs, para["offsets"], para["chars"])
    if len(lines) < 2 or cmin < lines[1]["start"] or all(q >= lines[1]["start"] for q in inline):
        return inline
    return [q for q in inline if q >= lines[1]["start"]]


def overflow_kind(para, elines, engine):
    """변환 넘침 문단(글자 run 변환 끝 > 글자 수)의 기전 이름.
    foreign-run: 글자 0개 문단에 글자 run이 있거나 charStart가 같은 글자 run이 둘 이상(다른 문단 run이 같은 경로로 들어옴).
    ctrl-extra-chars: 글자 run 글자 합이 글자 수보다 많음(컨트롤이 문단 글자 밖의 글자를 그림).
    per-line-slot: 그 밖에서 엔진 줄이 둘 이상(자리표시 줄마다 한 칸이 쌓임; 실측은 재조판만이고, 넘친 칸 수가
    엔진 줄 수 − 1과 다른 문단은 기준선이 다른 run이 줄을 더 나누거나 자리표시 첫 줄이 그려지지 않은 경우였다).
    slot-before-char: 그 밖에서 엔진 줄이 하나(개체 칸을 글자 앞에서 셈 등)."""
    spans = [sp for e in elines for sp in e["spans"]]
    starts = [engine["layout"][p]["runs"][r]["charStart"] for e in elines for p, r in e["runs"]
              if engine["layout"][p]["runs"][r]["text"]]
    if para["chars"] == 0 or len(set(starts)) != len(starts):
        return "foreign-run"
    if sum(b - a for a, b in spans) > para["chars"]:
        return "ctrl-extra-chars"
    if len(elines) > 1:
        return "per-line-slot"
    return "slot-before-char"


# ---------- 저장 줄 ----------

def saved_lines(segs, offsets, chars):
    """정답 lineseg 목록 → 줄 목록. 합성 줄을 빼고 같은 vertical_pos 조각을 합친다.
    줄 = {"start", "vpos", "base", "ok"(글자 있음), "center"(baseline == line_height/2 근처)}."""
    rows = [s for s in segs if not s[8] & TAG_SYNTHETIC]
    lines = []
    for s in rows:
        if lines and s[1] == lines[-1]["vpos"]:
            continue
        lines.append({"start": start_char(offsets, chars, s[0]), "vpos": s[1], "base": s[1] + s[4],
                      "center": abs(2 * s[4] - s[2]) <= 2})
    for k, line in enumerate(lines):
        nxt = lines[k + 1]["start"] if k + 1 < len(lines) else None
        line["ok"] = not (nxt is not None and nxt <= line["start"]) and not (chars > 0 and line["start"] >= chars)
    return lines


# ---------- 엔진 줄 ----------

def group_runs(items):
    """items: [(쪽, 글자 번호, run 순서, 기준선 px, 글자 수, 글자 크기 px)] 한 문단 경로의 run.
    읽는 순서로 걸어 줄로 묶는다. 줄 = {"page", "start", "base"(px, 글자 수 가중 최빈), "runs"[run 순서],
    "spans"[글자 run의 (첫 글자, 끝 글자 + 1)]}."""
    lines = []
    prev = None
    for item in sorted(items, key=lambda it: (it[0], it[1], it[2])):
        page, i, order, base, n, size = item
        if prev is None or page != prev[0] or abs(base - prev[3]) > LINE_EM * max(size, prev[5]) + 1e-6:
            lines.append({"page": page, "start": i, "votes": Counter(), "base": base, "runs": [], "spans": []})
        line = lines[-1]
        line["start"] = min(line["start"], i)
        if n:
            line["spans"].append((i, i + n))
        line["votes"][base] += n
        line["runs"].append(order)
        prev = item
    for line in lines:
        votes = line.pop("votes")
        if any(votes.values()):  # 빈 run만 있는 줄은 첫 run 기준선을 쓴다.
            line["base"] = max(votes.items(), key=lambda kv: (kv[1], -kv[0]))[0]
    return lines


def run_key(run, body_counts):
    """run의 문단 열쇠 (구역, 문단, 단계 튜플) 또는 측정 못 함 사유 문자열."""
    path = run.get("cellPath")
    if "secIdx" not in run:
        if path and any(step["cellIndex"] >= CELL_LIMIT for step in path):
            return "run-cell-65534"
        return "run-no-coord"
    sec = run["secIdx"]
    if path:
        if any(step["cellIndex"] >= CELL_LIMIT for step in path):
            return "run-cell-65534"
        return sec, run["parentParaIdx"], tuple((s["controlIndex"], s["cellIndex"], s["cellParaIndex"]) for s in path)
    if run["paraIdx"] == USIZE_MAX:
        return "run-header-footer"
    if run["paraIdx"] >= body_counts.get(sec, 0):
        return "run-para-out-of-range"
    return sec, run["paraIdx"], ()


def engine_paragraph_lines(engine, paras, body_counts, run_reasons, first_line_rule=True):
    """엔진 출력 → {열쇠: 줄 목록}. 열쇠 없는 run은 run_reasons에 센다. paras: {열쇠: 문단}(인라인 정보용).
    first_line_rule: 열기 경로의 첫 줄 인라인 칸 규칙(counted_inline)을 쓴다. 적용한 문단 수는 run_reasons의
    diag-first-line-slot에 센다."""
    bases = engine["baselines"]
    raw = defaultdict(list)
    for p, page in enumerate(engine["layout"]):
        for r, run in enumerate(page["runs"]):
            key = run_key(run, body_counts)
            if isinstance(key, str):
                run_reasons[key] += 1
                continue
            if key not in paras:
                run_reasons["run-unknown-path"] += 1
                continue
            raw[key].append((p, run["charStart"], (p, r), float(bases[p][r]), len(run["text"]), run["fontSize"]))
    out = {}
    for key, group in raw.items():
        inline = paras[key]["inline"]
        if first_line_rule:
            counted = counted_inline(paras[key], min(item[1] for item in group))
            run_reasons["diag-first-line-slot"] += counted != inline
            inline = counted
        items = []
        for p, c, ref, base, n, size in group:
            i, note = run_index(paras[key], inline, c, n)
            if note:
                run_reasons[f"diag-{note}"] += 1
            items.append((p, i, ref, base, n, size))
        out[key] = group_runs(items)
    return out


# ---------- 정답 읽기 ----------

def path_key(para):
    return para["sec"], para["para"], tuple((s["controlIndex"], s["cellIndex"], s["cellParaIndex"]) for s in para["path"])


def is_master(para):
    return para["kind"] == "master" or any(s.get("kind") == "master" for s in para["path"])


def xml_sections(path):
    """HWPX 원본 → ({구역: [문단 lineseg 튜플 목록]}, {구역: 다단 여부}, appVersion 첫 숫자)."""
    with zipfile.ZipFile(path) as z:
        names = sorted((n for n in z.namelist() if re.fullmatch(r"Contents/section\d+\.xml", n)),
                       key=lambda n: int(re.search(r"\d+", n).group()))
        sections, multicol = {}, {}
        for s, name in enumerate(names):
            root = ET.fromstring(z.read(name))
            paras = []
            for p in root.iter(HP + "p"):
                segs = [tuple(int(seg.get(a, "0")) for a in XML_ATTRS)
                        for arr in p.findall(HP + "linesegarray") for seg in arr.findall(HP + "lineseg")]
                paras.append(segs)
            sections[s] = paras
            multicol[s] = any(int(c.get("colCount", "1") or 1) > 1 for c in root.iter(HP + "colPr"))
        version = "unknown"
        if "version.xml" in z.namelist():
            m = re.search(rb'appVersion="\s*(\d+)', z.read("version.xml"))
            if m:
                version = "v" + m.group(1).decode()
    return sections, multicol, version


def loadfix_kind(xml, model):
    """파일 대 모델 lineseg 차이 종류(같으면 None)와 다른 줄 수."""
    xml = [s for s in xml if not s[8] & TAG_SYNTHETIC]
    model = [tuple(s) for s in model if not s[8] & TAG_SYNTHETIC]
    if xml == model:
        return None, 0
    if len(xml) != len(model):
        return "line-count", abs(len(xml) - len(model))
    fields = sorted({FIELDS[f] for a, b in zip(xml, model) for f in range(9) if a[f] != b[f]})
    return "+".join(fields), sum(a != b for a, b in zip(xml, model))


def exclusion(para):
    """측정에서 빼는 부류 사유(없으면 None)."""
    kinds = [s.get("kind") for s in para["path"]] + [para["kind"]]
    for kind in kinds:
        if kind in HEADER_LIKE:
            return kind
    if "caption" in kinds:
        return "caption"
    return None


def para_class(para, multicol):
    if para["kind"] == "body":
        return "body-multicol" if multicol.get(para["sec"]) else "body"
    return "textbox" if para["kind"] == "textbox" else "cell"


def truth(segs, doc_path):
    """정답 문단 목록과 문서 정보. 문단 = segs 문단 + "truth"(정답 lineseg), "reason"(측정 못 함 사유)."""
    paras = [p for p in segs["open"] if not is_master(p)]
    info = {"version": "hwp5-model", "loadfix": Counter(), "multicol": {}}
    if doc_path.suffix.lower() == ".hwpx":
        sections, info["multicol"], info["version"] = xml_sections(doc_path)
        by_sec = defaultdict(list)
        for p in paras:
            by_sec[p["sec"]].append(p)
        for sec, group in by_sec.items():
            xml = sections.get(sec, [])
            if len(xml) != len(group):
                for p in group:
                    p["truth"], p["reason"] = [], "xml-para-count"
                info["loadfix"]["section-para-count"] += 1
                continue
            for p, segs_xml in zip(group, xml):
                p["truth"] = segs_xml
                kind, lines = loadfix_kind(segs_xml, p["segs"])
                if kind:
                    info["loadfix"][f"paras:{kind}"] += 1
                    info["loadfix"][f"lines:{kind}"] += lines
    else:
        for p in paras:
            p["truth"] = [tuple(s) for s in p["segs"]]
    # 캡션 run은 (컨트롤, 0, 0)으로 나오고, 머리말류 안 표 run은 머리말류 단계가 빠진 경로로 나온다.
    overlap = {}
    for p in paras:
        steps = path_key(p)[2]
        kinds = [s.get("kind") for s in p["path"]]
        if "caption" in kinds:
            j = kinds.index("caption")
            overlap.setdefault((p["sec"], p["para"], steps[:j] + ((steps[j][0], 0, 0),)), "caption-overlap")
        for j, kind in enumerate(kinds):
            if kind in HEADER_LIKE and j + 1 < len(steps):
                overlap.setdefault((p["sec"], steps[j][2], steps[j + 1:]), "note-overlap")
    for p in paras:
        p["inline"] = logical_inline(p)
        p.setdefault("reason", None)
        if p["reason"]:
            continue
        p["reason"] = exclusion(p) or overlap.get(path_key(p))
        if not p["reason"] and p["chars"] > 0 and not p["offsets_len"]:
            p["reason"] = "no-offsets"
    return paras, info


# ---------- 문서 하나 측정 ----------

def within(diff):
    return [abs(diff) <= limit for limit in LIMITS]


def measure(paras, info, engine, metrics, unmeasured, events, records=None, first_line_rule=True):
    """한 경로의 지표를 metrics[(부류, 이름)]에, 사유별 측정 못 함 줄을 unmeasured에, 차이 사건을 events에 더한다.
    records가 있으면 M10b·c·연쇄 줄 쌍 (부류, 종류, 저장 차, 엔진 차, 엔진 줄1, 엔진 줄2, 앞 줄 center, 뒤 줄 center,
    저장 vertical_pos만의 차)를 모은다. 종류는 b, c, k:<사이 부류>다. 반환 (엔진 줄, 측정한 문단 열쇠 집합)."""
    body_counts = {}
    for p in paras:
        if p["kind"] == "body" and not p["path"]:
            body_counts[p["sec"]] = max(body_counts.get(p["sec"], 0), p["para"] + 1)
    by_key = {}
    for p in paras:
        by_key.setdefault(path_key(p), p)
    run_reasons = Counter()
    eng = engine_paragraph_lines(engine, by_key, body_counts, run_reasons, first_line_rule)
    for name in ("first-line-slot", "run-beyond-chars"):
        unmeasured[("diag", name)] += run_reasons.pop(f"diag-{name}", 0)
    for reason, n in run_reasons.items():
        unmeasured[("runs", reason)] += n
    multicol = info["multicol"]
    slot_miss = set()  # per-line-slot 문단 순서(M10a·d의 _slotmiss 값에서 대응 없음으로 센다)
    state = []  # 문단마다 (순서, 문단, 부류, 저장 줄, 대응 엔진 줄 목록 또는 None)
    for order, p in enumerate(paras):
        lines = saved_lines(p["truth"], p["offsets"], p["chars"]) if p["truth"] else []
        cls = para_class(p, multicol)
        reason = p["reason"]
        elines = eng.get(path_key(p))
        if not reason and lines and not elines:
            # 글자 없이 확장 컨트롤(표·도형 등)만 든 문단은 엔진이 빈 run을 내지 않는 일이 많아 따로 센다.
            reason = "no-runs-host" if p["chars"] == 0 and p["char_count"] > 1 else "no-runs"
        if not reason and elines and len({e["start"] for e in elines}) != len(elines):
            reason = "dup-runs"
        if not reason and lines and elines and any(b > p["chars"] for e in elines for _, b in e["spans"]):
            reason = overflow_kind(p, elines, engine)
        if not lines and not reason:
            reason = "no-saved-line"
            unmeasured[("paras", reason)] += 1
        if p["reason"] is None:  # 측정 비율의 분모: 부류에서 빼는 사유(머리말류·캡션 등)가 없는 문단의 저장 줄
            metrics[(cls, "lines_saved")] += len(lines)
            metrics[("center", "lines_saved")] += sum(s["center"] for s in lines)
        if reason == "per-line-slot":  # (나) 값: 이 문단 줄을 대응 없음으로 센 분모
            metrics[(cls, "a_den_lsm")] += sum(1 for k, s in enumerate(lines) if k and s["ok"])
            slot_miss.add(order)
        if reason:
            unmeasured[("lines", reason)] += len(lines)
            if not lines and reason != "no-saved-line":
                unmeasured[("paras", reason)] += 1
            state.append((order, p, cls, lines, None))
            continue
        unmeasured[("lines", "no-chars")] += sum(not s["ok"] for s in lines)
        by_start = {e["start"]: e for e in elines}
        match = [by_start.get(s["start"]) if s["ok"] else None for s in lines]
        metrics[(cls, "lines_matched")] += sum(m is not None for m in match)
        metrics[("center", "lines_matched")] += sum(m is not None and s["center"] for s, m in zip(lines, match))
        state.append((order, p, cls, lines, match))
        # M10a
        first = min(e["start"] for e in elines)
        starts = {s["start"] for s in lines}
        for k, s in enumerate(lines):
            if k == 0 or not s["ok"] or s["start"] == first:
                continue
            metrics[(cls, "a_den")] += 1
            metrics[(cls, "a_den_lsm")] += 1
            if match[k]:
                metrics[(cls, "a_num")] += 1
            else:
                end = lines[k + 1]["start"] if k + 1 < len(lines) else p["chars"]
                spans = [sp for e in elines for sp in e["spans"]]
                if s["start"] < p["chars"] and not any(a < end and b > s["start"] for a, b in spans):
                    metrics[(cls, "a_nodraw")] += 1
                elif s["start"] < p["chars"] and not any(a <= s["start"] < b for a, b in spans):
                    metrics[(cls, "a_startnodraw")] += 1
                near = min(elines, key=lambda e: abs(e["start"] - s["start"]))
                events.append(((order, k), "a", near["start"] - s["start"]))
        for e in elines:
            if e["start"] == first:
                continue
            metrics[(cls, "a_eng")] += 1
            if e["start"] not in starts:
                metrics[(cls, "a_extra")] += 1
                events.append(((order, sum(s["start"] < e["start"] for s in lines)), "a", "engine-only"))
        # M10b
        for k in range(len(lines) - 1):
            pair(cls, "b", lines[k], lines[k + 1], match[k], match[k + 1], (order, k + 1), metrics, events, records)
    # M10c: 같은 묶음의 연이은 문단
    def group_of(p):
        key = path_key(p)
        return (key[0], key[1], key[2][:-1], key[2][-1][:2]) if key[2] else (key[0], "body")

    def seq_of(p):
        key = path_key(p)
        return key[2][-1][2] if key[2] else key[1]

    last = {}
    empties = []  # c-empty 사건: (묶음, 앞 자리, 뒤 자리, 부류)
    for order, p, cls, lines, match in state:
        g = group_of(p)
        prev = last.get(g)
        last[g] = (seq_of(p), lines, match, p["chars"], order)
        if prev is None or prev[0] + 1 != seq_of(p) or match is None or prev[2] is None:
            continue
        if not lines or not prev[1]:
            continue
        empty = not (prev[3] and p["chars"])
        diff = pair(cls, "c", prev[1][-1], lines[0], prev[2][-1], match[0], (order, 0), metrics, events, records,
                    empty=empty)
        if empty and diff is not None and abs(diff) > EVENT_HU:
            empties.append((g, (prev[4], len(prev[1]) - 1), (order, 0), pair_class(cls, prev[1][-1], lines[0])))
    chains = chain(state, group_of, seq_of, metrics, records)
    # c-empty 상쇄: 그 경계를 감싸는 연쇄 쌍(같은 묶음, 앞 그려진 줄 ≤ 앞 자리, 뒤 그려진 줄 ≥ 뒤 자리)의 차이.
    for g, before, after, cls in empties:
        metrics[(cls, "ce_events")] += 1
        hit = [d for p1, p2, d in chains.get(g, []) if p1 <= before and p2 >= after]
        if not hit:
            metrics[(cls, "ce_open")] += 1
        elif abs(hit[0]) <= EVENT_HU:
            metrics[(cls, "ce_cancel")] += 1
    # M10d: 구역 본문 흐름(다단 구역 제외)
    flow = defaultdict(list)
    for order, p, cls, lines, match in state:
        if cls == "body":
            for k, s in enumerate(lines):
                flow[p["sec"]].append(((order, k), s, None if match is None else match[k], match is not None,
                                       order in slot_miss))
    for sec, items in flow.items():
        reps, prev_vpos, current = [], None, None
        for pos, s, m, measured, miss in items:
            if prev_vpos is None or s["vpos"] < prev_vpos:
                current = {"pos": pos, "rep": None, "rep_lsm": None}
                reps.append(current)
            prev_vpos = s["vpos"]
            if current["rep"] is None and measured and s["ok"]:
                current["rep"] = (pos, m)
            if current["rep_lsm"] is None and (measured or miss) and s["ok"]:
                current["rep_lsm"] = (pos, m)
        # 엔진 흐름에는 대응 안 된 엔진 줄도 들어가야 하므로 측정 가능한 본문 문단의 엔진 줄 전부를 쓴다.
        eng_flow = []
        for order, p, cls, lines, match in state:
            if cls == "body" and p["sec"] == sec and match is not None:
                for e in eng[path_key(p)]:
                    eng_flow.append(((order, sum(s["start"] < e["start"] for s in lines)), e))
        eng_flow.sort(key=lambda x: x[0])
        eng_starts, prev_page = set(), None
        for _, e in eng_flow:
            if prev_page is not None and e["page"] > prev_page:
                eng_starts.add(id(e))
            prev_page = e["page"]
        metrics[("body", "d_eng")] += len(eng_starts)
        # 구역 첫 줄은 엔진 흐름처럼 측정 가능한 줄 목록의 첫 줄로 정한다: 대표가 있는 첫 저장 쪽 시작을 뺀다.
        first_rep = next((r for r in reps if r["rep"] is not None), None)
        rep_ids = set()
        for r in reps:
            if r is first_rep or r["rep"] is None:
                continue
            pos, m = r["rep"]
            metrics[("body", "d_den")] += 1
            if m is not None:
                rep_ids.add(id(m))
            if m is not None and id(m) in eng_starts:
                metrics[("body", "d_num")] += 1
            else:
                events.append((pos, "d", "unmatched" if m is None else "not-page-start"))
        for key, e in eng_flow:
            if id(e) in eng_starts and id(e) not in rep_ids:
                metrics[("body", "d_extra")] += 1
                events.append((key, "d", "engine-only"))
        # (나) 값: per-line-slot 문단 줄도 대표 후보로 넣고 대응 없음으로 센다(엔진 흐름은 그대로).
        first_lsm = next((r for r in reps if r["rep_lsm"] is not None), None)
        for r in reps:
            if r is first_lsm or r["rep_lsm"] is None:
                continue
            metrics[("body", "d_den_lsm")] += 1
            m = r["rep_lsm"][1]
            metrics[("body", "d_num_lsm")] += m is not None and id(m) in eng_starts
    return eng, {path_key(p) for order, p, cls, lines, match in state if match is not None}


def pair_class(cls, s1, s2):
    """줄 쌍의 층: 어느 한 줄이라도 CENTER(baseline = line_height/2)이면 center 층(R1), 아니면 흐름 부류."""
    return "center" if s1["center"] or s2["center"] else cls


def advance(s1, s2, e1, e2):
    """(저장 전진, 엔진 전진, 차이) HU. 저장은 vertical_pos + baseline_distance 차, 엔진은 기준선 차를 한 번 반올림."""
    saved = s2["base"] - s1["base"]
    engine = round((e2["base"] - e1["base"]) * HU_PER_PX)
    return saved, engine, engine - saved


def count_limits(metrics, cls, name, diff):
    metrics[(cls, f"{name}_den")] += 1
    for limit, ok in zip(LIMITS, within(diff)):
        metrics[(cls, f"{name}_{limit}")] += ok


def pair(cls, kind, s1, s2, e1, e2, pos, metrics, events, records, empty=False):
    """M10b·c 줄 쌍 하나. 반환 차이(세지 않으면 None). empty: 어느 한쪽이 빈 문단(글자 0)인 M10c 쌍. 빈 문단을 뺀
    cn(M10c_nonempty)을 분해 값으로 따로 내고, 첫 차이에서는 c-empty로 적는다. CENTER 줄이 낀 쌍은 center 층에 센다."""
    if e1 is None or e2 is None or s2["vpos"] < s1["vpos"] or e1["page"] != e2["page"]:
        return None
    saved, engine, diff = advance(s1, s2, e1, e2)
    layer = pair_class(cls, s1, s2)
    count_limits(metrics, layer, kind, diff)
    if kind == "c" and not empty:
        count_limits(metrics, layer, "cn", diff)
    if abs(diff) > EVENT_HU:
        events.append((pos, "c-empty" if empty else kind, diff))
    if records is not None:
        records.append((layer, kind, saved, engine, e1, e2, s1["center"], s2["center"], s2["vpos"] - s1["vpos"]))
    return diff


BETWEEN = ("in", "none", "empty", "host", "other")


def chain(state, group_of, seq_of, metrics, records):
    """연쇄 전진(M10k). 같은 묶음(본문은 구역, 칸은 같은 칸·글상자)에서 문단 순서·줄 순서로 저장 줄을 걸으며
    '그려진 줄'(글자가 있는 측정 가능 문단의 줄로 엔진 줄이 대응된 것)에서 다음 그려진 줄까지를 한 쌍으로 잰다.
    저장 전진 = 두 줄의 vertical_pos + baseline_distance 차(사이 줄의 값은 쓰지 않음), 엔진 전진 = 기준선 차.
    저장 쪽 같은 쪽 = 앞 그려진 줄부터 뒤 그려진 줄까지 건넌 모든 저장 줄에서 vertical_pos가 줄지 않음(줄면 연쇄를
    끊고 새로 시작), 엔진 쪽 같은 쪽 = 두 엔진 줄의 쪽이 같음(다르면 세지 않음). 사이 부류(우선순위 순):
    other(글자가 있는데 측정 못 한 문단, 또는 대응 안 된 글자 줄), host(글자 없이 확장 컨트롤만 든 문단, 또는
    표만 든 글자 없는 줄), empty(글자도 컨트롤도 없는 빈 문단), 사이가 없으면 같은 문단 안 in, 다른 문단 none.
    문단 순서가 이어지지 않으면(묶음 안 번호가 건너뜀) 연쇄를 끊는다.
    반환 {묶음: [(앞 자리, 뒤 자리, 차이)]}(c-empty 상쇄 판정용)."""
    out = defaultdict(list)
    walk = {}  # 묶음 → [다음 기대 번호, 앞 그려진 줄(저장, 엔진, 자리, 부류) 또는 None, 사이 부류 집합, 앞 vpos]
    for order, p, cls, lines, match in state:
        g = group_of(p)
        w = walk.get(g)
        if w is None or w[0] != seq_of(p):
            w = walk[g] = [seq_of(p), None, set(), None]
        w[0] = seq_of(p) + 1
        for k, s in enumerate(lines):
            if w[3] is not None and s["vpos"] < w[3]:
                w[1], w[2] = None, set()
            w[3] = s["vpos"]
            e = match[k] if match is not None and p["chars"] > 0 else None
            if e is None:
                if p["chars"] == 0:
                    w[2].add("host" if p["char_count"] > 1 else "empty")
                elif match is None or s["ok"]:
                    w[2].add("other")
                else:
                    w[2].add("host")
                continue
            prev = w[1]
            if prev is not None and prev[1]["page"] == e["page"]:
                between = next((b for b in ("other", "host", "empty") if b in w[2]), None) or \
                    ("in" if prev[2][0] == order else "none")
                saved, engine, diff = advance(prev[0], s, prev[1], e)
                layer = pair_class(prev[3], prev[0], s)
                count_limits(metrics, layer, f"k_{between}", diff)
                if between != "in":
                    count_limits(metrics, layer, "kx", diff)
                    if prev[3] == "body":
                        # 계획 D '23~35%' 정의 맞추기용: 저장 vertical_pos만의 차와 5HU(0.05pt) 문턱.
                        metrics[("body", "v5_den")] += 1
                        metrics[("body", "v5_vpos")] += abs(engine - (s["vpos"] - prev[0]["vpos"])) <= 5
                        metrics[("body", "v5_base")] += abs(diff) <= 5
                out[g].append((prev[2], (order, k), diff))
                if records is not None:
                    records.append((layer, f"k:{between}", saved, engine, prev[1], e, prev[0]["center"], s["center"],
                                    s["vpos"] - prev[0]["vpos"]))
            w[1], w[2] = (s, e, (order, k), cls), set()
    return out


def first_event(events, paras):
    """문서 순서로 첫 사건과 그 뒤 종류별 개수."""
    if not events:
        return None
    events = sorted(events, key=lambda ev: ev[0])
    (order, line), kind, size = events[0]
    p = paras[order]
    after = Counter(ev[1] for ev in events[1:])
    return {"kind": kind, "sec": p["sec"], "para": p["para"],
            "path": "/".join(f"{a}.{b}.{c}" for a, b, c in path_key(p)[2]) or "-", "line": line, "size": size,
            **{f"after_{k}": after[k] for k in ("a", "b", "c", "c-empty", "d")}}


# ---------- 관문 c: PDF ----------

def pdf_check(pdf, engine, eng_by_key, records, version):
    """M10b·c 줄 쌍마다 PDF 기준선 차를 붙인다. 반환 [(판, 배율 부류, 부류:종류, 저장 차, PDF 차, 엔진 차, center)].
    center = 두 줄 중 하나라도 저장 baseline이 line_height/2 근처(세로 가운데 정렬 문단)."""
    bases, _ = engine_baselines(engine)
    if bases is None or page_size_differs(pdf, engine):
        return []
    pdf_pages = [pdf_lines(page) for page in pdf["layout"]]
    # 글꼴 자리에 run 순서를 넣어 엔진 글자가 어느 run에서 왔는지 알아낸다(glyph_matches는 글꼴을 쓰지 않는다).
    eng_pages = [engine_lines({"runs": [run | {"fontFamily": (p, r)} for r, run in enumerate(page["runs"])]}, bases[p])
                 for p, page in enumerate(engine["layout"])]
    line_of = {}
    for lines in eng_by_key.values():
        for e in lines:
            for ref in e["runs"]:
                line_of[ref] = e
    hits = defaultdict(list)
    for p, pc, ec, _ in glyph_matches(pdf, engine, pdf_pages, eng_pages):
        ref = ec[3]
        e = line_of.get(ref)
        run = engine["layout"][ref[0]]["runs"][ref[1]]
        if e is None or "displayText" in run or abs(float(bases[ref[0]][ref[1]]) - e["base"]) > 1e-6:
            continue
        sx, sy = glyph_scale(pdf, engine, p, pc[6])
        hits[id(e)].append((round(pc[5] * sy, 3), (sx, sy) == (1.0, 1.0)))
    out = []
    for cls, kind, saved, eng_diff, e1, e2, center1, center2, _ in records:
        if kind not in ("b", "c"):
            continue
        h1, h2 = hits.get(id(e1)), hits.get(id(e2))
        if not h1 or not h2:
            continue
        c1, c2 = {u for _, u in h1}, {u for _, u in h2}
        if len(c1 | c2) != 1:
            continue
        y1 = Counter(y for y, _ in h1).most_common(1)[0][0]
        y2 = Counter(y for y, _ in h2).most_common(1)[0][0]
        out.append((version, "unscaled" if c1.pop() else "scaled", f"{cls}:{kind}", saved,
                    round((y2 - y1) * HU_PER_PT), eng_diff, center1 or center2))
    return out


def pdf_chain(pdf, engine, eng_by_key, records, version):
    """연쇄 쌍(M10k)마다 줄 열쇠 짝(M3)으로 PDF 기준선 전진을 붙인다(정답 타당성, 엔진 거리로 거르지 않음).
    PDF 줄(pdf_lines)과 엔진 줄(engine_lines, 기준선 규칙)을 문서 전체 줄 열쇠 열의 SequenceMatcher(autojunk=False)로
    짝짓는다(compare의 M3와 같음). 짝지은 엔진 줄의 글자를 run 순서로 M10 엔진 줄에 돌려(글자 수 다수결) 그 M10 줄에
    PDF 글자를 모은다. M10 줄의 PDF 기준선 = 모은 PDF 글자 기준선 × glyph_scale(run cs) 세로 배율의 최빈값.
    반환 ([(판, 층, 사이 부류, 저장 차, PDF 차, 엔진 차)], 버림 Counter). 버림: page-size(쪽 크기 다름·기준선 없음),
    no-key-pair(두 줄 중 하나라도 줄 열쇠 짝 없음; line-no-key-pair는 짝 없는 줄 수), pdf-page-differs(두 줄의 PDF
    쪽이 다르거나 한 줄이 두 PDF 쪽에 걸침), mixed-scale(두 줄의 글자 배율 부류가 다름). 8글자 열쇠가 같은 다른 줄과
    잘못 짝지은 경우는 걸러지지 않고 '둘 다 아님'에 섞인다."""
    chains = [r for r in records if r[1].startswith("k:")]
    drop = Counter()
    bases, _ = engine_baselines(engine)
    if bases is None or page_size_differs(pdf, engine):
        drop["page-size"] += len(chains)
        return [], drop
    pdf_seq = [(p, line) for p, page in enumerate(pdf["layout"]) for line in pdf_lines(page)]
    # 글꼴 자리에 run 순서를 넣어 엔진 글자가 어느 run에서 왔는지 알아낸다(줄 열쇠·묶기는 글꼴을 쓰지 않는다).
    eng_seq = [(p, line) for p, page in enumerate(engine["layout"])
               for line in engine_lines({"runs": [run | {"fontFamily": (p, r)} for r, run in enumerate(page["runs"])]},
                                        bases[p])]
    matcher = SequenceMatcher(None, [line["key"] for _, line in pdf_seq], [line["key"] for _, line in eng_seq],
                              autojunk=False)
    line_of = {ref: e for lines in eng_by_key.values() for e in lines for ref in e["runs"]}
    hits = defaultdict(list)
    for block in matcher.get_matching_blocks():
        for k in range(block.size):
            (pp, pline), (_, eline) = pdf_seq[block.a + k], eng_seq[block.b + k]
            votes = Counter(id(line_of[c[3]]) for c in eline["chars"] if c[3] in line_of)
            if not votes:
                continue
            target = votes.most_common(1)[0][0]
            for pc in pline["chars"]:
                sx, sy = glyph_scale(pdf, engine, pp, pc[6])
                hits[target].append((pp, round(pc[5] * sy, 3), (sx, sy) == (1.0, 1.0)))
    out = []
    for layer, kind, saved, eng_diff, e1, e2, _, _, _ in chains:
        h1, h2 = hits.get(id(e1)), hits.get(id(e2))
        if not h1 or not h2:
            drop["no-key-pair"] += 1
            drop["line-no-key-pair"] += (not h1) + (not h2)
            continue
        if len({h[0] for h in h1 + h2}) != 1:
            drop["pdf-page-differs"] += 1
            continue
        if len({h[2] for h in h1 + h2}) != 1:
            drop["mixed-scale"] += 1
            continue
        y1 = Counter(h[1] for h in h1).most_common(1)[0][0]
        y2 = Counter(h[1] for h in h2).most_common(1)[0][0]
        out.append((version, layer, kind[2:], saved, round((y2 - y1) * HU_PER_PT), eng_diff))
    return out, drop


# ---------- 계기 관문(K1) ----------

def fake_engine(paras, engine, measured, first_line_rule=True):
    """계기 관문(K1) 가짜 엔진 출력: 저장 줄 위치에 run을 둔 엔진 출력. 이 입력에서 M10a~d·연쇄는 정확히 1.0,
    엔진만의 줄·쪽 시작은 0, 측정 못 함은 사유별로 실제 엔진 입력과 같아야 한다. 생성 계약:
    - 실제 출력의 layout(쪽 목록·쪽 크기)을 복사하고 run의 경로 필드(secIdx·paraIdx·parentParaIdx·cellPath)와
      fontSize를 그대로 둔다. 글자는 같은 수의 자리표시 글자다.
    - 실제 측정에서 측정한 문단(measured, 문단 열쇠 집합)의 run만 고친다. 다른 run(측정 못 한 문단, 열쇠 없는 run)은
      쪽·기준선·charStart 그대로 둔다.
    - 고칠 run의 글자 범위는 측정기와 같은 변환(counted_inline·run_char)으로 읽는다. 변환 자체는 이 관문이 아니라
      합성 시험이 검증한다(이 관문은 변환 뒤의 줄 묶기·대응·쪽·쌍 계산을 검사한다).
    - run을 저장 줄 시작 글자에서 자른다. 조각이 놓일 저장 줄 = 시작이 조각 첫 글자 이하인 마지막 글자 있는 저장 줄
      (없으면 첫 줄). 기준선 = 그 줄의 (vertical_pos + baseline_distance) / 75 px.
    - 합성: 측정한 문단에서 글자가 하나 이상 있는 저장 줄(글자 있음이고 시작 < 글자 수)마다, 그 시작 글자를 덮는
      글자 조각이 없으면(측정기의 engine-no-draw·start-engine-no-draw에 해당) 그 시작 글자 한 글자짜리 run을 만든다.
      가짜 출력은 저장 줄에서 만든 것이므로 모든 저장 줄 시작을 그려야 한다. 경로 필드·fontSize는
      같은 문단의 실제 run에서 가져온다.
    - charStart는 측정기 변환의 역으로 둔다: 조각 첫 글자 a를 되읽는 가장 작은 charStart. 쓸 인라인 목록은 되읽을 때
      첫 줄 규칙이 고르는 목록과 같아야 하므로, 문단의 가장 작은 조각 글자로 전부 목록과 첫 줄 칸을 뺀 목록을 차례로
      시험해 counted_inline이 같은 목록을 돌려주는 것을 쓴다(재조판 경로는 전부 목록).
    - 쪽: 본문 문단은 문서 순서의 본문 저장 줄(측정 여부와 무관)에서 vertical_pos가 줄거나 구역이 바뀔 때마다 하나씩
      올린 번호, 칸·글상자 문단은 그 저장 줄 조각 가운데 글자 번호가 가장 작은 실제 조각의 쪽(한 저장 줄이 두 쪽에
      걸치지 않게 한다). 실제 조각이 없는 칸 줄(합성만)은 같은 문단에서 앞선 가장 가까운 실제 조각의 쪽(없으면 첫
      실제 조각의 쪽)이다. 쪽 수가 모자라면 마지막 쪽 크기로 늘린다.
    반환 (가짜 엔진 출력, 진단 Counter: readback = 되읽은 글자가 조각 첫 글자와 다른 조각 수, synth = 합성한 run 수).
    synth는 실패가 아니다(k1_failures가 아니라 k1 출력의 진단)."""
    diag = Counter()
    body_counts = {}
    for p in paras:
        if p["kind"] == "body" and not p["path"]:
            body_counts[p["sec"]] = max(body_counts.get(p["sec"], 0), p["para"] + 1)
    by_key = {}
    for p in paras:
        by_key.setdefault(path_key(p), p)
    lines_of = {key: saved_lines(p["truth"], p["offsets"], p["chars"]) for key, p in by_key.items()
                if key in measured}
    body_page, page, prev = {}, -1, None
    for p in paras:
        key = path_key(p)
        if p["kind"] != "body" or p["path"] or by_key.get(key) is not p:
            continue
        for k, s in enumerate(saved_lines(p["truth"], p["offsets"], p["chars"]) if p["truth"] else []):
            if prev is None or p["sec"] != prev[0] or s["vpos"] < prev[1]:
                page += 1
            prev = (p["sec"], s["vpos"])
            body_page[(key, k)] = page
    cmin = defaultdict(lambda: float("inf"))
    for pg in engine["layout"]:
        for run in pg["runs"]:
            key = run_key(run, body_counts)
            if key in lines_of:
                cmin[key] = min(cmin[key], run["charStart"])
    pages = max(len(engine["layout"]), page + 1)
    layout = [{"runs": []} for _ in range(pages)]
    bases = [[] for _ in range(pages)]
    size = engine.get("size") or []
    size = size + size[-1:] * (pages - len(size))
    pieces = []  # (실제 쪽, 열쇠, 저장 줄 번호, 글자 번호, 글자 수, 경로 필드·fontSize) — 쪽·charStart는 나중에 정한다
    for p, pg in enumerate(engine["layout"]):
        for r, run in enumerate(pg["runs"]):
            key = run_key(run, body_counts)
            if key not in lines_of:
                layout[p]["runs"].append(run)
                bases[p].append(engine["baselines"][p][r])
                continue
            para, lines = by_key[key], lines_of[key]
            inline = counted_inline(para, cmin[key]) if first_line_rule else para["inline"]
            n = len(run["text"])
            i = run_index(para, inline, run["charStart"], n)[0]
            cuts = [i] + [s["start"] for s in lines if s["ok"] and i < s["start"] < i + n] + [i + n]
            proto = {f: run[f] for f in ("secIdx", "paraIdx", "parentParaIdx", "cellPath", "fontSize") if f in run}
            for a, b in zip(cuts, cuts[1:]):
                k = max([k for k, s in enumerate(lines) if s["ok"] and s["start"] <= a] or [0])
                pieces.append((p, key, k, a, b - a, proto))
    # 칸·글상자 저장 줄 하나의 조각은 그 줄에서 글자 번호가 가장 작은 조각의 실제 쪽에 함께 둔다.
    line_page, by_para = {}, defaultdict(list)
    for piece in sorted(pieces, key=lambda x: x[3]):
        line_page.setdefault((piece[1], piece[2]), piece[0])
        by_para[piece[1]].append(piece)
    for key, group in by_para.items():
        para, lines = by_key[key], lines_of[key]
        for k, s in enumerate(lines):
            if not s["ok"] or s["start"] >= para["chars"] or any(
                    n and a <= s["start"] < a + n for _, _, _, a, n, _ in group):
                continue
            before = [piece[0] for piece in group if piece[3] < s["start"]]
            line_page.setdefault((key, k), before[-1] if before else group[0][0])
            pieces.append((None, key, k, s["start"], 1, group[0][5]))
            diag["synth"] += 1
    # charStart: 되읽을 때 첫 줄 규칙이 고를 인라인 목록으로 변환을 거꾸로 한다.
    inline_of, amin_of = {}, {}
    for piece in pieces:
        amin_of[piece[1]] = min(amin_of.get(piece[1], piece[3]), piece[3])
    for key in by_para:
        para, amin = by_key[key], amin_of[key]
        options = [para["inline"]]
        if first_line_rule:
            options.append(counted_inline(para, float("inf")))
        inline_of[key] = next((o for o in options if not first_line_rule
                               or counted_inline(para, run_start(o, amin)) == o), para["inline"])
    for p, key, k, a, n, proto in pieces:
        c = run_start(inline_of[key], a)
        diag["readback"] += run_index(by_key[key], inline_of[key], c, n)[0] != a
        q = body_page[(key, k)] if not key[2] else line_page[(key, k)]
        layout[q]["runs"].append(proto | {"charStart": c, "text": "x" * n})
        bases[q].append(lines_of[key][k]["base"] / HU_PER_PX)
    return {"pages": pages, "size": size, "layout": layout, "baselines": bases}, diag


# ---------- 문서 처리와 집계 ----------

def process(item):
    doc_id, doc_path, engine_dir, pdf_path, k1, *rest = item
    engine_errors = rest[0] if rest else {}
    row = {"id": doc_id, "version": "", "filemodel": "", "error": ""}
    result = {"row": row, "metrics": Counter(), "unmeasured": Counter(), "first": [], "loadfix": Counter(), "pdf": [],
              "chain_pdf": [], "chain_drop": Counter(), "k1": Counter(), "k1_unmeasured": Counter(), "k1_diag": Counter()}
    segs_path = engine_dir / f"{doc_id}.segs.json"
    if not segs_path.exists():
        row["error"] = "segs-missing"
        return result
    segs = json.loads(segs_path.read_text(encoding="utf-8"))
    if segs.get("open") is None:
        row["error"] = "segs-null"
        return result
    try:
        paras, info = truth(segs, doc_path)
    except (zipfile.BadZipFile, ET.ParseError):
        row["error"] = "hwpx-unreadable"
        return result
    row["version"] = info["version"]
    if doc_path.suffix.lower() == ".hwpx":
        row["filemodel"] = int(not info["loadfix"])
    result["loadfix"] = info["loadfix"]
    reflow_inline = {}
    for q in segs.get("reflow") or []:
        reflow_inline.setdefault(path_key(q), logical_inline(q))
    for mode in MODES:
        if engine_errors.get((doc_id, mode)):
            result["unmeasured"][(mode, "docs", "engine-error")] += 1
            continue
        path = engine_dir / f"{doc_id}.{mode}.json"
        if not path.exists():
            result["unmeasured"][(mode, "docs", "engine-missing")] += 1
            continue
        engine = json.loads(path.read_text(encoding="utf-8"))
        if engine_baselines(engine)[0] is None:
            result["unmeasured"][(mode, "docs", "baselines-mismatch")] += 1
            continue
        # 첫 줄 인라인 칸 규칙은 엔진이 모델 줄을 그대로 쓰는 열기 경로에만 쓴다.
        rule = mode == "open"
        # 재조판 엔진의 charStart는 재조판 문서의 인라인 칸을 센다(정답 줄 변환은 그대로 open 기록).
        mparas = paras if rule else [p | {"inline": reflow_inline.get(path_key(p), p["inline"])} for p in paras]
        metrics, unmeasured, events = Counter(), Counter(), []
        records = [] if mode == "open" and pdf_path else None
        eng, measured = measure(mparas, info, engine, metrics, unmeasured, events, records, rule)
        for (cls, name), n in metrics.items():
            result["metrics"][(mode, cls, name)] += n
        for key, n in unmeasured.items():
            result["unmeasured"][(mode,) + key] += n
        first = first_event(events, paras)
        if first:
            result["first"].append({"id": doc_id, "mode": mode, "version": info["version"]} | first)
        if records:
            pdf = json.loads(pdf_path.read_text(encoding="utf-8"))
            loadfixed = "loadfix" if info["loadfix"] else ""
            result["pdf"] = [r + (loadfixed,) for r in pdf_check(pdf, engine, eng, records, info["version"])]
            result["chain_pdf"], result["chain_drop"] = pdf_chain(pdf, engine, eng, records, info["version"])
        if k1:
            fake, diag = fake_engine(mparas, engine, measured, rule)
            m2, u2 = Counter(), Counter()
            measure(mparas, info, fake, m2, u2, [], None, rule)
            for (cls, name), n in m2.items():
                result["k1"][(mode, cls, name)] += n
            for key, n in u2.items():
                result["k1_unmeasured"][(mode,) + key] += n
            for key, n in diag.items():
                result["k1_diag"][(mode, key)] += n
    return result


def groups_of(row):
    out = [row["version"]]
    if row["filemodel"] != "":
        out += ["hwpx-all", "hwpx-same" if row["filemodel"] else "hwpx-loadfix"]
    return out


METRICS = [("M10a_line_start", "a_num", "a_den", ""), ("M10a_engine_only", "a_extra", "a_eng", ""),
           ("M10a_engine_no_draw", "a_nodraw", "a_den", ""), ("M10a_start_engine_no_draw", "a_startnodraw", "a_den", ""),
           ("M10a_line_start_slotmiss", "a_num", "a_den_lsm", "")] + \
    [(f"M10{k}_{limit}HU", f"{k}_{limit}", f"{k}_den", limit) for k in "bc" for limit in LIMITS] + \
    [(f"M10c_nonempty_{limit}HU", f"cn_{limit}", "cn_den", limit) for limit in LIMITS] + \
    [(f"M10k_{b}_{limit}HU", f"{key}_{limit}", f"{key}_den", limit)
     for b, key in [("cross", "kx")] + [(b, f"k_{b}") for b in BETWEEN] for limit in LIMITS] + \
    [("M10d_page_start", "d_num", "d_den", ""), ("M10d_engine_only", "d_extra", "d_eng", ""),
     ("M10d_page_start_slotmiss", "d_num_lsm", "d_den_lsm", "")] + \
    [("M10c_empty_cancel", "ce_cancel", "ce_events", ""), ("M10c_empty_open", "ce_open", "ce_events", ""),
     ("D_vpos_only_5HU", "v5_vpos", "v5_den", ""), ("D_vpos_base_5HU", "v5_base", "v5_den", "")]
# K1 관문: 이 지표들은 가짜 엔진 입력에서 분자 = 분모(엔진만의 것과 엔진이 안 그린 줄은 분자 = 0)여야 한다.
# _slotmiss는 per-line-slot 문단을 대응 없음으로 센 보고용 값이라(가짜 입력에서도 그 문단은 같은 사유) 관문에서 뺀다.
K1_EXACT = [m for m in METRICS if m[3] in ("", 0) and not m[0].startswith(("M10c_empty", "D_"))
            and not m[0].endswith("_slotmiss")]


def k1_failures(k1):
    """K1 관문 지표 실패 목록. k1: {(경로, 부류, 이름): 값}(가짜 입력). 반환 [(경로, 부류, 지표, 가짜 값, 기대 값)]."""
    fails = []
    for mode in MODES:
        for cls in CLASSES:
            for name, num, den, _ in K1_EXACT:
                n, d = k1.get((mode, cls, num), 0), k1.get((mode, cls, den), 0)
                want = 0 if name.endswith(("engine_only", "engine_no_draw")) else d
                if n != want:
                    fails.append((mode, cls, name, n, want))
    return fails


def write_tsv(path, fields, rows):
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write("\t".join(fields) + "\n")
        for row in rows:
            f.write("\t".join(str(row.get(name, "")) for name in fields) + "\n")


def summarize(results, key="metrics"):
    """경로 × 층 × 부류 × 지표. measured = 그 부류의 측정 비율(대응된 저장 줄 / 저장 줄). center 행은 CENTER 줄만,
    all 행은 center를 뺀 부류 합이다(CENTER 줄은 흐름 부류에도 들어 있으므로). 쌍 지표의 center 행은 CENTER 줄이 낀
    쌍이고 흐름 부류 행에서는 빠져 있다."""
    total = defaultdict(Counter)
    for res in results:
        if res["row"]["error"]:
            continue
        for g in groups_of(res["row"]) + ["all"]:
            total[g].update(res[key])
    rows = []
    for g in sorted(total):
        for mode in MODES:
            for cls in CLASSES + ("all",):
                get = (lambda f: sum(v for (m, c, n), v in total[g].items() if m == mode and n == f)) \
                    if cls == "all" else (lambda f: total[g][(mode, cls, f)])
                lines = (lambda f: get(f) - total[g][(mode, "center", f)]) if cls == "all" else get
                measured = ratio(lines("lines_matched"), lines("lines_saved"))
                for name, num, den, _ in METRICS:
                    n, d = get(num), get(den)
                    if d:
                        rows.append({"group": g, "mode": mode, "class": cls, "metric": name, "num": n, "den": d,
                                     "ratio": ratio(n, d), "measured": measured})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--engine", type=Path, required=True, help="탐침 출력 폴더(list.tsv, <id>.*.json)")
    parser.add_argument("--pairs", type=Path, required=True, help="쌍 폴더(manifest.tsv, 문서 파일)")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--docs", type=Path, help="문서 id 목록. 주면 그 문서만 연다.")
    parser.add_argument("--pdf", type=Path, help="PDF 추출 폴더(관문 c). 주면 open 경로에서 PDF와 견준다.")
    parser.add_argument("--grade", default="A")
    parser.add_argument("--jobs", type=int, default=6)
    parser.add_argument("--k1", action="store_true", help="계기 관문(K1): 저장 줄로 만든 가짜 엔진 출력도 잰다.")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    allowed = set(args.docs.read_text().split()) if args.docs else None
    manifest = {row["doc_sha256"][:16]: row["doc"] for row in read_tsv(args.pairs / "manifest.tsv") if row["doc_sha256"]}
    ids = [line.split("\t")[0] for line in (args.engine / "list.tsv").read_text().splitlines() if line]
    pdf_for = {}
    if args.pdf:
        errors = {row["id"]: row["error"] for row in read_tsv(args.pdf / "summary.tsv")}
        for doc_id, pdf_id in select(args.pairs, args.grade):
            if doc_id not in pdf_for and errors.get(pdf_id) == "" and (args.pdf / f"{pdf_id}.json").exists():
                pdf_for[doc_id] = args.pdf / f"{pdf_id}.json"
    summary_path = args.engine / "summary.tsv"
    engine_errors = {(r["id"], r["mode"]): r["error"] for r in read_tsv(summary_path) if r.get("error")} if summary_path.exists() else {}
    work = [(doc_id, args.pairs / manifest[doc_id], args.engine, pdf_for.get(doc_id), args.k1, engine_errors)
            for doc_id in ids if (allowed is None or doc_id in allowed) and doc_id in manifest]
    with Pool(args.jobs) as pool:
        results = pool.map(process, work, chunksize=1)

    doc_rows = []
    for res in results:
        row = dict(res["row"])
        for mode in MODES:
            for _, num, den, _ in METRICS:
                for f in (num, den):
                    row[f"{mode}_{f}"] = sum(v for (m, c, n), v in res["metrics"].items() if m == mode and n == f)
        row["loadfix"] = ";".join(f"{k}={v}" for k, v in sorted(res["loadfix"].items()))
        doc_rows.append(row)
    fields = ["id", "version", "filemodel", "error", "loadfix"] + \
        [f"{mode}_{f}" for mode in MODES for _, num, den, _ in METRICS for f in (num, den)]
    write_tsv(args.out / "docs.tsv", list(dict.fromkeys(fields)), doc_rows)
    summary_fields = ["group", "mode", "class", "metric", "num", "den", "ratio", "measured"]
    write_tsv(args.out / "summary.tsv", summary_fields, summarize(results))
    if args.k1:
        # K1: 가짜 입력의 지표(k1.tsv), 측정 못 함 사유별 실제·가짜 비교(k1_unmeasured.tsv), 실패 목록(k1_fail.tsv).
        write_tsv(args.out / "k1.tsv", summary_fields, summarize(results, "k1"))
        k1, real_u, fake_u, k1_diag = Counter(), Counter(), Counter(), Counter()
        for res in results:
            if not res["row"]["error"]:
                k1.update(res["k1"])
                fake_u.update(res["k1_unmeasured"])
                real_u.update({k: v for k, v in res["unmeasured"].items() if k[0] in MODES})
                k1_diag.update(res["k1_diag"])
        fails = k1_failures(k1)
        fails += [(k[0], k[1], k[2], fake_u[k], real_u[k]) for k in sorted(set(real_u) | set(fake_u))
                  if fake_u[k] != real_u[k] and k[1] != "diag"]
        fails += [(k[0], "-", k[1], v, 0) for k, v in sorted(k1_diag.items()) if v and k[1] != "synth"]
        write_tsv(args.out / "k1_unmeasured.tsv", ["mode", "unit", "reason", "real", "fake"],
                  [{"mode": k[0], "unit": k[1], "reason": k[2], "real": real_u[k], "fake": fake_u[k]}
                   for k in sorted(set(real_u) | set(fake_u))] +
                  [{"mode": k[0], "unit": "gen", "reason": k[1], "real": "", "fake": v} for k, v in sorted(k1_diag.items())])
        write_tsv(args.out / "k1_fail.tsv", ["mode", "class", "item", "fake", "want"],
                  [dict(zip(("mode", "class", "item", "fake", "want"), f)) for f in fails])
        print(f"k1 failures={len(fails)}")
    first_fields = ["id", "mode", "version", "kind", "sec", "para", "path", "line", "size",
                    "after_a", "after_b", "after_c", "after_c-empty", "after_d"]
    write_tsv(args.out / "first.tsv", first_fields, [f for res in results for f in res["first"]])
    unmeasured = defaultdict(Counter)
    for res in results:
        layer = "hwp5" if res["row"]["version"] == "hwp5-model" else "hwpx"
        for (mode, unit, reason), n in res["unmeasured"].items():
            unmeasured[(mode, layer, unit, reason)]["count"] += n
        if res["row"]["error"]:
            unmeasured[("-", layer, "docs", res["row"]["error"])]["count"] += 1
    write_tsv(args.out / "unmeasured.tsv", ["mode", "layer", "unit", "reason", "count"],
              [{"mode": k[0], "layer": k[1], "unit": k[2], "reason": k[3], "count": v["count"]}
               for k, v in sorted(unmeasured.items())])
    loadfix = Counter()
    docs_fix = Counter()
    for res in results:
        loadfix.update(res["loadfix"])
        for key in res["loadfix"]:
            docs_fix[key] += 1
    write_tsv(args.out / "loadfix.tsv", ["kind", "count", "docs"],
              [{"kind": k, "count": v, "docs": docs_fix[k]} for k, v in sorted(loadfix.items())])
    if args.pdf:
        # 부분집합: all, center(세로 가운데 줄이 낀 쌍), differ(저장과 엔진이 1HU 넘게 다른 쌍 — 정답 타당성의
        # 정보가 있는 쌍), differ-center, loadfix(로드 보정이 있는 HWPX 문서). 열: PDF가 저장·엔진 어느 쪽과 50HU 안인지.
        agg = defaultdict(Counter)
        for res in results:
            for version, scale, kind, saved, pdf_d, eng_d, center, loadfixed in res["pdf"]:
                differ = abs(saved - eng_d) > 1
                subsets = ["all"] + ["center"] * center + ["differ"] * differ + ["differ-center"] * (differ and center)
                subsets += ["loadfix"] * bool(loadfixed)
                s_ok, e_ok = abs(saved - pdf_d) <= 50, abs(eng_d - pdf_d) <= 50
                for g in (version, "all"):
                    for sub in subsets:
                        c = agg[(g, scale, kind.split(":")[1], sub)]
                        c["pairs"] += 1
                        c["saved_pdf_50"] += s_ok
                        c["engine_pdf_50"] += e_ok
                        c["pdf_saved_only"] += s_ok and not e_ok
                        c["pdf_engine_only"] += e_ok and not s_ok
                        c["pdf_neither"] += not (s_ok or e_ok)
        write_tsv(args.out / "pdfcheck.tsv",
                  ["group", "scale", "kind", "subset", "pairs", "saved_pdf_50", "saved_pdf_ratio", "engine_pdf_50",
                   "engine_pdf_ratio", "pdf_saved_only", "pdf_engine_only", "pdf_neither"],
                  [{"group": g, "scale": s, "kind": k, "subset": sub, **c,
                    "saved_pdf_ratio": ratio(c["saved_pdf_50"], c["pairs"]),
                    "engine_pdf_ratio": ratio(c["engine_pdf_50"], c["pairs"])} for (g, s, k, sub), c in sorted(agg.items())])
    if args.pdf:
        # 연쇄 쌍 PDF 삼자 대조(줄 열쇠 짝). 부분집합 all·differ(저장과 엔진이 1HU 넘게 다름). 열: PDF가 50HU 안에서
        # 맞힌 쪽(저장만·엔진만·둘 다·둘 다 아님).
        agg = defaultdict(Counter)
        drop = defaultdict(Counter)
        for res in results:
            drop[res["row"]["version"]].update(res["chain_drop"])
            drop["all"].update(res["chain_drop"])
            for version, layer, between, saved, pdf_d, eng_d in res["chain_pdf"]:
                s_ok, e_ok = abs(saved - pdf_d) <= 50, abs(eng_d - pdf_d) <= 50
                verdict = "both" if s_ok and e_ok else "saved_only" if s_ok else "engine_only" if e_ok else "neither"
                for g in (version, "all"):
                    for sub in ["all"] + ["differ"] * (abs(saved - eng_d) > 1):
                        for bt in (between, "cross" if between != "in" else None):
                            if bt:
                                c = agg[(g, layer, bt, sub)]
                                c["pairs"] += 1
                                c[verdict] += 1
        write_tsv(args.out / "pdfchain.tsv", ["group", "layer", "between", "subset", "pairs", "saved_only",
                                              "engine_only", "both", "neither"],
                  [{"group": g, "layer": l, "between": b, "subset": sub, "saved_only": 0, "engine_only": 0, "both": 0,
                    "neither": 0, **c} for (g, l, b, sub), c in sorted(agg.items())])
        write_tsv(args.out / "pdfchain_drop.tsv", ["group", "reason", "count"],
                  [{"group": g, "reason": r, "count": n} for g, c in sorted(drop.items()) for r, n in sorted(c.items())])
    print(f"docs={len(results)} errors={sum(bool(r['row']['error']) for r in results)}")


if __name__ == "__main__":
    main()
