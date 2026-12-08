#!/usr/bin/env python3
"""한/글 PDF와 편집기 엔진의 글자 폭·글자 걸음을 글자 단위로 견준다(계획 D의 D1 M11, 진단 지표이며 0.99 판정용이 아니다).

기준(K4 정정, 2026-11-17): 한/글 PDF는 글자를 글자 공간 정수 격자(1단위 약 0.12pt = 1/600in)에 놓고 차이를 글자마다
TJ 숫자로 적는다. 그래서 PDF의 실제 글자 걸음(/W + TJ)이 한/글이 쓴 전진이고, /W(w0)는 글꼴 공칭 폭이다.

입력(열기 경로만):
- PDF: tools/hancom_pdf_glyphs.py --widths(pdf-v4)의 `<pdf id>.json`과 summary.tsv. run 키 fs·ws·w0·tc·tw·tz·hx·tj·set의
  정의는 그 파일 머리말이 정본이다. 공칭 전진(표시 pt) = w0·ws·fs·tz/100·hx (TJ·Tc·Tw 제외).
- 엔진: tools/hancom_layout_probe.sh의 `<doc id>.open.json`(runs의 x·charX, px, 96dpi)과 summary.tsv,
  `<doc id>.segs.json`의 natural(open runs와 1:1, run마다 글자별 자연 전진 폭 px, 자간·배분 전, 장평 포함.
  형식은 tools/hancom_layout_probe.rs 머리말).
- 글자 짝: tools/hancom_compare.py의 pdf_lines·engine_lines·engine_baselines·glyph_matches·glyph_scale을 그대로 쓴다
  (같은 쪽·같은 글자·글자 cs 배율·2pt 상한 일대일, 공백 제외). 이 파일은 짝 규칙을 새로 만들지 않는다.

글자와 run·글자 번호 잇기: glyph_matches는 글자 튜플만 돌려주므로, 쪽마다 run r·글자 k에서 pdf_lines·engine_lines와 같은
산술로 튜플 값을 다시 만들어 (글자, x, 기준선) → (r, k) 표를 둔다(부동소수 값이 비트 단위로 같다).
PDF 열쇠는 (글자, x, run y), 엔진 열쇠는 (글자, (run x + 글자 오프셋) × 0.75, 기준선 × 0.75)다.
같은 열쇠가 두 자리 이상이면(같은 자리에 같은 글자를 겹쳐 그린 경우) 잇지 않고 ambiguous로 센다.

지표:
- M11w 글꼴 공칭 폭: 짝지은 글자마다 d = (엔진 자연 폭 × 0.75 − PDF 공칭 전진 × sx) / em. sx는 그 글자의
  glyph_scale 가로 배율(PDF 표시 좌표 → 엔진 좌표), em은 엔진 run의 fontSize × 0.75(pt)다. |d| ≤ 0.001·0.01·0.05em
  통과 비율(포개진 한도). (PDF 글꼴, 엔진 글꼴, 코드포인트)별과 전체로 낸다.
  공백 폭은 재지 않는다: pdf_lines·engine_lines가 공백(str.isspace)을 빼서 glyph_matches에 짝이 없다. 한/글 PDF가 공백을
  늘 생략하는 것은 아니다(공백 글리프 kr discovery 351392개·eng 823901개, 모두 w0 > 0, 2026-11-17 확인).
- M11s 글자 걸음: 같은 PDF 줄(pdf_lines)에서 이웃한 글자 i, i+1이 엔진 글자 (r, j), (r, j')와 짝이고 엔진의 두 글자가 같은
  run이며 j < j'이고 그 사이 글자가 모두 공백(str.isspace)일 때만 잰다. 엔진 걸음 = (charX[j'] − charX[j]) × 0.75,
  PDF 걸음 = (x_{i+1} − x_i) × sx(i의 배율). 한도는 0.12·0.5pt와 0.01·0.05em(em은 M11w와 같음).
  층(앞의 것이 우선): space = 엔진에서 사이에 공백이 낀 쌍(j' > j + 1), set = PDF i+1이 그 run의 set에 든 글자(위치를
  텍스트 위치 연산으로 새로 받음), adv = 나머지(PDF i+1이 i의 전진으로 놓임). i와 i+1이 다른 PDF run이어도 i+1이 set에
  없으면 adv다.
- 격자 검사(규칙 후보 자료, 해석하지 않는다): PDF 글자 x / hx(그 글자의 표시 행렬 가로 배율 = 1/600in의 표시 pt)가
  정수에서 GRID_TOL 단위 안인 비율(분모는 공백·Type3·"len" run을 뺀 PDF 글자 전부). 엔진 글자는 짝지은 것만,
  x / (sx × 짝 PDF 글자의 hx)로 같은 격자에 옮겨 같은 허용치로 센다.
- 글자 크기 검사(size_check): 짝지은 글자에서 PDF size × sy가 엔진 fontSize × 0.75와 SIZE_TOL pt 안인 비율. M11w의 d는
  글꼴 폭 차이와 글자 크기 차이를 함께 담으므로 해석 전에 이 비율을 본다. 두 값의 기록 단위가 다르다: PDF fs는 정수
  600dpi 단위(0.12pt, kr discovery·eng의 fs 값 전부 정수), 엔진 fontSize는 0.1px(0.075pt) 단위다. 그래서 이 비율은 실제
  크기 차이와 두 반올림 규칙의 차이를 함께 센다(예: 14pt는 PDF 117단위 = 14.04pt, 엔진 18.7px = 14.025pt).
- 공칭 공식 검사(nominal_check): run 안 이웃 글자(i+1이 set에 없음)에서 ((w0·ws − tj/1000)·fs + tc + tw)·tz/100·hx가
  x_{i+1} − x_i와 NOMINAL_TOL pt 안인 비율. 가짜 엔진 관문은 양쪽이 같은 공식이라 공식 오류를 못 잡으므로 따로 둔다.

해상도 바닥(출력 note에도 적는다): 엔진 x·charX는 0.1px(0.075pt) 단위로 반올림돼 있어 M11s 엔진 걸음은 최대 0.075pt
오차를 지니고(0.12pt 한도와 같은 자릿수), 엔진 격자 검사는 0.1px = 0.625격자라 무작위여도 약 1/8이 통과한다.
natural은 0.001px 단위라 M11w 0.001em에는 충분하다.

측정 못 한 글자(unmeasured, PDF 글자 기준): type3(분모에서 뺌), unmatched(glyph_matches 짝 없음), ambiguous_pdf·
ambiguous_engine(열쇠 중복), display(엔진 run에 displayText·displayCharX가 있어 natural·charX 번호와 맞지 않음),
natural_null(그 쪽 natural이 null), natural_mismatch(natural의 run 수·글자 수가 layout과 다름).
문서 단위 오류(error): pdf_missing, pdf_error, engine_missing, engine_error, segs_missing, pdf_page_size(모아 찍기),
baselines(엔진 baselines가 layout과 맞지 않음).

계기 관문(--k1, K1 방식): PDF에서 만든 가짜 엔진(tools/hancom_metrology.py의 pdf_as_engine에 natural을 더함:
natural = 공칭 전진 × tx / 0.75, 글자 위치·걸음은 PDF 그대로)에서 M11w·M11s가 정확히 1이어야 한다(fake 행).
오차 주입(fake_inject 행): --inject의 (PDF 글꼴, 코드포인트) 글자 자연 폭에 INJECT_EM × em을 더하면 M11w 0.001·0.01em에서
정확히 그 글자 수(gate_c_expected)만큼만 실패하고 0.05em과 M11s는 변하지 않아야 한다.

사용: .venv/bin/python -B tools/hancom_glyphwidth.py --engine <탐침 폴더> --pdf <PDF v4 폴더> --pairs <쌍 폴더>
      --out <폴더> [--docs <문서 id 목록>] [--grade A] [--jobs 6] [--k1] [--inject 글꼴:16진코드포인트]
--docs를 주면 목록에 없는 문서는 파일을 열기 전에 거른다.
출력: summary.tsv(집합 × 지표 × 층 × 한도), fonts.tsv((PDF 글꼴, 엔진 글꼴, 코드포인트)별 상위와 글꼴 쌍 합계),
docs.tsv(문서별). 글자는 U+XXXX 코드포인트로만 쓰고 문서 본문·제목은 쓰지 않는다.
"""
import argparse
import json
import sys
from collections import Counter
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from tools.hancom_compare import (PX_TO_PT, engine_baselines, engine_lines, glyph_matches,  # noqa: E402
                                  glyph_scale, page_size_differs, pdf_lines, read_tsv, select, write_tsv)
