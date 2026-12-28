"""tools/hancom_lineseg.py(M10) 시험. 합성 입력만 쓴다(실제 문서 글자 없음)."""
from collections import Counter

from pathlib import Path

from tools.hancom_lineseg import (HU_PER_PX, LIMITS, LINE_EM, first_event, group_runs, measure, pair, run_char,
                                  saved_lines, start_char, truth, utf16_pos)

BASE = 850  # 합성 줄의 baseline_distance(HU)


def test_utf16_offsets_with_extended_control_and_surrogate():
    # 글자 0~2는 UTF-16 0~2, 그 뒤 확장 컨트롤 8칸(3~10), 글자 3은 11에서 시작한다.
    offsets = [[0, 0], [3, 11]]
    assert [utf16_pos(offsets, i) for i in range(5)] == [0, 1, 2, 11, 12]
    assert start_char(offsets, 6, 3) == 3  # 컨트롤 자리에 걸린 줄 시작은 그 뒤 첫 글자
    assert start_char(offsets, 6, 11) == 3
    assert start_char(offsets, 6, 12) == 4
    assert start_char(offsets, 6, 99) == 6  # 끝을 넘으면 글자 수
    # 글자 1이 대리 쌍(UTF-16 2칸)이면 글자 2는 UTF-16 3이다.
    assert start_char([[0, 0], [2, 3]], 4, 3) == 2
    assert start_char([], 0, 0) == 0


def test_run_char_skips_inline_slots():
    # 인라인 컨트롤이 글자 2와 5 앞에 있으면 칸 자리는 S = [2, 6]이다.
    inline = [5, 2]
    assert [run_char(inline, c) for c in (0, 2, 3, 6, 7)] == [0, 2, 2, 5, 5]
    assert run_char([], 7) == 7


def seg(start, vpos, height=1000, base=BASE, tag=0):
    return (start, vpos, height, height, base, 600, 0, 40000, tag)


def test_saved_lines_merge_synthetic_and_no_chars():
    segs = [seg(0, 0), seg(5, 0),  # 같은 vertical_pos 조각 둘은 한 줄
            seg(9, 1600), seg(9, 3200),  # 시작이 같은 두 줄: 앞 줄은 글자 없음
            seg(20, 4800, tag=1 << 31)]  # 합성 줄은 뺀다
    lines = saved_lines(segs, [[0, 0]], 20)
    assert [(s["start"], s["vpos"], s["base"], s["ok"]) for s in lines] == [
        (0, 0, BASE, True), (9, 1600, 1600 + BASE, False), (9, 3200, 3200 + BASE, True)]
    # 글자가 있는 문단에서 시작이 글자 수 이상인 줄(표만 든 마지막 줄)은 글자 없음, 빈 문단의 한 줄은 측정 가능.
    assert [s["ok"] for s in saved_lines([seg(0, 0), seg(4, 1600)], [[0, 0]], 4)] == [True, False]
    assert [s["ok"] for s in saved_lines([seg(0, 0)], [], 0)] == [True]
    assert saved_lines([seg(0, 0, height=1000, base=500)], [], 0)[0]["center"]


def item(page, i, base, n=3, size=13.3, order=0):
    return (page, i, (page, order), base, n, size)


def test_group_runs_reading_order_threshold_and_majority():
    size = 13.3
    near, far = (LINE_EM - 0.01) * size, (LINE_EM + 0.01) * size
    lines = group_runs([
        item(0, 0, 100.0, n=10, order=0), item(0, 10, 100.0 - 0.3 * size, n=2, order=1),  # 위 첨자
        item(0, 12, 100.0, n=10, order=2),
        item(0, 22, 100.0 + near, order=3),  # 문턱 바로 안: 같은 줄
        item(0, 25, 100.0 + near + far, order=4),  # 문턱 바로 밖: 새 줄
        item(1, 30, 100.0 + near + far, order=5)])  # 쪽이 바뀌면 새 줄
    assert [(e["page"], e["start"]) for e in lines] == [(0, 0), (0, 25), (1, 30)]
    assert lines[0]["base"] == 100.0  # 글자 수 가중 최빈(첨자 run이 아님)
    assert lines[0]["runs"] == [(0, 0), (0, 1), (0, 2), (0, 3)]
    # 빈 run만 있는 줄은 첫 run 기준선
    assert group_runs([item(0, 0, 50.0, n=0)])[0]["base"] == 50.0


