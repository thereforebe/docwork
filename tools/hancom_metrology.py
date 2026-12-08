#!/usr/bin/env python3
"""측정기(tools/hancom_compare.py)가 '이미 아는 답'을 정확히 내는지 검증한다(계획 D의 K1).

목적: 한/글 PDF 추출 결과(tools/hancom_pdf_glyphs.py JSON)를 그대로 엔진 형식으로 옮긴 가짜 엔진 출력을 만들어
compare(pdf, 가짜 엔진)을 돌린다. 위치가 완전히 같으므로 M1~M3·M7·M8·M9는 모두 분자 = 분모여야 한다.
차이가 나면 그만큼이 측정기 자체의 오차다. 측정기 판정 규칙은 여기서 고치지 않고, 고칠 곳을 수치로 드러낸다.

pdf_as_engine 규칙(엔진 좌표 px, PX_TO_PT = 0.75):
- 쪽 크기 = PDF 쪽 폭·높이 pt / 0.75. 그러면 page_scale은 1이다.
- 글자: 측정기가 그 run의 PDF 글자에 곱할 배율 (tx, ty) = glyph_scale(pdf, 가짜 엔진, 쪽, run의 cs)를 되돌려 넣는다.
  run 하나 = PDF run 하나(인덱스 같음). x = (첫 글자 x + dx) × tx / 0.75, charX = (글자 x − 첫 글자 x) × tx / 0.75,
  기준선(baselines) = (PDF 기준선 + dy) × ty / 0.75, fontSize = PDF 크기 × ty / 0.75, fontFamily = PDF 글꼴 이름(M6 = 1).
  상자: y = 기준선 − BOX_ASCENT × fontSize, h = BOX_HEIGHT × fontSize, w = 마지막 charX + fontSize.
  BOX_ASCENT 0.85·BOX_HEIGHT 1.0은 실제 엔진 출력(e5-base open 40문서)의 최빈값(기준선 − y = 0.85 × 크기, h = 크기)이다.
  글리프 하나가 글자 여럿인 run("len")은 측정기 pdf_lines가 건너뛰므로 글자 없는 run으로 둔다(인덱스 유지).
- 선·사각형·그림: 측정기가 쓰는 page_scale (gx, gy)를 되돌려 넣는다(px = pt × 배율 / 0.75, 선 두께는 / 0.75).
- 위 규칙에서 쪽 크기를 PDF/0.75로 두므로 glyph_scale·page_scale은 모든 쪽에서 (1, 1)이다(부동소수 오차 수준).

self_check 원인 분류(공백·Type3 아닌 PDF 글자마다 하나, 0.5pt 기준):
- ok: 짝지어졌고 0.5pt 안. b: 짝지어졌으나 0.5pt 밖. 위치는 구성상 같으므로 b는 '열쇠가 같은 다른 줄과 잘못 짝지음'으로
  추정한다(글자별로 확인하지는 않았다. 972쌍에서는 b 글자가 2pt 판정에서도 모두 실패해 이 추정과 맞는다).
- a_group(문제 A): 짝이 없고, 그 PDF 줄과 글자·위치가 같은 엔진 줄이 같은 쪽에 없다(줄 묶기 차이).
- a_order: 짝이 없지만 같은 엔진 줄은 있다(줄 열쇠 열 정렬에서 빠짐. 측정기 A 전에는 엔진 줄을 상자 위끝으로 늘어놓아
  크기가 다른 나란한 줄의 순서가 PDF와 바뀌던 경우. 지금은 양쪽 모두 기준선 순서다).
- c_cross: 줄이 다른 쪽 번호 줄과 짝지어짐. c_char: 줄은 짝지어졌으나 글자 정렬에서 빠짐(묶음이 같은 경우).
  묶음이 다른 줄(엔진에 같은 줄 없음)의 짝 없는 글자는 c가 아니라 a_group에 넣는다.

inject_check: self_check에서 모든 글자가 ok인 run을 무작위로 INJECT_RUNS개 고르고(seed와 PDF id로 재현),
INJECT_SHIFTS의 (dx, dy) pt만큼 옮긴다. 옮긴 거리 d = max(|dx|, |dy|)가 문턱 L(0.5·1·2pt)보다 크면 M7_L 분자가
옮긴 글자 수 n만큼 정확히 줄어야 하고, 아니면 그대로여야 한다. 관측 − 기대를 시나리오별로 낸다.
글자 단위 M7g(m7g 열)도 같은 기대로 따로 검사해 g_<시나리오> 열로 낸다(자기 대조는 METRICS의 m7g_* 행).

한계:
- 문제 B(한 쪽 안 CTM 섞임)는 이 검사로 보이지 않는다. 쪽 크기를 PDF/0.75로 두면 측정기 배율이 모든 쪽·run에서
  1이 되기 때문이다. 추출기가 run마다 cs를 내고 측정기가 글자마다 그 배율을 쓰게 고친 것은 합성 시험
  (tests/test_hancom_metrology.py의 문제 B)으로 확인한다.
- 상자 규칙(BOX_ASCENT·BOX_HEIGHT)은 실제 엔진의 run별 상자와 다르다. 가짜 엔진 출력에는 baselines가 있어
  측정기가 상자가 아니라 기준선으로 줄을 묶으므로 상자 규칙은 결과에 영향이 없어야 한다(--box로 확인한다).

사용: .venv/bin/python -I tools/hancom_metrology.py <PDF JSON 폴더> --ids <PDF id 목록 파일> --out <폴더>
      [--jobs N] [--seed 0] [--box 0.85,1.0]
출력: <폴더>/summary.tsv(PDF id마다 self_check·inject_check 수치), 표준 출력에 합계. 글자 내용은 쓰지 않는다.
"""
import argparse
import csv
import json
import os
import random
import sys
from difflib import SequenceMatcher
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from tools.hancom_compare import (LIMIT_KEYS, POSITION_LIMITS, PX_TO_PT, char_pairs, compare,  # noqa: E402
                                  engine_lines, glyph_scale, page_scale, pdf_lines)