from tools.hancom_metrology import pdf_as_engine  # noqa: E402

W_LIMITS = (0.001, 0.01, 0.05)  # em
S_LIMITS = (("pt", 0.12), ("pt", 0.5), ("em", 0.01), ("em", 0.05))
LAYERS = ("adv", "set", "space")
GRID_TOL = 0.05  # 격자 단위. PDF x는 0.001pt, hx는 소수 6자리로 기록돼 정수 격자도 0.02단위쯤 흔들린다.
NOMINAL_TOL = 0.002  # pt. x 두 값의 반올림(각 0.0005pt)과 hx 반올림을 덮는다.
INJECT_EM = 0.02
SIZE_TOL = 0.005  # pt. PDF size는 0.001pt로 기록된다.
UNMEASURED = ("type3", "unmatched", "ambiguous_pdf", "ambiguous_engine", "display", "natural_null",
              "natural_mismatch")
FLOOR_NOTE = "엔진 x·charX 0.1px(0.075pt) 반올림, natural 0.001px"


def val(run, key, i):
    """v4 run 키 값: 수 하나면 그대로, 목록이면 글자 i의 값."""
    v = run[key]
    return v[i] if isinstance(v, list) else v


def nominal(run, i):
    """PDF 글자 i의 공칭 전진(표시 pt) = w0·ws·fs·tz/100·hx."""
    return val(run, "w0", i) * val(run, "ws", i) * val(run, "fs", i) * val(run, "tz", i) / 100 * val(run, "hx", i)