def test_limits_are_nested():
    metrics, events = Counter(), []
    s1 = {"vpos": 0, "base": BASE, "center": False}
    for diff in (0, 1, -2, 50, 51):
        s2 = {"vpos": 1600, "base": 1600 + BASE, "center": False}
        e1 = {"page": 0, "base": BASE / HU_PER_PX}
        e2 = {"page": 0, "base": (1600 + BASE + diff) / HU_PER_PX}
        pair("body", "b", s1, s2, e1, e2, (0, 1), metrics, events, None)
    assert metrics[("body", "b_den")] == 5
    assert [metrics[("body", f"b_{limit}")] for limit in LIMITS] == [1, 2, 4]
    assert [ev[2] for ev in events] == [-2, 50, 51]  # 1HU 이하는 사건이 아니다
    # 저장 쪽이나 엔진 쪽이 다르면 세지 않는다.
    pair("body", "b", s2, s1, e1, e1, (0, 1), metrics, events, None)
    pair("body", "b", s1, s2, e1, {"page": 1, "base": 0.0}, (0, 1), metrics, events, None)
    assert metrics[("body", "b_den")] == 5


def para(n, starts_vpos, chars, kind="body", path=()):
    return {"kind": kind, "sec": 0, "para": n, "path": list(path), "chars": chars, "char_count": chars + 1,
            "offsets_len": chars + 1 if chars else 0, "offsets": [[0, 0]] if chars else [], "inline": [],
            "truth": [seg(s, v) for s, v in starts_vpos], "reason": None}


def engine(lines):
    """lines: [(쪽, 문단, 시작 글자, 저장 기준선 HU + 어긋남[, 글자 수(기본 3)])] → 엔진 출력(run 하나가 줄 하나)."""
    pages = max(p for p, *_ in lines) + 1
    layout = [{"runs": []} for _ in range(pages)]
    bases = [[] for _ in range(pages)]
    for p, n, c, hu, *size in lines:
        text = "x" * (size[0] if size else 3)
        layout[p]["runs"].append({"secIdx": 0, "paraIdx": n, "charStart": c, "text": text, "fontSize": 13.3})
        bases[p].append(f"{hu / HU_PER_PX:.3f}")
    return {"layout": layout, "baselines": bases}


def run_measure(paras, eng):
    metrics, unmeasured, events = Counter(), Counter(), []
    measure(paras, {"multicol": {}}, eng, metrics, unmeasured, events)
    return metrics, unmeasured, events


def test_measure_page_start_and_engine_only():
    # 저장: 문단 0(3줄, 쪽 1), 문단 1(첫 줄 쪽 1 끝, 둘째 줄부터 쪽 2: vertical_pos가 0으로 줄어듦).
    paras = [para(0, [(0, 0), (10, 1600), (20, 3200)], 30), para(1, [(0, 4800), (10, 0), (20, 1600)], 30)]
    same = engine([(0, 0, 0, BASE), (0, 0, 10, 1600 + BASE), (0, 0, 20, 3200 + BASE), (0, 1, 0, 4800 + BASE),
                   (1, 1, 10, BASE), (1, 1, 20, 1600 + BASE)])
    m, u, ev = run_measure(paras, same)
    assert (m[("body", "d_num")], m[("body", "d_den")], m[("body", "d_extra")]) == (1, 1, 0)
    assert (m[("body", "a_num")], m[("body", "a_den")], m[("body", "a_extra")]) == (4, 4, 0)
    assert m[("body", "b_0")] == m[("body", "b_den")] == 3  # 쪽을 건너는 문단 1의 0→1은 빠진다
    assert m[("body", "c_0")] == m[("body", "c_den")] == 1
    assert ev == []
    # 엔진이 문단 1을 통째로 다음 쪽으로 넘기고 문단 1 둘째 줄을 더 나눈 경우.
    moved = engine([(0, 0, 0, BASE), (0, 0, 10, 1600 + BASE), (0, 0, 20, 3200 + BASE), (1, 1, 0, BASE),
                    (1, 1, 10, 1600 + BASE), (1, 1, 15, 3200 + BASE), (1, 1, 20, 4800 + BASE)])
    m, u, ev = run_measure(paras, moved)
    assert (m[("body", "d_num")], m[("body", "d_den")], m[("body", "d_extra")], m[("body", "d_eng")]) == (0, 1, 1, 1)
    assert (m[("body", "a_num")], m[("body", "a_extra")]) == (4, 1)
    first = first_event(ev, paras)
    # 문서 순서로 첫 차이는 문단 1 첫 줄의 엔진만 쪽 시작(d)이다. 둘째 줄의 대표 불일치·더 나눔 등은 뒤로 센다.
    assert (first["kind"], first["para"], first["line"], first["size"]) == ("d", 1, 0, "engine-only")
    assert first["after_d"] == 1 and first["after_a"] == 1