BOX_ASCENT = 0.85
BOX_HEIGHT = 1.0
INJECT_RUNS = 5
INJECT_SHIFTS = (("dy03", 0.0, 0.3), ("dy06", 0.0, 0.6), ("dx03", 0.3, 0.0), ("dx06", 0.6, 0.0), ("dy15", 0.0, 1.5))
CLASSES = ("ok", "b", "a_group", "a_order", "c_cross", "c_char")
METRICS = [("m1", "m1_num", "m1_den"), ("m2", "m2_num", "m2_den"), ("m3", "m3_num", "m3_den")] + \
    [(f"m7_{k}", f"m7_{k}_num", "m7_den") for k in LIMIT_KEYS] + \
    [(f"m7g_{k}", f"m7g_{k}_num", "m7_den") for k in LIMIT_KEYS] + \
    [(f"m8_{k}", f"m8_{k}_num", "m8_den") for k in LIMIT_KEYS] + \
    [(f"m9_{k}", f"m9_{k}_num", "m9_den") for k in LIMIT_KEYS]


def pdf_as_engine(pdf, perturb=None, box=(BOX_ASCENT, BOX_HEIGHT)):
    """PDF JSON → 엔진 형식 dict(규칙은 머리말). perturb: [(쪽, run 인덱스 집합, dx_pt, dy_pt)]."""
    ascent, height = box
    shift = {(p, r): (dx, dy) for p, runs, dx, dy in perturb or () for r in runs}
    engine = {"pages": pdf["pages"], "layout": [], "baselines": [], "lines": [], "rects": [], "images": [],
              "size": [[page["width"] / PX_TO_PT, page["height"] / PX_TO_PT] for page in pdf["layout"]]}
    for p, page in enumerate(pdf["layout"]):
        gx, gy = page_scale(pdf, engine, p)
        runs, bases = [], []
        for r, run in enumerate(page["runs"]):
            tx, ty = glyph_scale(pdf, engine, p, run.get("cs"))
            dx, dy = shift.get((p, r), (0.0, 0.0))
            text = "" if "len" in run else run["text"]
            xs = run["x"][:len(text)]
            first = xs[0] if xs else 0.0
            size = run["size"] * ty / PX_TO_PT
            base = (run["y"] + dy) * ty / PX_TO_PT
            char_x = [(x - first) * tx / PX_TO_PT for x in xs]
            runs.append({"text": text, "x": (first + dx) * tx / PX_TO_PT, "y": base - ascent * size,
                         "w": (char_x[-1] if char_x else 0.0) + size, "h": height * size, "charX": char_x,
                         "fontFamily": run["font"], "fontSize": size})
            bases.append(base)
        engine["layout"].append({"runs": runs})
        engine["baselines"].append(bases)
        engine["lines"].append([[x1 * gx / PX_TO_PT, y1 * gy / PX_TO_PT, x2 * gx / PX_TO_PT, y2 * gy / PX_TO_PT,
                                 w / PX_TO_PT] for x1, y1, x2, y2, w, *_ in page.get("lines", [])])
        engine["rects"].append([[x * gx / PX_TO_PT, y * gy / PX_TO_PT, w * gx / PX_TO_PT, h * gy / PX_TO_PT]
                                for x, y, w, h in page.get("rects", [])])
        engine["images"].append([[x * gx / PX_TO_PT, y * gy / PX_TO_PT, w * gx / PX_TO_PT, h * gy / PX_TO_PT]
                                 for x, y, w, h in page.get("images", [])])
    return engine