def actual_step(run, i):
    """PDF 규칙대로 글자 i 원점에서 i+1 원점까지의 표시 거리(i+1이 set에 없을 때)."""
    return ((val(run, "w0", i) * val(run, "ws", i) - val(run, "tj", i + 1) / 1000) * val(run, "fs", i)
            + val(run, "tc", i) + val(run, "tw", i)) * val(run, "tz", i) / 100 * val(run, "hx", i)


def pdf_index(page):
    """(글자, x, 기준선) → [(run, 글자 번호)]. pdf_lines가 만드는 튜플 값과 같은 산술이다."""
    index = {}
    for r, run in enumerate(page["runs"]):
        if "len" in run:
            continue
        for k, (ch, x) in enumerate(zip(run["text"], run["x"])):
            if not ch.isspace():
                index.setdefault((ch, x, run["y"]), []).append((r, k))
    return index


def engine_index(page, bases):
    """(글자, x pt, 기준선 pt) → [(run, 글자 번호)]. engine_lines(page, bases)와 같은 산술이다."""
    index = {}
    for r, run in enumerate(page["runs"]):
        text = run.get("displayText", run["text"])
        offsets = run.get("displayCharX", run["charX"])
        base = float(bases[r]) * PX_TO_PT
        for k, (ch, dx) in enumerate(zip(text, offsets)):
            if not ch.isspace():
                index.setdefault((ch, (run["x"] + dx) * PX_TO_PT, base), []).append((r, k))
    return index


def grid_ok(x, unit):
    q = x / unit
    return abs(q - round(q)) <= GRID_TOL


def fake_engine(pdf, inject=None):
    """가짜 엔진(engine dict, natural). inject = (PDF 글꼴, 코드포인트)이면 그 글자 자연 폭에 INJECT_EM em을 더한다."""
    engine = pdf_as_engine(pdf)
    natural = []
    for p, page in enumerate(pdf["layout"]):
        runs = []
        for r, run in enumerate(page["runs"]):
            if "len" in run:
                runs.append([])
                continue
            tx, _ = glyph_scale(pdf, engine, p, run.get("cs"))
            size = engine["layout"][p]["runs"][r]["fontSize"]
            runs.append([nominal(run, k) * tx / PX_TO_PT
                         + (INJECT_EM * size if inject and (run["font"], ord(ch)) == inject else 0.0)
                         for k, ch in enumerate(run["text"])])
        natural.append(runs)
    return engine, natural