def step(kind, control=0, cell=0, index=0):
    return {"controlIndex": control, "cellIndex": cell, "cellParaIndex": index, "kind": kind}


def test_truth_reasons_and_measure_duplicates():
    # HWP5 경로(파일 이름이 .hwpx가 아님)는 segs 모델 줄을 정답으로 쓴다.
    def model(n, starts_vpos, chars, kind="body", path=()):
        p = para(n, starts_vpos, chars, kind, path)
        return {k: v for k, v in p.items() if k not in ("truth", "reason")} | {"segs": [list(s) for s in p["truth"]]}
    segs = {"open": [
        model(0, [(0, 0)], 5), model(0, [(0, 0)], 5, "header", [step("header")]),
        model(0, [(0, 0)], 5, "cell", [step("header"), step("cell", 1, 2, 0)]),  # 머리말 안 표: run 경로 (0, [(1,2,0)])
        model(1, [(0, 0), (10, 1600)], 20),
        model(1, [(0, 0)], 3, "caption", [step("caption", 0, 0, 0)]),
        model(1, [(0, 0)], 3, "cell", [step("cell", 0, 0, 0)]),  # 캡션 run과 경로가 겹침
        model(1, [(0, 0)], 3, "cell", [step("cell", 0, 1, 0)]),
        model(2, [(0, 3200)], 5), model(-1, [(0, 0)], 2, "master", [step("master")]),
        model(0, [(0, 0)], 3, "cell", [step("cell", 1, 2, 0)])]}  # 본문 문단 0의 표: 머리말 표와 경로가 겹침
    paras, info = truth(segs, Path("doc.hwp"))
    assert info["version"] == "hwp5-model" and len(paras) == 9  # 바탕쪽 제외
    assert [p["reason"] for p in paras] == [None, "header", "header", None, "caption", "caption-overlap", None,
                                            None, "note-overlap"]
    eng = engine([(0, 1, 0, BASE), (0, 1, 10, 1600 + BASE), (1, 1, 0, BASE)])  # 문단 1에 시작 글자 같은 줄 둘
    m, u, ev = run_measure(paras, eng)
    assert u[("lines", "header")] == 2 and u[("lines", "caption")] == 1 and u[("lines", "caption-overlap")] == 1
    assert u[("lines", "note-overlap")] == 1 and u[("lines", "dup-runs")] == 2
    assert u[("lines", "no-runs")] == 3  # 문단 0, 칸 (0,1,0), 문단 2
    host = para(0, [(0, 0)], 0) | {"char_count": 9}  # 표만 든 빈 문단
    assert run_measure([host], engine([(0, 5, 0, BASE)]))[1][("lines", "no-runs-host")] == 1
    assert m[("body", "a_den")] == 0


def test_first_event_document_order_and_after_counts():
    paras = [para(0, [(0, 0)], 1), para(1, [(0, 0)], 1)]
    events = [((1, 0), "b", 5), ((0, 2), "c", -3), ((0, 2), "a", "engine-only"), ((1, 1), "c-empty", 9)]
    first = first_event(events, paras)
    assert (first["kind"], first["para"], first["line"], first["path"]) == ("c", 0, 2, "-")
    assert (first["after_a"], first["after_b"], first["after_c"], first["after_c-empty"]) == (1, 1, 0, 1)
    assert first_event([], paras) is None