def classify(pdf, engine):
    """compare와 같은 줄·글자 짝짓기를 다시 해서 PDF 글자마다 분류한다. 반환: ({분류: 수}, {(쪽, x, 기준선): 분류})."""
    pdf_pages = [pdf_lines(page) for page in pdf["layout"]]
    eng_pages = [engine_lines(page, engine["baselines"][p]) for p, page in enumerate(engine["layout"])]
    pdf_seq = [(p, line) for p, lines in enumerate(pdf_pages) for line in lines]
    eng_seq = [(p, line) for p, lines in enumerate(eng_pages) for line in lines]
    # compare()의 M3 줄 짝짓기와 같은 코드다(측정기를 고치지 않으려고 옮겨 적음).
    matcher = SequenceMatcher(None, [line["key"] for _, line in pdf_seq], [line["key"] for _, line in eng_seq],
                              autojunk=False)
    pairs = [(pdf_seq[block.a + k], eng_seq[block.b + k])
             for block in matcher.get_matching_blocks() for k in range(block.size)]
    paired = {id(pline): pp == ep for (pp, pline), (ep, _) in pairs}
    diffs = {}
    for p, pc, ec in char_pairs(pairs):
        sx, sy = glyph_scale(pdf, engine, p, pc[6])
        diffs[id(pc)] = max(abs(pc[1] * sx - ec[1]), abs(pc[5] * sy - ec[5]))

    def sig(chars, p=None):
        """줄의 (글자, x, 기준선) 열. p를 주면 PDF 글자로 보고 글자마다 측정기 배율을 곱한다."""
        scales = [(1.0, 1.0) if p is None else glyph_scale(pdf, engine, p, c[6]) for c in chars]
        return tuple((c[0], round(c[1] * sx, 3), round(c[5] * sy, 3)) for c, (sx, sy) in zip(chars, scales))

    counts, status = dict.fromkeys(CLASSES, 0), {}
    for p, lines in enumerate(pdf_pages):
        eng_sigs = {sig(line["chars"]) for line in eng_pages[p]} if p < len(eng_pages) else set()
        for line in lines:
            same_group = sig(line["chars"], p) in eng_sigs
            for c in line["chars"]:
                if c[3] == "Type3":
                    continue
                if id(c) in diffs:
                    kind = "ok" if diffs[id(c)] <= POSITION_LIMITS[0] else "b"
                elif not same_group:
                    kind = "a_group"
                elif id(line) not in paired:
                    kind = "a_order"
                else:
                    kind = "c_char" if paired[id(line)] else "c_cross"
                counts[kind] += 1
                status[(p, c[1], c[5])] = kind
    return counts, status


def metric_row(row):
    return {name: (row.get(num, ""), row.get(den, "")) for name, num, den in METRICS}


def self_check(pdf, box=(BOX_ASCENT, BOX_HEIGHT)):
    """compare(pdf, pdf_as_engine(pdf))의 지표 (분자, 분모)와 원인 분류. 반환: (지표 dict, 분류 dict, 글자 상태, compare 행)."""
    engine = pdf_as_engine(pdf, box=box)
    row, _ = compare(pdf, engine)
    counts, status = classify(pdf, engine)
    # 분류를 다시 짠 짝짓기가 compare와 같은지 지킨다.
    assert sum(counts.values()) == row["m7_den"], (counts, row["m7_den"])
    assert counts["ok"] + counts["b"] == row["m7_matched"] and counts["ok"] == row["m7_05_num"], (counts, row)
    return metric_row(row), counts, status, row


def eligible_runs(pdf, status):
    """모든 글자가 ok이고 위치가 다른 글자와 겹치지 않는 (쪽, run, 글자 수) 목록."""
    seen = {}
    for p, page in enumerate(pdf["layout"]):
        for run in page["runs"]:
            for x in run["x"]:
                seen[(p, x, run["y"])] = seen.get((p, x, run["y"]), 0) + 1
    out = []
    for p, page in enumerate(pdf["layout"]):
        for r, run in enumerate(page["runs"]):
            if "len" in run or run["font"] == "Type3":
                continue
            keys = [(p, x, run["y"]) for ch, x in zip(run["text"], run["x"]) if not ch.isspace()]
            if keys and all(seen[k] == 1 and status.get(k) == "ok" for k in keys):
                out.append((p, r, len(keys)))
    return out