def measure(pdf, engine, natural):
    """(지표 Counter, 글꼴 표 {(PDF 글꼴, 엔진 글꼴, 코드포인트): [n, 통과×3, d 합, |d| 최대]}, 오류 사유)."""
    stats, fonts = Counter(), {}
    bases, _ = engine_baselines(engine)
    if bases is None:
        return stats, fonts, "baselines"
    pdf_pages = [pdf_lines(page) for page in pdf["layout"]]
    eng_pages = [engine_lines(page, bases[p]) for p, page in enumerate(engine["layout"])]
    by_page = {}
    for p, pc, ec, _ in glyph_matches(pdf, engine, pdf_pages, eng_pages):
        by_page.setdefault(p, {})[id(pc)] = ec

    for p, page in enumerate(pdf["layout"]):
        # 격자 검사와 공칭 공식 검사는 짝과 무관하게 PDF run 전부에서 센다.
        for run in page["runs"]:
            if "len" in run or run["font"] == "Type3":
                continue
            marks = set(run.get("set", []))
            for k, (ch, x) in enumerate(zip(run["text"], run["x"])):
                if not ch.isspace():
                    stats["grid_pdf_den"] += 1
                    stats["grid_pdf_num"] += grid_ok(x, val(run, "hx", k))
                if k + 1 < len(run["x"]) and k + 1 not in marks:
                    stats["nominal_den"] += 1
                    stats["nominal_num"] += abs(actual_step(run, k) - (run["x"][k + 1] - x)) <= NOMINAL_TOL

    for p, lines in enumerate(pdf_pages):
        pindex = pdf_index(pdf["layout"][p])
        epage = engine["layout"][p] if p < len(engine["layout"]) else None
        eindex = engine_index(epage, bases[p]) if epage else {}
        nat = natural[p] if natural is not None and p < len(natural) else None
        matched = by_page.get(p, {})
        for line in lines:
            linked = []  # 줄 안 글자마다 (PDF run, k, 엔진 run 번호, j, sx, em) 또는 None
            for pc in line["chars"]:
                if pc[3] == "Type3":
                    stats["u_type3"] += 1
                    linked.append(None)
                    continue
                stats["glyphs"] += 1
                reason, link = None, None
                ec = matched.get(id(pc))
                if ec is None:
                    reason = "unmatched"
                else:
                    pk, ek = pindex.get((pc[0], pc[1], pc[5]), []), eindex.get((ec[0], ec[1], ec[5]), [])
                    if len(pk) != 1:
                        reason = "ambiguous_pdf"
                    elif len(ek) != 1:
                        reason = "ambiguous_engine"
                    else:
                        (pr, k), (er, j) = pk[0], ek[0]
                        erun = epage["runs"][er]
                        if "displayText" in erun or "displayCharX" in erun:
                            reason = "display"
                        elif nat is None:
                            reason = "natural_null"
                        elif len(nat) != len(epage["runs"]) or len(nat[er]) != len(erun["text"]):
                            reason = "natural_mismatch"
                        else:
                            sx, _ = glyph_scale(pdf, engine, p, pc[6])
                            link = (pdf["layout"][p]["runs"][pr], k, er, j, sx, erun["fontSize"] * PX_TO_PT)
                if reason:
                    stats[f"u_{reason}"] += 1
                    linked.append(None)
                    continue
                prun, k, er, j, sx, em = link
                erun = epage["runs"][er]
                stats["w_den"] += 1
                d = (nat[er][j] * PX_TO_PT - nominal(prun, k) * sx) / em
                row = fonts.setdefault((pc[3], erun["fontFamily"], ord(pc[0])), [0, 0, 0, 0, 0.0, 0.0])
                row[0] += 1
                for n, limit in enumerate(W_LIMITS):
                    ok = abs(d) <= limit
                    stats[f"w_{n}"] += ok
                    row[1 + n] += ok
                row[4] += d
                row[5] = max(row[5], abs(d))
                stats["size_den"] += 1
                stats["size_num"] += abs(prun["size"] * glyph_scale(pdf, engine, p, pc[6])[1] - em) <= SIZE_TOL
                stats["grid_engine_den"] += 1
                stats["grid_engine_num"] += grid_ok(ec[1], sx * val(prun, "hx", k))
                linked.append(link)

            for a, b in zip(linked, linked[1:]):
                if a is None or b is None:
                    continue
                stats["s_pairs"] += 1
                prun_a, ka, er_a, ja, sx, em = a
                prun_b, kb, er_b, jb, _, _ = b
                text = epage["runs"][er_a]["text"]
                if er_a != er_b or jb <= ja or not all(c.isspace() for c in text[ja + 1:jb]):
                    stats["s_skip"] += 1
                    continue
                layer = "space" if jb > ja + 1 else "set" if kb in set(prun_b.get("set", [])) else "adv"
                charx = epage["runs"][er_a]["charX"]
                diff = abs((charx[jb] - charx[ja]) * PX_TO_PT - (prun_b["x"][kb] - prun_a["x"][ka]) * sx)
                stats[f"s_{layer}_den"] += 1
                for n, (unit, limit) in enumerate(S_LIMITS):
                    stats[f"s_{layer}_{n}"] += (diff if unit == "pt" else diff / em) <= limit
    return stats, fonts, ""