# ---------- 2차: 첫 줄 인라인 칸, 문단 끝 run, 연쇄 전진, K1, PDF 줄 열쇠 대조 ----------

from tools.hancom_lineseg import counted_inline, fake_engine, k1_failures, pdf_chain, run_index  # noqa: E402


def test_first_line_inline_slot_not_counted_when_first_line_has_no_runs():
    # 인라인 개체(UTF-16 0~7)가 문단 첫 자리, 첫 줄은 개체와 글자 0·1, 둘째 줄 textpos 10 = 글자 2, 셋째 줄 54 = 글자 46.
    p = para(0, [(0, 0), (10, 2000), (54, 4000)], 108) | {"offsets": [[0, 8]], "inline": [0], "offsets_len": 109}
    assert counted_inline(p, 2) == [] and counted_inline(p, 1) == [0]
    eng = engine([(0, 0, 2, 2000 + BASE), (0, 0, 46, 4000 + BASE)])  # 엔진이 첫 줄에 run을 그리지 않음
    m, u, _ = run_measure([p], eng)
    assert (m[("body", "a_num")], m[("body", "a_den")], m[("body", "a_extra")]) == (1, 1, 0)
    assert u[("diag", "first-line-slot")] == 1
    m = Counter()
    measure([p], {"multicol": {}}, eng, m, Counter(), [], first_line_rule=False)  # 규칙 없이는 한 글자 어긋남
    assert (m[("body", "a_num")], m[("body", "a_extra")]) == (0, 1)
    # 첫 줄에 run이 있으면(가장 작은 charStart < 둘째 줄 시작) 칸은 그대로 센다.
    q = para(0, [(0, 0), (46, 2000)], 80) | {"offsets": [[0, 0], [1, 9]], "inline": [1], "offsets_len": 81}
    assert counted_inline(q, 0) == [1]
    m, _, _ = run_measure([q], engine([(0, 0, 0, BASE), (0, 0, 39, 2000 + BASE)]))
    assert (m[("body", "a_num")], m[("body", "a_den")]) == (1, 1)


def test_run_index_does_not_clamp_paragraph_end_run():
    host = para(0, [(0, 0)], 0) | {"inline": [0, 1]}
    assert run_index(host, [0, 1], 3, 0) == (1, None)  # 빈 run이 글자 수를 넘어도 고정하지 않는다
    assert run_index(para(0, [(0, 0)], 4), [], 5, 3) == (5, "run-beyond-chars")
    assert run_index(para(0, [(0, 0)], 4), [], 4, 0) == (4, None)


def chain_doc():
    """본문: 글자 p0 → 빈 p1 → 글자 p2 → 표 호스트 p3(run 없음) → 글자 p4 → 두 줄 p5 → (쪽 바뀜) p6 → p7."""
    paras = [para(0, [(0, 0)], 5), para(1, [(0, 1600)], 0), para(2, [(0, 3200)], 5),
             para(3, [(0, 4800)], 0) | {"char_count": 9}, para(4, [(0, 9000)], 5),
             para(5, [(0, 10600), (3, 12200)], 6), para(6, [(0, 0)], 5), para(7, [(0, 1600)], 5)]
    # 빈 문단 p1의 run은 글자 0개(엔진의 문단 끝 빈 run)다.
    eng = engine([(0, 0, 0, BASE), (0, 1, 0, 1600 + BASE + 30, 0), (0, 2, 0, 3200 + BASE),
                  (0, 4, 0, 9000 + BASE + 100), (0, 5, 0, 10600 + BASE + 100), (0, 5, 3, 12200 + BASE + 100),
                  (1, 6, 0, BASE), (1, 7, 0, 1600 + BASE)])
    return paras, eng


