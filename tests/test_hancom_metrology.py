import copy

import pytest

from tools.hancom_compare import compare
from tools.hancom_metrology import inject_check, pdf_as_engine, self_check

A4_PT = (595.28, 841.89)  # 엔진 A4 쪽 크기
HANCOM_PT = (595.0, 841.0)  # 한/글 PDF A4 mediabox
SHRUNK = [0.119869, 0.119869]


def run(text, x0, y, size=10.0, step=None, font="HCRBatang"):
    step = step or size
    return {"font": font, "size": size, "y": y, "x": [x0 + step * i for i in range(len(text))], "text": text}


def doc(pages, scale=(0.12, 0.12), page=HANCOM_PT):
    return {"pages": len(pages), "layout": [
        {"width": page[0], "height": page[1], "runs": runs, "content_scale": list(scale),
         "lines": [[50.0, 60.0, 500.0, 60.0, 0.5], [50.0, 60.0, 50.0, 300.0, 0.5]],
         "rects": [[50.0, 400.0, 400.0, 0.4]], "images": [[300.0, 500.0, 100.0, 80.0]]} for runs in pages]}


def simple_doc():
    return doc([[run("첫째줄입니다가나", 100, 100), run("둘째줄입니다", 100, 120), run("Latin", 300, 120, step=6)],
                [run("다음쪽첫줄", 100, 100, size=12), run("1", 290, 800)]], scale=SHRUNK)


def all_equal(metrics):
    return {name: (num, den) for name, (num, den) in metrics.items() if den != "" and abs(num - den) > 1e-6}


def test_self_check_simple_document_is_exact():
    metrics, counts, _, _ = self_check(simple_doc())
    assert all_equal(metrics) == {}
    assert metrics["m7_05"] == (25, 25) and metrics["m9_05"] == (2, 2)
    assert counts["ok"] == 25 and sum(counts.values()) == 25


def test_inject_counts_exactly_the_moved_characters():
    pdf = simple_doc()
    out = inject_check(pdf, seed=1, runs=2)
    assert out["inj_runs"] == 2 and out["inj_chars"] > 0
    assert {k: v for k, v in out.items() if k.startswith(("dx", "dy"))} == dict.fromkeys(
        ("dy03", "dy06", "dx03", "dx06", "dy15"), 0)
    # 직접 확인: 첫 run(8자)을 0.3pt 옮기면 0.5pt 판정 통과, 0.6pt면 정확히 8자 실패, 1·2pt 판정은 그대로.
    for dy, lost in ((0.3, 0), (0.6, 8)):
        row, _ = compare(pdf, pdf_as_engine(pdf, [(0, {0}, 0.0, dy)]))
        assert (row["m7_05_num"], row["m7_1_num"], row["m7_2_num"], row["m7_den"]) == (25 - lost, 25, 25, 25)


# 문제 A: 엔진 줄을 상자 겹침으로 묶던 옛 측정기는 아래 두 경우에 PDF와 다른 줄을 만들었다(측정기 A에서 해결).
@pytest.mark.parametrize("runs", [
    # 20pt 글자 줄 오른쪽에 기준선이 3pt 낮은 8pt 글자(아래 첨자 꼴). PDF는 3 > 0.3 × 8 = 2.4라 다른 줄,
    # 엔진 상자(0.85/1.0)는 [83, 103]과 [96.2, 104.2]가 6.8 ≥ 0.5 × 8만큼 겹쳐 한 줄로 묶는다.
    [run("가나다라마바사아", 100, 100, size=20), run("12", 260, 103, size=8)],
    # 같은 높이 줄에 30pt 글자가 섞이면 엔진은 상자 위끝(89.5)이 가장 높은 큰 run을 묶음 기준으로 삼아
    # 15pt 위 10pt 줄([91.5, 101.5])까지 한 묶음으로 끌어온다. PDF는 기준선 순서라 세 줄이 따로 남는다.
    [run("윗줄글자입니다", 100, 100), run("아랫줄작은글자", 100, 115), run("큰", 200, 115, size=30)],
], ids=["subscript", "mixed_size_same_line"])
def test_problem_a_grouping_difference(runs):
    metrics, counts, _, _ = self_check(doc([runs]))
    assert counts["a_group"] == 0
    assert metrics["m7_05"][0] == metrics["m7_05"][1]


def test_line_order_follows_baseline():
    # 10pt 줄(기준선 100, 오른쪽)과 30pt 줄(기준선 112, 왼쪽). 기준선 차 12 > 0.3 × 10이라 PDF는 위→아래로 두 줄이다.
    # 옛 측정기는 엔진 상자 [91.5, 101.5]·[86.5, 116.5]가 겹쳐 한 묶음으로 보고 x 순서(30pt 줄 먼저)로 늘어놓아
    # 줄 열쇠 열 순서가 PDF와 달라졌다(줄 하나가 짝을 잃음, a_order).
    metrics, counts, _, _ = self_check(doc([[run("오른쪽윗줄", 400, 100), run("왼쪽큰줄", 100, 112, size=30)]]))
    assert counts["a_order"] == 0 and counts["a_group"] == 0
    assert all_equal(metrics) == {}