def load_natural(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    return data.get("natural")


def process(item):
    """문서 하나: (docs.tsv 행, {집합: 지표 Counter}, {집합: 글꼴 표})."""
    doc_id, pdf_id, engine_dir, pdf_dir, pdf_error, engine_error, k1, inject = item
    row = {"doc": doc_id, "pdf": pdf_id, "error": ""}
    pdf_path = pdf_dir / f"{pdf_id}.json"
    open_path, segs_path = engine_dir / f"{doc_id}.open.json", engine_dir / f"{doc_id}.segs.json"
    if pdf_error is None or not pdf_path.exists():
        row["error"] = "pdf_missing"
    elif pdf_error:
        row["error"] = "pdf_error"
    elif engine_error is None or not open_path.exists():
        row["error"] = "engine_missing"
    elif engine_error:
        row["error"] = "engine_error"
    elif not segs_path.exists():
        row["error"] = "segs_missing"
    if row["error"]:
        return row, {}, {}
    pdf = json.loads(pdf_path.read_text(encoding="utf-8"))
    engine = json.loads(open_path.read_text(encoding="utf-8"))
    out_stats, out_fonts = {}, {}
    if page_size_differs(pdf, engine):
        row["error"] = "pdf_page_size"
    else:
        stats, fonts, error = measure(pdf, engine, load_natural(segs_path))
        row["error"] = error
        out_stats["engine"], out_fonts["engine"] = stats, fonts
    if k1:
        for name, inj in (("fake", None), ("fake_inject", inject)):
            fake, natural = fake_engine(pdf, inj)
            stats, fonts, error = measure(pdf, fake, natural)
            stats[f"error_{error}"] += bool(error)
            out_stats[name], out_fonts[name] = stats, fonts
        expected = sum(v[0] for (pf, _, cp), v in out_fonts["fake"].items() if (pf, cp) == inject)
        out_stats["fake_inject"]["gate_c_expected"] = expected
    for name, stats in out_stats.items():
        for key, value in stats.items():
            row[f"{name}.{key}"] = value
    return row, out_stats, out_fonts


def ratio(num, den):
    return f"{num / den:.6f}" if den else ""


def summary_rows(name, s):
    rows = []

    def add(metric, layer, limit, unit, num, den, note=""):
        rows.append({"set": name, "metric": metric, "layer": layer, "limit": limit, "unit": unit,
                     "num": num, "den": den, "ratio": ratio(num, den) if den != "" else "", "note": note})
    for n, limit in enumerate(W_LIMITS):
        add("M11w", "all", limit, "em", s[f"w_{n}"], s["w_den"])
    add("M11w", "space", "", "", "", "", "공백 폭은 재지 않음: pdf_lines가 공백을 빼서 짝이 없다(PDF 공백 글리프는 있을 수 있음)")
    for layer in LAYERS:
        for n, (unit, limit) in enumerate(S_LIMITS):
            add("M11s", layer, limit, unit, s[f"s_{layer}_{n}"], s[f"s_{layer}_den"], FLOOR_NOTE if n == 0 else "")
    add("M11s_pairs", "measured", "", "", sum(s[f"s_{layer}_den"] for layer in LAYERS), s["s_pairs"],
        "분모: 양쪽 글자가 모두 잴 수 있는 PDF 줄 이웃 쌍")
    add("M11s_pairs", "skip", "", "", s["s_skip"], s["s_pairs"], "엔진 쪽이 다른 run·역순·사이에 공백 아닌 글자")
    add("grid", "pdf", GRID_TOL, "unit", s["grid_pdf_num"], s["grid_pdf_den"], "x/hx 정수")
    add("grid", "engine", GRID_TOL, "unit", s["grid_engine_num"], s["grid_engine_den"],
        "x/(sx·hx) 정수, 엔진 0.1px=0.625단위 반올림이라 무작위도 약 1/8")
    add("size_check", "matched", SIZE_TOL, "pt", s["size_num"], s["size_den"],
        "PDF size×sy = 엔진 fontSize×0.75. PDF fs 0.12pt·엔진 0.075pt 단위 반올림 차이도 실패로 센다")
    add("nominal_check", "pdf", NOMINAL_TOL, "pt", s["nominal_num"], s["nominal_den"], "PDF 공식 걸음 = 실제 x 차")
    for reason in UNMEASURED:
        den = s["glyphs"] + s["u_type3"]
        add("unmeasured", reason, "", "", s[f"u_{reason}"], den, "분모: 공백 아닌 PDF 줄 글자(Type3 포함)")
    if "gate_c_expected" in s:
        add("gate_c", "expected_fail", "", "", s["gate_c_expected"], "", "주입 글자 수")
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--engine", type=Path, required=True)
    parser.add_argument("--pdf", type=Path, required=True)
    parser.add_argument("--pairs", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--docs", type=Path, help="문서 id 목록. 주면 그 문서만 연다(파일 열기 전에 거름).")
    parser.add_argument("--grade", default="A")
    parser.add_argument("--jobs", type=int, default=6)
    parser.add_argument("--k1", action="store_true", help="가짜 엔진 계기 관문(fake·fake_inject 행)")
    parser.add_argument("--inject", default="Batang:B2E4", help="오차 주입 대상 'PDF 글꼴:16진 코드포인트'")
    parser.add_argument("--top", type=int, default=300, help="fonts.tsv 코드포인트 행 수")
    args = parser.parse_args()
    font, cp = args.inject.rsplit(":", 1)
    inject = (font, int(cp, 16))
    allowed = set(args.docs.read_text().split()) if args.docs else None
    pairs = [(d, p) for d, p in select(args.pairs, args.grade) if allowed is None or d in allowed]
    pdf_errors = {row["id"]: row["error"] for row in read_tsv(args.pdf / "summary.tsv")}
    engine_errors = {row["id"]: row["error"] for row in read_tsv(args.engine / "summary.tsv") if row["mode"] == "open"}
    work = [(d, p, args.engine, args.pdf, pdf_errors.get(p), engine_errors.get(d), args.k1, inject) for d, p in pairs]
    with Pool(args.jobs) as pool:
        results = pool.map(process, work, chunksize=1)

    args.out.mkdir(parents=True, exist_ok=True)
    totals, fonts = {}, {}
    errors = Counter(row["error"] for row, _, _ in results)
    for _, stats, table in results:
        for name, s in stats.items():
            totals.setdefault(name, Counter()).update(s)
        for name, t in table.items():
            merged = fonts.setdefault(name, {})
            for key, v in t.items():
                m = merged.setdefault(key, [0, 0, 0, 0, 0.0, 0.0])
                for n in range(5):
                    m[n] += v[n]
                m[5] = max(m[5], v[5])
    rows = [{"set": "docs", "metric": "docs", "layer": error or "ok", "num": n, "den": len(results)}
            for error, n in sorted(errors.items())]
    for name in ("engine", "fake", "fake_inject"):
        if name in totals:
            rows += summary_rows(name, totals[name])
    write_tsv(args.out / "summary.tsv", ["set", "metric", "layer", "limit", "unit", "num", "den", "ratio", "note"],
              rows)

    font_rows = []
    table = fonts.get("engine", {})
    pairs_total = {}
    for (pf, ef, _), v in table.items():
        m = pairs_total.setdefault((pf, ef), [0, 0, 0, 0, 0.0, 0.0])
        for n in range(5):
            m[n] += v[n]
        m[5] = max(m[5], v[5])

    def font_row(pf, ef, cp, v):
        return {"pdf_font": pf, "engine_font": ef, "codepoint": cp, "n": v[0],
                **{f"pass_{limit}": v[1 + n] for n, limit in enumerate(W_LIMITS)},
                "fail_0.01": v[0] - v[2], "mean_d_em": f"{v[4] / v[0]:.5f}", "max_abs_d_em": f"{v[5]:.5f}"}
    for (pf, ef), v in sorted(pairs_total.items(), key=lambda kv: -kv[1][0]):
        font_rows.append(font_row(pf, ef, "*", v))
    top = sorted(table.items(), key=lambda kv: (-(kv[1][0] - kv[1][2]), -kv[1][0], kv[0]))[:args.top]
    for (pf, ef, c), v in top:
        font_rows.append(font_row(pf, ef, f"U+{c:04X}", v))
    write_tsv(args.out / "fonts.tsv", list(font_rows[0]) if font_rows else ["pdf_font"], font_rows)

    doc_fields = list(dict.fromkeys(key for row, _, _ in results for key in row))
    write_tsv(args.out / "docs.tsv", doc_fields, [row for row, _, _ in results])
    for row in rows:
        if row["set"] != "docs" and row["metric"] in ("M11w", "M11s", "grid", "size_check", "nominal_check", "gate_c"):
            print("\t".join(str(row.get(k, "")) for k in ("set", "metric", "layer", "limit", "unit", "num", "den",
                                                           "ratio")))
    print(f"pairs={len(results)} errors={dict(errors)}")


if __name__ == "__main__":
    main()