def test_chain_between_classes_and_c_empty_cancel():
    paras, eng = chain_doc()
    records = []
    m, u, _ = Counter(), Counter(), []
    measure(paras, {"multicol": {}}, eng, m, u, [], records)
    k = lambda name: tuple(m[("body", f"{name}_{x}")] for x in ("den", 0, 50))  # noqa: E731
    assert k("k_empty") == (1, 1, 1)  # p0→p2: 빈 문단을 건너 저장 3200, 엔진 3200
    assert k("k_host") == (1, 0, 0)  # p2→p4: 표 호스트를 건너 엔진 +100
    assert k("k_none") == (2, 2, 2)  # p4→p5, p6→p7 (p5→p6은 저장 vertical_pos가 줄어 끊김)
    assert k("k_in") == (1, 1, 1) and k("kx") == (4, 3, 3)
    # p0→p1(+30), p1→p2(−30)는 c-empty 사건이고 감싸는 연쇄 쌍 p0→p2가 0이라 상쇄된다.
    assert (m[("body", "ce_events")], m[("body", "ce_cancel")], m[("body", "ce_open")]) == (2, 2, 0)
    assert (m[("body", "v5_den")], m[("body", "v5_vpos")], m[("body", "v5_base")]) == (4, 3, 3)
    assert sorted(r[1] for r in records if r[1].startswith("k:")) == ["k:empty", "k:host", "k:in", "k:none", "k:none"]
    # 글자가 있는데 측정 못 한 문단이 끼면 other로 따로 센다.
    other = [para(0, [(0, 0)], 5), para(1, [(0, 1600)], 5) | {"reason": "no-offsets"}, para(2, [(0, 3200)], 5)]
    m, _, _ = run_measure(other, engine([(0, 0, 0, BASE), (0, 2, 0, 3200 + BASE)]))
    assert m[("body", "k_other_den")] == 1 and m[("body", "kx_den")] == 1
    # CENTER 줄이 낀 쌍은 center 층으로 간다.
    cen = [para(0, [(0, 0)], 5), para(1, [(0, 1600)], 5)]
    cen[1]["truth"] = [seg(0, 1600, height=1000, base=500)]
    m, _, _ = run_measure(cen, engine([(0, 0, 0, BASE), (0, 1, 0, 2100)]))
    assert m[("center", "k_none_den")] == 1 and m[("body", "k_none_den")] == 0 and m[("center", "c_0")] == 1


def as_mode(metrics, mode="open"):
    return {(mode, cls, name): v for (cls, name), v in metrics.items()}


def test_fake_engine_k1_exact_and_same_unmeasured():
    paras, real = chain_doc()
    paras.append(para(8, [(0, 3200)], 9))  # 엔진이 시작 글자 같은 줄을 둘 내는 문단(dup-runs)
    paras[5]["truth"] = [seg(0, 10600), seg(3, 12200)]
    # 실제 엔진: p5를 다른 자리(글자 2)에서 나누고 p2를 다음 쪽으로 넘기고 기준선을 흩뜨린다.
    real = engine([(0, 0, 0, BASE + 7), (0, 1, 0, 1600 + BASE + 30), (1, 2, 0, 50),
                   (1, 4, 0, 900), (1, 5, 0, 2000), (1, 5, 2, 3600), (2, 6, 0, BASE), (2, 7, 0, 1600 + BASE),
                   (2, 8, 0, 4000), (3, 8, 0, 100)])
    m, u, ev = run_measure(paras, real)
    assert ev and u[("lines", "dup-runs")] == 1
    _, measured = measure(paras, {"multicol": {}}, real, Counter(), Counter(), [])
    fake, diag = fake_engine(paras, real, measured)
    assert not diag["readback"]
    m2, u2, ev2 = run_measure(paras, fake)
    assert k1_failures(as_mode(m2)) == [] and ev2 == []
    assert m2[("body", "a_den")] == 1 and m2[("body", "d_den")] == 1 and m2[("body", "kx_den")] == 4
    assert {k: v for k, v in u2.items() if k[0] != "diag"} == {k: v for k, v in u.items() if k[0] != "diag"}
    # 관문 판정은 어긋남을 잡는다.
    assert k1_failures(as_mode(m))


