from pathlib import Path

import pytest
from test_hancom_pdf_glyphs import _hancom_like, _moves, _rotated

from tools.hancom_pdf_crosscheck import compare, old_pages, pair, pdfminer_pages, skip_reason, to_top_left
from tools.hancom_pdf_glyphs import extract


def test_to_top_left_adds_rise_through_the_matrix_and_flips_y():
    # 밀림 c=0.5, 세로 배율 d=2, 원점 (10, 20), 오름 3 → 사용자 공간 (11.5, 26), 높이 100 쪽에서 y = 74.
    assert to_top_left((1.0, 0.0, 0.5, 2.0, 10.0, 20.0), 3.0, 100.0) == (11.5, 74.0)


def test_skip_reason_follows_the_existing_extractor_rules():
    upright = (1.0, 0.0, 0.333, 1.0, 0.0, 0.0)
    assert skip_reason(upright, False, 0, False) is None
    assert skip_reason(upright, False, 0, True) == "form"
    assert skip_reason(upright, True, 0, False) == "vertical"
    assert skip_reason(upright, False, 7, False) == "invisible"
    assert skip_reason((0.0, 1.0, -1.0, 0.0, 0.0, 0.0), False, 0, False) == "rotated"
    assert skip_reason((1.0, 0.0, 0.0, -1.0, 0.0, 0.0), False, 0, False) == "rotated"


def test_pair_takes_the_globally_nearest_same_text_glyph_once():
    old = [("a", 0.0, 0.0, 10), ("a", 1.0, 0.0, 10), ("b", 5.0, 5.0, 10)]
    # 순서대로 탐욕적으로 고르면 old 0이 new 0(거리 0.9)을 가져가 old 1이 남는다. 전체 거리순이면 둘 다 짝이 생긴다.
    new = [("a", 0.9, 0.0, 10), ("a", -0.5, 0.0, 10), ("b", 5.0, 9.0, 10)]
    assert sorted(pair(old, new)) == [(0, 1), (1, 0)]  # b는 반경 2pt 밖이라 짝이 없다.
    assert pair([("x", 0.0, 0.0, 1)], [("y", 0.0, 0.0, 1)]) == []
    assert pair([("x", 0.0, 0.0, 1)], [("y", 0.005, 0.0, 1)], 0.01, same_text=False) == [(0, 0)]


def test_old_pages_splits_multi_char_glyphs_by_len():
    doc = {"layout": [{"runs": [{"size": 10.0, "y": 5.0, "x": [1.0, 2.0, 3.0], "text": "fiab", "len": [2, 1, 1]},
                                {"size": 9.0, "y": 6.0, "x": [4.0], "text": "c"}]}]}
    assert old_pages(doc) == [[("fi", 1.0, 5.0, 10.0), ("a", 2.0, 5.0, 10.0), ("b", 3.0, 5.0, 10.0), ("c", 4.0, 6.0, 9.0)]]


def _crosscheck(path):
    doc, _, _ = extract(path)
    return compare("t", old_pages(doc), pdfminer_pages(path))[0]


@pytest.mark.parametrize("builder", [_hancom_like, _moves, _rotated])
def test_both_extractors_agree_on_synthetic_pdfs(tmp_path: Path, builder):
    # 뒤집힌 cm·Tm, Tz·TJ·Tc, 기울임꼴, mediabox 원점 (10, 20), Tw, Ts, /Rotate 90, Type3 폭을 두 추출기로 견준다.
    row = _crosscheck(builder(tmp_path / "x.pdf"))
    assert row["over_eps"] == row["over_eps_size"] == 0
    assert row["old_only_other"] == row["new_only_other"] == row["old_only_space"] == row["new_only_space"] == 0
    assert float(row["dx_max"]) < 0.001 and float(row["dy_max"]) < 0.001
    if builder is _hancom_like:
        # 옮길 글자 없는 글리프: 기존은 U+FFFD, pdfminer는 "(cid:4)". 위치가 같으니 글자 옮김 차이로 센다.
        assert (row["pairs"], row["text_diff"]) == (5, 1)
    if builder is _rotated:
        # 표시 좌표에서 누운 글자 1개는 양쪽 모두 건너뛴다. Type3 U+FFFD 글리프도 글자 옮김 차이다.
        assert (row["pairs"], row["text_diff"], row["new_skip_rotated"]) == (2, 1, 1)


def test_compare_reports_injected_offsets_and_missing_glyphs():
    # 대조기가 실제로 실패를 낼 수 있는지 본다: 0.02pt 밀린 짝, pdfminer에만 있는 글자·공백, 기존에만 있는 글자.
    old = [[("a", 10.0, 10.0, 9.0), ("b", 20.0, 10.0, 9.0), ("c", 30.0, 10.0, 9.0)]]
    new = [([("a", 10.02, 10.0, 9.0), ("b", 20.0, 10.0, 9.05), ("d", 40.0, 10.0, 9.0), (" ", 50.0, 10.0, 9.0)],
            {"form": 2})]
    row, examples, _ = compare("t", old, new)
    assert (row["pairs"], row["over_eps"], row["over_eps_size"]) == (2, 1, 1)
    assert (row["old_only_other"], row["new_only_other"], row["new_only_space"], row["new_skip_form"]) == (1, 1, 1, 2)
    assert row["new_glyphs"] == 6 and row["dx_max"] == "0.0200"
    assert {ex["kind"] for ex in examples} == {"over_eps", "over_eps_size", "old_only_other", "new_only_other",
                                               "new_only_space"}