def test_old_engine_output_keeps_box_grouping():
    # baselines가 없는 옛 엔진 출력(또는 run 수가 맞지 않는 출력)은 상자 겹침 규칙을 그대로 쓴다.
    pdf = doc([[run("가나다라마바사아", 100, 100, size=20), run("12", 260, 103, size=8)]])
    engine = pdf_as_engine(pdf)
    assert compare(pdf, engine)[0]["m3_num"] == 2
    for broken in ({k: v for k, v in engine.items() if k != "baselines"}, engine | {"baselines": [[]]}):
        row, _ = compare(pdf, broken)
        # 상자 규칙은 두 줄을 한 줄로 묶는다. 묶은 줄의 열쇠(앞 8자)가 PDF 첫 줄과 같아 한 줄만 짝지어진다.
        assert (row["m3_num"], row["m3_den"], row["m7_den"]) == (1, 2, "")


def test_problem_b_mixed_ctm_on_one_page():
    # PDF 쪽 첫 BT는 줄인 배율(0.119869)이지만 둘째 run은 0.12(안 줄임)로 그려져 PDF 좌표가 이미 엔진 좌표다.
    # 쪽 content_scale 하나로 정하던 옛 측정기는 둘째 run에도 쪽 크기 비율(약 1.00106)을 곱해 y 차 약 0.85pt로
    # 실패했다. 추출기가 run마다 내는 cs로 글자마다 배율을 정하면 통과한다. 참 엔진 위치는 손으로 정해 합성한다.
    pdf = doc([[run("줄인배율글자", 100, 100) | {"cs": SHRUNK}, run("안줄인배율글자", 100, 800) | {"cs": [0.12, 0.12]}]],
              scale=SHRUNK)
    sx, sy = A4_PT[0] / HANCOM_PT[0], A4_PT[1] / HANCOM_PT[1]
    truth = copy.deepcopy(pdf)
    page = truth["layout"][0]
    page.update(width=A4_PT[0], height=A4_PT[1], content_scale=[0.12, 0.12])
    first = page["runs"][0]
    first.update(x=[x * sx for x in first["x"]], y=first["y"] * sy)
    for key in ("lines", "rects", "images"):
        page[key] = []
    row, _ = compare(pdf, pdf_as_engine(truth))
    assert row["m7_05_num"] == row["m7_den"]
    # 옛 형식(cs 없음)은 쪽 content_scale로 정하므로 둘째 run 7자가 실패한다.
    for r in pdf["layout"][0]["runs"]:
        del r["cs"]
    row, _ = compare(pdf, pdf_as_engine(truth))
    assert row["m7_den"] - row["m7_05_num"] == 7


def test_self_check_glyph_free_is_exact():
    metrics, _, _, _ = self_check(simple_doc())
    assert metrics["m7g_05"] == metrics["m7g_2"] == (25, 25)


def test_glyph_free_survives_injection_that_regroups_lines():
    # 20pt 줄 오른쪽 8pt run의 기준선 차 2.2 ≤ 0.3 × 8 = 2.4라 PDF는 한 줄이다. 8pt run만 0.3pt 내리면 차 2.5로
    # 엔진에서는 따로 줄이 되어 줄 짝 M7은 옮긴 거리(0.3 < 0.5)와 무관하게 두 글자를 잃는다. 글자 단위 M7g는 그대로다.
    pdf = doc([[run("가나다라마바사아", 100, 100, size=20), run("12", 260, 102.2, size=8)]])
    base, _ = compare(pdf, pdf_as_engine(pdf))
    assert (base["m7_05_num"], base["m7g_05_num"], base["m7_den"]) == (10, 10, 10)
    row, _ = compare(pdf, pdf_as_engine(pdf, [(0, {1}, 0.0, 0.3)]))
    assert (row["m7_05_num"], row["m7_2_num"]) == (8, 8)
    assert (row["m7g_05_num"], row["m7g_1_num"], row["m7g_2_num"]) == (10, 10, 10)
    row, _ = compare(pdf, pdf_as_engine(pdf, [(0, {1}, 0.0, 0.6)]))
    assert (row["m7g_05_num"], row["m7g_1_num"], row["m7g_2_num"]) == (8, 10, 10)


def test_inject_check_reports_glyph_free_columns():
    out = inject_check(simple_doc(), seed=1, runs=2)
    assert {k: v for k, v in out.items() if k.startswith("g_")} == dict.fromkeys(
        ("g_dy03", "g_dy06", "g_dx03", "g_dx06", "g_dy15"), 0)