def test_pdf_chain_line_key_pairs():
    # 저장 전진 2000HU, 엔진 2100HU, PDF 20pt(2000HU) → 저장만 맞음.
    paras = [para(0, [(0, 0)], 8), para(1, [(0, 2000)], 8)]
    runs, bases = [], []
    for n, (text, hu) in enumerate((("abcdefgh", BASE), ("ijklmnop", 2000 + BASE + 100))):
        runs.append({"secIdx": 0, "paraIdx": n, "charStart": 0, "text": text, "fontSize": 13.3, "fontFamily": "f",
                     "x": 100.0, "charX": [i * 13.3 for i in range(8)], "y": hu / HU_PER_PX - 11.0, "h": 13.3})
        bases.append(hu / HU_PER_PX)
    eng = {"pages": 1, "size": [[800.0, 1000.0]], "layout": [{"runs": runs}], "baselines": [bases]}
    pdf_runs = [{"text": text, "x": [75.0 + i * 10.0 for i in range(8)], "size": 10.0, "font": "f", "y": y,
                 "cs": [0.12, 0.12]} for text, y in (("abcdefgh", 8.5), ("ijklmnop", 28.5))]
    pdf = {"pages": 1, "layout": [{"width": 600.0, "height": 750.0, "runs": pdf_runs}]}
    records = []
    eng_lines, _ = measure(paras, {"multicol": {}}, eng, Counter(), Counter(), [], records)
    out, drop = pdf_chain(pdf, eng, eng_lines, records, "v12")
    assert out == [("v12", "body", "none", 2000, 2000, 2100)] and not drop
    pdf["layout"][0]["runs"][1]["text"] = "zzzzzzzz"  # 열쇠가 다르면 짝 없음으로 센다
    out, drop = pdf_chain(pdf, eng, eng_lines, records, "v12")
    assert out == [] and drop == Counter({"no-key-pair": 1, "line-no-key-pair": 1})


def k1_check(paras, real, rule=True):
    """실제 입력으로 측정한 문단을 가짜 엔진으로 다시 재서 (K1 실패 목록, 진단, 실제 지표, 가짜 지표)."""
    m = Counter()
    _, measured = measure(paras, {"multicol": {}}, real, m, Counter(), [], first_line_rule=rule)
    fake, diag = fake_engine(paras, real, measured, rule)
    m2 = Counter()
    measure(paras, {"multicol": {}}, fake, m2, Counter(), [], first_line_rule=rule)
    return k1_failures(as_mode(m2)), diag, m, m2


def test_page_start_symmetric_when_section_starts_with_empty_paragraphs():
    # 구역이 빈 문단 p0(엔진 run 없음 = 측정 못 함)으로 시작하고, 빈 문단 p1(빈 run)에서 저장 vertical_pos가 줄어든다.
    # p1은 저장 쪽 시작의 대표이면서 엔진 흐름의 첫 줄이므로 양쪽 모두 구역 첫 줄로 뺀다. p2에서 실제 쪽 나눔.
    paras = [para(0, [(0, 5000)], 0), para(1, [(0, 0)], 0), para(2, [(0, 1600)], 5), para(3, [(0, 0)], 5)]
    real = engine([(0, 1, 0, BASE), (0, 2, 0, 1600 + BASE), (1, 3, 0, BASE)])
    real["layout"][0]["runs"][0]["text"] = ""
    m, u, _ = run_measure(paras, real)
    assert u[("lines", "no-runs")] == 1
    assert (m[("body", "d_num")], m[("body", "d_den")], m[("body", "d_extra")], m[("body", "d_eng")]) == (1, 1, 0, 1)
    fails, diag, _, _ = k1_check(paras, real)
    assert fails == [] and not diag["readback"]