def inject_check(pdf, seed, status=None, base_row=None, runs=INJECT_RUNS, box=(BOX_ASCENT, BOX_HEIGHT), tag=""):
    """골라 옮긴 글자 수만큼 M7이 정확히 바뀌는지. 반환: {"inj_runs", "inj_chars", 시나리오: 관측 − 기대 합(|값|)}."""
    if status is None or base_row is None:
        _, _, status, base_row = self_check(pdf, box)
    pool = eligible_runs(pdf, status)
    chosen = random.Random(f"{seed}:{tag}").sample(pool, min(runs, len(pool)))
    n = sum(k for _, _, k in chosen)
    out = {"inj_runs": len(chosen), "inj_chars": n}
    for name, dx, dy in INJECT_SHIFTS:
        if not chosen:
            out[name] = out["g_" + name] = ""
            continue
        row, _ = compare(pdf, pdf_as_engine(pdf, [(p, {r}, dx, dy) for p, r, _ in chosen], box))
        moved = max(abs(dx), abs(dy))
        for prefix, col in (("", "m7"), ("g_", "m7g")):
            out[prefix + name] = sum(abs(row[f"{col}_{key}_num"] - (base_row[f"{col}_{key}_num"] - (n if moved > limit else 0)))
                                     for key, limit in zip(LIMIT_KEYS, POSITION_LIMITS))
    return out


FIELDS = (["pdf", "pages"] + [f"{name}_{part}" for name, _, _ in METRICS for part in ("num", "den")]
          + list(CLASSES) + ["inj_runs", "inj_chars"] + [name for name, _, _ in INJECT_SHIFTS]
          + ["g_" + name for name, _, _ in INJECT_SHIFTS] + ["error"])


def process(item):
    pdf_dir, pdf_id, seed, box = item
    out = {"pdf": pdf_id, "error": ""}
    try:
        pdf = json.loads((pdf_dir / f"{pdf_id}.json").read_text(encoding="utf-8"))
        metrics, counts, status, row = self_check(pdf, box)
        out["pages"] = pdf["pages"]
        for name, (num, den) in metrics.items():
            out[f"{name}_num"], out[f"{name}_den"] = num, den
        out |= counts | inject_check(pdf, seed, status, row, box=box, tag=pdf_id)
    except Exception as exc:  # 문서 하나의 실패로 전체를 멈추지 않는다.
        out["error"] = f"{type(exc).__name__}: {str(exc)[:80]}"
    return out


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("pdf_dir", type=Path)
    parser.add_argument("--ids", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--jobs", type=int, default=os.cpu_count() or 1)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--box", default=f"{BOX_ASCENT},{BOX_HEIGHT}", help="상자 규칙 '기준선 위 비율,높이 비율'")
    args = parser.parse_args()
    box = tuple(float(v) for v in args.box.split(","))
    ids = [line.strip() for line in args.ids.read_text(encoding="utf-8").splitlines() if line.strip()]
    work = [(args.pdf_dir, pdf_id, args.seed, box) for pdf_id in ids]
    if args.jobs > 1:
        with Pool(args.jobs) as pool:
            rows = pool.map(process, work, chunksize=1)
    else:
        rows = list(map(process, work))
    args.out.mkdir(parents=True, exist_ok=True)
    with open(args.out / "summary.tsv", "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, FIELDS, delimiter="\t", lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    ok = [row for row in rows if not row["error"]]
    print("docs", len(rows), "errors", len(rows) - len(ok), sep="\t")
    for name, _, _ in METRICS:
        have = [row for row in ok if row[f"{name}_den"] != ""]
        num, den = sum(row[f"{name}_num"] for row in have), sum(row[f"{name}_den"] for row in have)
        print(name, round(num, 3), round(den, 3), f"{num / den:.6f}" if den else "",
              sum(abs(row[f"{name}_num"] - row[f"{name}_den"]) > 1e-3 for row in have), sep="\t")
    for kind in CLASSES:
        print(kind, sum(row[kind] for row in ok), sum(row[kind] > 0 for row in ok), sep="\t")
    injected = [row for row in ok if row["inj_runs"]]
    print("inject_docs", len(injected), "inject_runs", sum(row["inj_runs"] for row in injected),
          "inject_chars", sum(row["inj_chars"] for row in injected), sep="\t")
    for name in [name for name, _, _ in INJECT_SHIFTS] + ["g_" + name for name, _, _ in INJECT_SHIFTS]:
        print(f"inject_{name}", "mismatch_docs", sum(row[name] != 0 for row in injected),
              "abs_dev", sum(row[name] for row in injected), sep="\t")


if __name__ == "__main__":
    main()