def test_fake_engine_synthesizes_undrawn_lines_and_first_line_slot():
    # 첫 줄 규칙 문단(첫 줄 run 없음): 생성기가 첫 줄에 run을 합성해도 되읽기 인라인 목록이 맞아야 한다.
    p = para(0, [(0, 0), (10, 2000), (54, 4000)], 108) | {"offsets": [[0, 8]], "inline": [0], "offsets_len": 109}
    real = engine([(0, 0, 2, 2000 + BASE), (0, 0, 46, 4000 + BASE)])
    fails, diag, m, m2 = k1_check([p], real)
    assert fails == [] and diag["synth"] == 1 and not diag["readback"]
    assert m2[("body", "lines_matched")] == 3 and m[("body", "lines_matched")] == 2
    # 가운데 저장 줄(글자 10~19)을 엔진이 그리지 않으면 engine-no-draw로 세고 측정 못 함으로 옮기지 않는다.
    q = para(0, [(0, 0), (10, 1600), (20, 3200)], 30)
    real = engine([(0, 0, 0, BASE), (0, 0, 20, 3200 + BASE)])
    real["layout"][0]["runs"][0]["text"] = "x" * 10
    m, u, _ = run_measure([q], real)
    assert (m[("body", "a_num")], m[("body", "a_den")], m[("body", "a_nodraw")]) == (1, 2, 1)
    assert not any(v for k, v in u.items() if k[0] == "lines")
    fails, diag, _, m2 = k1_check([q], real)
    assert fails == [] and diag["synth"] == 1 and m2[("body", "a_nodraw")] == 0
    # 엔진이 그 줄 글자를 앞 줄에 붙여 그리면 대응 없음이지만 engine-no-draw가 아니다.
    real["layout"][0]["runs"][0]["text"] = "x" * 15
    m, _, _ = run_measure([q], real)
    assert (m[("body", "a_num")], m[("body", "a_nodraw")]) == (1, 0)



from tools.hancom_lineseg import logical_inline  # noqa: E402


def test_zero_char_paragraph_inline_clamped_to_chars():
    # 글자 0개 문단(char_offsets 없음)에 글자처럼 취급한 개체 둘: 모델 폴백은 inline [0, 1]을 주고, 엔진은 두 칸을
    # 모두 글자 0 앞에서 세어 문단 끝 빈 run을 charStart 2에 둔다. 저장 줄은 둘 다 글자 0에서 시작한다.
    segs = {"open": [{"kind": "body", "sec": 0, "para": 0, "path": [], "chars": 0, "char_count": 17, "offsets_len": 0,
                      "offsets": [], "inline": [0, 1], "segs": [list(seg(0, 0)), list(seg(8, 4000))]}]}
    paras, _ = truth(segs, Path("doc.hwp"))
    assert paras[0]["inline"] == [0, 0]
    assert logical_inline({"chars": 3, "offsets_len": 4, "inline": [1, 3]}) == [1, 3]  # 조건 밖은 그대로
    assert logical_inline({"chars": 3, "offsets_len": 4, "inline": [5]}) == [5]
    real = engine([(0, 0, 2, 4000 + BASE, 0)])
    m, u, ev = run_measure(paras, real)
    assert ev == [] and m[("body", "lines_matched")] == 1
    fails, diag, _, _ = k1_check(paras, real)
    assert fails == [] and not diag["readback"]
    # 자르지 않은 목록이면 빈 run이 글자 1로 읽혀 둘째 저장 줄과 어긋난다.
    m, _, ev = run_measure([paras[0] | {"inline": [0, 1]}], real)
    assert m[("body", "lines_matched")] == 0 and ev


def test_conv_overflow_kinds_unmeasured_in_real_and_fake():
    # 변환 넘침 문단은 기전별 사유로 측정 못 함이고, 가짜 입력에서도 같은 사유·줄 수로 빠진다.
    paras = [para(0, [(0, 0), (3, 1600)], 6),     # 정상
             para(1, [(0, 3200), (3, 4800)], 6),  # 둘째 줄 run이 한 칸 밀림(4~7): per-line-slot
             para(2, [(0, 6400)], 2),             # 줄 하나에서 글자 하나 넘침: slot-before-char
             para(3, [(0, 8000)], 0),             # 글자 0개 문단에 글자 run: foreign-run
             para(4, [(0, 9600)], 4)]             # 글자 run 합 6 > 4: ctrl-extra-chars
    real = engine([(0, 0, 0, BASE), (0, 0, 3, 1600 + BASE), (0, 1, 0, 3200 + BASE), (0, 1, 4, 4800 + BASE),
                   (0, 2, 1, 6400 + BASE, 2), (0, 3, 0, 8000 + BASE, 1), (0, 4, 0, 9600 + BASE),
                   (0, 4, 3, 9600 + BASE)])
    m, u, _ = run_measure(paras, real)
    assert {k[1]: v for k, v in u.items() if k[0] == "lines" and v} == {
        "per-line-slot": 2, "slot-before-char": 1, "foreign-run": 1, "ctrl-extra-chars": 1}
    assert (m[("body", "a_num")], m[("body", "a_den")]) == (1, 1)
    assert m[("body", "a_den_lsm")] == 2  # (나): per-line-slot 문단의 둘째 줄을 대응 없음으로 더함
    _, measured = measure(paras, {"multicol": {}}, real, Counter(), Counter(), [])
    fake, _ = fake_engine(paras, real, measured)
    m2, u2, _ = run_measure(paras, fake)
    assert {k: v for k, v in u2.items() if k[0] != "diag"} == {k: v for k, v in u.items() if k[0] != "diag"}
    assert k1_failures(as_mode(m2)) == []


def test_slotmiss_page_start_counts_slot_paragraph_as_miss():
    # p1(per-line-slot)이 둘째 저장 쪽의 첫 줄이면 (가)는 p2를 대표로 삼고 (나)는 p1 줄을 대응 없음 대표로 센다.
    paras = [para(0, [(0, 5000)], 5), para(1, [(0, 0), (3, 1600)], 6), para(2, [(0, 3200)], 5)]
    real = engine([(0, 0, 0, 5000 + BASE), (1, 1, 0, BASE), (1, 1, 4, 1600 + BASE), (1, 2, 0, 3200 + BASE)])
    m, u, _ = run_measure(paras, real)
    assert u[("lines", "per-line-slot")] == 2
    assert (m[("body", "d_num")], m[("body", "d_den")]) == (1, 1)
    assert (m[("body", "d_num_lsm")], m[("body", "d_den_lsm")]) == (0, 1)


def test_start_not_drawn_counted_and_synthesized():
    # 저장 줄 0~29 둘째 줄(시작 0, 개체 줄 뒤)에서 엔진이 글자 15~29만 그림: 대응 없음, start-engine-no-draw로 센다.
    p = para(0, [(0, 0), (0, 1600)], 30) | {"offsets": [[0, 8]], "inline": [0], "offsets_len": 30}
    p["truth"] = [seg(0, 0), seg(8, 1600)]
    real = engine([(0, 0, 16, 1600 + BASE, 15)])
    m, u, _ = run_measure([p], real)
    assert (m[("body", "a_num")], m[("body", "a_den")], m[("body", "a_startnodraw")], m[("body", "a_nodraw")]) == \
        (0, 1, 1, 0)
    fails, diag, _, m2 = k1_check([p], real, rule=False)
    assert fails == [] and diag["synth"] == 1 and not diag["readback"] and m2[("body", "a_startnodraw")] == 0


def test_stale_reflow_json_is_ignored_when_engine_summary_records_error(tmp_path):
    import json
    from tools.hancom_lineseg import process as process_doc

    eng = tmp_path / "eng"
    eng.mkdir()
    doc = tmp_path / "a.hwp"
    doc.write_bytes(b"")
    p = para(0, [(0, 0)], 4)
    p["segs"] = [list(s) for s in p["truth"]]
    segs = {"open": [p], "reflow": []}
    (eng / "d1.segs.json").write_text(json.dumps(segs), encoding="utf-8")
    stale = engine([(0, 0, 0, BASE)])
    (eng / "d1.open.json").write_text(json.dumps(stale), encoding="utf-8")
    (eng / "d1.reflow.json").write_text(json.dumps(stale), encoding="utf-8")
    res = process_doc(("d1", doc, eng, None, False, {("d1", "reflow"): "panic"}))
    assert res["unmeasured"][("reflow", "docs", "engine-error")] == 1
    assert sum(v for (m, _, _), v in res["metrics"].items() if m == "reflow") == 0
    assert sum(v for (m, _, _), v in res["metrics"].items() if m == "open") > 0
