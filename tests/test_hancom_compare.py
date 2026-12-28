from tools.hancom_compare import (baseline_lines, POSITION_KEYS, compare, glyph_scale, page_scale, text_scale, engine_lines, first_keys, font_clean, font_name,
                                   page_size_differs, pdf_lines, stability, process, summarize)
import json

import pytest

ENGINE_WIDTH = 793.71  # px, A4. 0.75배 하면 595.28pt.
# 한/글 PDF가 쪽 내용을 줄여 그리는 배율. 실제(약 0.9995)보다 크게 줄여 보정 방향이 드러나게 한다.
SHRINK = 0.98
PDF_WIDTH = ENGINE_WIDTH * 0.75 * SHRINK


def pdf_run(text, x0, y, step=10.0, size=10.0, font="HCRBatang"):
    """공백 글리프 없이 글자마다 step pt씩 나아가는 PDF run. 공백 자리는 한 칸 더 건넌다."""
    xs, chars, x = [], [], x0
    for ch in text:
        if ch != " ":
            xs.append(x)
            chars.append(ch)
        x += step
    return {"font": font, "size": size, "y": y, "x": xs, "text": "".join(chars)}


def engine_run(text, x0, y, step=10.0 / 0.75, size=10.0 / 0.75, font="함초롬바탕", **extra):
    """공백을 포함한 엔진 run(px)."""
    return {"text": text, "x": x0, "y": y, "w": step * len(text), "h": size,
            "charX": [step * i for i in range(len(text) + 1)], "fontFamily": font, "fontSize": size} | extra


def pdf_doc(pages):
    return {"pages": len(pages), "layout": [{"width": PDF_WIDTH, "height": 842.0, "runs": runs} for runs in pages]}


def engine_doc(pages):
    return {"pages": len(pages), "size": [[ENGINE_WIDTH, 1122.51]] * len(pages), "overflow": [],
            "layout": [{"runs": runs} for runs in pages]}


def test_vertical_grouping_and_gap_split():
    # 기준선이 0.2pt 다른 두 run은 한 줄, 4em 떨어진 글자는 다른 줄, 2em 아래 run은 다음 줄.
    runs = [pdf_run("가나다", 100, 200), pdf_run("라마", 130, 200.2), pdf_run("바사", 200, 200),
            pdf_run("아자", 100, 220)]
    assert [line["key"] for line in pdf_lines({"runs": runs})] == ["가나다라마", "바사", "아자"]
    # 엔진: 높이의 절반 이상 겹치면 한 묶음, 순서가 뒤섞여 들어와도 왼쪽부터.
    runs = [engine_run("라마", 130 / 0.75, 100.5), engine_run("가나다", 100 / 0.75, 100),
            engine_run("아자", 100 / 0.75, 130)]
    assert [line["key"] for line in engine_lines({"runs": runs})] == ["가나다라마", "아자"]


def test_key_ignores_spaces_and_uses_display_text():
    text = "한글 문서의 첫 줄 열쇠"
    (pdf_line,) = pdf_lines({"runs": [pdf_run(text, 100, 200)]})
    (engine_line,) = engine_lines({"runs": [engine_run(text, 100 / 0.75, 100)]})
    assert pdf_line["key"] == engine_line["key"] == "한글문서의첫줄열"
    shown = engine_run(" 가", 0, 0) | {"displayText": "1가", "displayCharX": [0.0, 13.3, 26.6]}
    assert engine_lines({"runs": [shown]})[0]["key"] == "1가"
    # pdfText(PDF 글자 층 값)가 있으면 글자는 그것을, 위치는 화면 글자 것을 쓴다.
    pua = shown | {"pdfText": "\uf000가"}
    (line,) = engine_lines({"runs": [pua]})
    assert line["key"] == "\uf000가" and [c[1] for c in line["chars"]] == [c[1] for c in engine_lines({"runs": [shown]})[0]["chars"]]


def test_first_line_skips_repeated_header():
    # 4쪽 모두 맨 위에 '쪽 N' 머리말이 있으면 빼고, 그다음 줄을 첫 줄로 본다.
    bodies = ["가", "나", "다", "라"]
    pages = [[{"key": f"쪽{n}"}, {"key": body}] for n, body in enumerate(bodies, 1)]
    assert first_keys(pages) == bodies
    # 2쪽짜리는 반복 줄 기준(3쪽 이상)에 못 미쳐 그대로 둔다.
    assert first_keys(pages[:2]) == ["쪽1", "쪽2"]


def test_compare_alignment_scale_and_thresholds():
    # PDF: 쪽 내용을 SHRINK배로 줄여 그린 두 줄 + 엔진에 없는 쪽 번호 줄.
    pdf = pdf_doc([[pdf_run("첫째줄입니다", 100, 100, step=10 * SHRINK),
                    pdf_run("둘째줄입니다", 100, 120, step=10 * SHRINK),
                    pdf_run("1", 290, 800)],
                   [pdf_run("셋째줄", 100, 100, step=10 * SHRINK)]])
    # 엔진: 둘째 줄은 칸 안 줄이고 마지막 글자가 0.03em(0.3pt) 밀렸다. 셋째 줄은 다른 줄.
    second = engine_run("둘째줄입니다", 100 / 0.75, 130, cellPath=[0], cellIdx=0)
    second["charX"][5] += 0.3 / 0.75
    engine = engine_doc([[engine_run("첫째줄입니다", 100 / 0.75, 100), second],
                         [engine_run("다른줄", 100 / 0.75, 100)]])
    row, fonts = compare(pdf, engine)
    assert (row["m1_num"], row["m1_den"]) == (1, 1)
    assert (row["m2_num"], row["m2_den"], row["m2_from2_num"], row["m2_from2_den"]) == (1, 2, 0, 1)
    assert (row["m3_num"], row["m3_den"]) == (2, 4)
    assert (row["m3_body_num"], row["m3_body_den"], row["m3_cell_num"], row["m3_cell_den"]) == (1, 2, 1, 1)
    # 배율 보정이 맞으면 밀린 글자 하나만 0.02em을 넘고 0.05em 안에 든다. 보정을 반대로 하면 0.02em 안에 드는 글자가 없다.
    assert (row["m4_002_num"], row["m4_005_num"], row["m4_01_num"], row["m4_den"]) == (9, 10, 10, 10)
    # HCRBatang과 함초롬바탕은 같은 글꼴의 다른 이름이다.
    assert (row["m6_num"], row["m6_den"], row["m6_type3"]) == (12, 12, 0)
    assert not fonts


def test_font_name_and_type3():
    assert font_name("Malgun Gothic,Bold") == font_name("malgungothic") == "맑은고딕"
    assert font_name("NanumGothic-Bold") == "nanumgothic"
    assert font_name("HCRBatang-Bold") == font_name("함초롬바탕")
    assert font_name("굴림체,Haansoft Batang") == font_name("GulimChe") == "굴림체"
    assert font_name("MalgunGothicBold") == font_name("맑은 고딕")
    assert font_name("H2mjsM") == font_name("HYSinMyeongJo-Medium") == font_name("HY신명조")
    assert font_name("KoPubDotumBold") == font_name("KoPub돋움체 Bold,한컴바탕")
    assert font_name("KoPubBatangLight") == font_name("KoPub바탕체 Light") != font_name("KoPub바탕체 Medium")
    pdf = pdf_doc([[pdf_run("가나", 100, 100, font="Type3"), pdf_run("다라", 100, 120, font="Arial-BoldMT")]])
    engine = engine_doc([[engine_run("가나", 100 / 0.75, 100), engine_run("다라", 100 / 0.75, 130, font="Arial")]])
    row, fonts = compare(pdf, engine)
    assert (row["m6_num"], row["m6_den"], row["m6_type3"]) == (0, 2, 2)
    assert fonts == {("Arial-BoldMT", "Arial"): 2}
    pdf = pdf_doc([[pdf_run("다라", 100, 120, font="Arial,Bold")]])
    engine = engine_doc([[engine_run("다라", 100 / 0.75, 130, font="Arial")]])
    assert compare(pdf, engine)[0]["m6_num"] == 2


def test_page_size_and_font_clean():
    engine = engine_doc([[engine_run("가나", 100 / 0.75, 100)]])
    # 한/글이 조금 줄여 그린 PDF는 같은 크기로 본다. 2쪽 모아 찍기(A4 가로)는 뺀다.
    assert not page_size_differs(pdf_doc([[pdf_run("가나", 100, 100)]]), engine)
    two_up = {"pages": 1, "layout": [{"width": 841.0, "height": 595.0, "runs": []}]}
    assert page_size_differs(two_up, engine)
    row = {"error": "", "m6_type3": 0, "m6_num": 99, "m6_den": 100}
    assert font_clean(row)
    assert not font_clean(row | {"m6_type3": 1})
    assert not font_clean(row | {"m6_num": 98})
    assert not font_clean(row | {"m6_den": 0, "m6_num": 0})
    assert not font_clean({"error": "pdf_page_size"})


def test_stability_against_open():
    def pages(*texts_per_page):
        return [engine_lines({"runs": [engine_run(text, 100 / 0.75, 100 + 30 * i) for i, text in enumerate(texts)]})
                for texts in texts_per_page]

    opened = pages(["가나다", "라마"], ["바사"])
    assert stability(opened, opened) == {"s1_num": 1, "s1_den": 1, "s2_num": 2, "s2_den": 2, "s3_num": 3, "s3_den": 3}
    # 편집 뒤 '라마'가 다음 쪽으로 밀리고 마지막 줄 글자가 바뀌었다: 쪽 수 다름, 1쪽 첫 줄만 같음, 줄 3개 가운데 2개 짝.
    edited = pages(["가나다"], ["라마"], ["바아"])
    assert stability(opened, edited) == {"s1_num": 0, "s1_den": 1, "s2_num": 1, "s2_den": 2, "s3_num": 2, "s3_den": 3}


def edit_result(tmp_path, edits, failures=0):
    engine, pdf = tmp_path / 'engine', tmp_path / 'pdf'
    engine.mkdir()
    pdf.mkdir()
    data = engine_doc([[engine_run('가나다', 100 / 0.75, 100)]])
    for mode in ('open', 'edit1'):
        (engine / f'doc.{mode}.json').write_text(json.dumps(data))
    (pdf / 'pdf.json').write_text(json.dumps(pdf_doc([[pdf_run('가나다', 100, 100)]])))
    status = {mode: {'error': '', 'overflow_pages': '0', 'edits': str(edits if mode == 'edit1' else 0),
                     'edit_fail': str(failures if mode == 'edit1' else 0)} for mode in ('open', 'edit1')}
    return process(('doc', 'pdf', engine, pdf, status, '', ('open', 'edit1')))


def test_noop_is_not_successful_edit_stability(tmp_path):
    results = edit_result(tmp_path, 0)
    edited = results[1][0]
    assert edited['error'] == ''  # PDF와의 정적 비교는 유지한다.
    assert 's1_den' not in edited  # 편집하지 않은 문서를 편집 성공으로 세지 않는다.


def test_partial_edit_failure_is_not_valid_measurement(tmp_path):
    edited = edit_result(tmp_path, 1, failures=1)[1][0]
    assert edited['error'] == 'engine_edit_error'
    assert 's1_den' not in edited


def test_edit_stability_counts_document_once_across_pdf_pairs(tmp_path):
    rows = [row for row, _ in edit_result(tmp_path, 1)]
    duplicated = rows + [row | {'pdf': 'second-pdf'} for row in rows]
    result = summarize(duplicated, [], {'doc'}, ('open', 'edit1'))
    stable = next(row for row in result if row['mode'] == 'edit1' and row['metric'] == 'S1_pages_same_as_open')
    assert (stable['num'], stable['den']) == (1, 1)


def test_partial_edit_failure_is_excluded_from_overflow_summary():
    failed = {'id': 'doc', 'mode': 'edit1', 'error': '', 'edit_fail': '1',
              'pages': '2', 'overflow_pages': '1'}
    result = summarize([], [failed], {'doc'}, ('edit1',))
    for metric in ('M5_overflow_pages', 'M5_overflow_docs'):
        row = next(row for row in result if row['metric'] == metric)
        assert (row['num'], row['den']) == (0, 0)


def positioned(engine, baselines=None, lines=None, rects=None, images=None):
    """엔진 dict에 출력기의 위치 필드를 더한다. 비운 것은 쪽마다 빈 목록이다."""
    pages = len(engine["layout"])
    return engine | {"baselines": baselines or [[] for _ in range(pages)], "lines": lines or [[] for _ in range(pages)],
                     "rects": rects or [[] for _ in range(pages)], "images": images or [[] for _ in range(pages)]}


def shaped(pdf, lines=None, rects=None, images=None, shrink=1.0):
    """PDF dict에 추출기의 도형 필드를 더한다. 쪽 크기는 엔진 쪽 크기(pt)의 shrink배다(1이면 위치 배율이 1)."""
    for p, page in enumerate(pdf["layout"]):
        page.update(width=ENGINE_WIDTH * 0.75 * shrink, height=1122.51 * 0.75 * shrink,
                    lines=(lines or {}).get(p, []), rects=(rects or {}).get(p, []), images=(images or {}).get(p, []))
    return pdf


def m7(row):
    return (row["m7_05_num"], row["m7_1_num"], row["m7_2_num"], row["m7_den"], row["m7_matched"])


def test_glyph_position_same_and_shifted_baseline():
    pdf = shaped(pdf_doc([[pdf_run("가나다라", 100, 200)]]))
    engine = engine_doc([[engine_run("가나다라", 100 / 0.75, 190 / 0.75)]])
    assert m7(compare(pdf, positioned(engine, baselines=[[200 / 0.75]]))[0]) == (4, 4, 4, 4, 4)
    # 기준선이 0.6pt 아래: 0.5pt 문턱은 실패, 1pt는 통과.
    assert m7(compare(pdf, positioned(engine, baselines=[[200.6 / 0.75]]))[0]) == (0, 4, 4, 4, 4)
    # 엔진 기준선 수가 run 수와 다르면 M7을 비운다.
    assert compare(pdf, positioned(engine, baselines=[[]]))[0]["m7_den"] == ""


def test_glyph_position_page_shift_pdf_only_chars_and_inner_mismatch():
    # PDF 1쪽: 열 글자 줄(엔진은 9번째 글자가 다름) + 엔진에 없는 줄. 2쪽 줄은 엔진에서 1쪽으로 올라왔다.
    pdf = shaped(pdf_doc([[pdf_run("가나다라마바사아자차", 100, 200), pdf_run("사아", 100, 300)],
                          [pdf_run("라마바", 100, 200)]]))
    engine = engine_doc([[engine_run("가나다라마바사아카차", 100 / 0.75, 190 / 0.75),
                          engine_run("라마바", 100 / 0.75, 220 / 0.75)], []])
    row = compare(pdf, positioned(engine, baselines=[[200 / 0.75, 230 / 0.75], []]))[0]
    assert row["m3_num"] == 2
    # 분모 15 = 10 + 2(PDF에만 있음) + 3(다른 쪽으로 밀림). 짝은 첫 줄의 9글자(첫 불일치 뒤 '차'까지).
    assert m7(row) == (9, 9, 9, 15, 9)


def test_old_engine_output_leaves_position_metrics_blank():
    pdf = shaped(pdf_doc([[pdf_run("가나다", 100, 200)]]))
    engine = engine_doc([[engine_run("가나다", 100 / 0.75, 190 / 0.75)]])
    old, _ = compare(pdf, engine)
    new, _ = compare(pdf, positioned(engine, baselines=[[200 / 0.75]]))
    assert all(old[key] == "" for key in POSITION_KEYS)
    assert {k: v for k, v in old.items() if k not in POSITION_KEYS} == {k: v for k, v in new.items()
                                                                         if k not in POSITION_KEYS}
    # 레이어 트리가 실패한 쪽(null)이 있으면 M8·M9만 비운다.
    failed = compare(pdf, positioned(engine, baselines=[[200 / 0.75]]) | {"lines": [None], "images": [None]})[0]
    assert (failed["m7_den"], failed["m8_den"], failed["m9_den"]) == (3, "", "")


def px(*values):
    return [v / 0.75 for v in values]


def test_line_position_thickness_split_shift_and_engine_only():
    pdf = shaped(pdf_doc([[]]), lines={0: [
        [100, 300, 400, 300, 0.36], [100, 300, 400, 300, 0.36],  # 두 번 그린 가로선은 한 번으로 센다.
        [100, 300, 100, 500, 0.36],  # 세로선
        [0, 0, 50, 50, 1.0],  # 기울어진 선은 뺀다.
        [10, 10, 10.5, 10, 1.0],  # 1pt 미만은 뺀다.
    ]}, rects={0: [[100, 499, 300, 1], [100, 600, 300, 40]]})  # 얇은 채운 사각형은 가운데 선, 두꺼운 것은 뺀다.
    engine = positioned(engine_doc([[]]), lines=[[
        # 칸마다 나눈 가로선, 두께만 다르다.
        px(100, 300, 200, 300, 2), px(200, 300, 300, 300, 2), px(300, 300, 400, 300, 2),
        px(100.6, 300, 100.6, 500, 0.5),  # 0.6pt 밀린 세로선
        px(100, 499.5, 400, 499.5, 1),  # 채운 사각형과 같은 중심선
        px(100, 700, 150, 700, 1),  # 엔진에만 있는 선
    ]])
    row = compare(pdf, engine)[0]
    assert row["m8_den"] == pytest.approx(800)
    assert (row["m8_05_num"], row["m8_1_num"], row["m8_2_num"]) == pytest.approx((600, 800, 800))
    assert (row["m8_engine_only"], row["m8_engine_den"]) == pytest.approx((250, 850))


def test_image_position_edges_and_engine_only():
    pdf = shaped(pdf_doc([[]]), images={0: [[100, 100, 200, 100], [400, 100, 50, 50], [10, 10, 1, 50]]})
    engine = positioned(engine_doc([[]]), images=[[
        px(100.4, 100.4, 200, 100),  # 네 변 모두 0.4pt
        px(400.6, 100, 50, 50),  # 왼·오른 변 0.6pt
        px(10, 10, 1, 50),  # 2pt 미만은 양쪽에서 뺀다.
        px(500, 500, 30, 30),  # 엔진에만 있는 그림
    ]])
    row = compare(pdf, engine)[0]
    assert (row["m9_05_num"], row["m9_1_num"], row["m9_2_num"], row["m9_den"]) == (1, 2, 2, 2)
    assert (row["m9_engine_only"], row["m9_engine_den"]) == (1, 3)


def test_position_summary_skips_old_rows():
    pdf = shaped(pdf_doc([[pdf_run("가나다", 100, 200)]]))
    engine = engine_doc([[engine_run("가나다", 100 / 0.75, 190 / 0.75)]])
    new = compare(pdf, positioned(engine, baselines=[[200 / 0.75]]))[0] | {"mode": "open", "error": "", "doc": "a"}
    old = compare(pdf, engine)[0] | {"mode": "open", "error": "", "doc": "b"}
    result = {row["metric"]: (row["num"], row["den"]) for row in summarize([new, old], [], set(), ("open",))}
    assert result["M7_0.5pt"] == (3, 3)
    assert result["M7_matched_0.5pt"] == (3, 3)
    assert result["M7_type3_chars"] == (0, 3)
    assert result["M8_0.5pt"] == (0, 0) and result["M9_engine_only"] == (0, 0)
    assert result["M3_pdf_lines"] == (2, 2)  # 기존 지표는 두 행 모두 센다.


def test_position_scales_pdf_to_engine_page_size():
    # PDF 쪽 크기가 엔진의 SHRINK배이고 내용도 그만큼 줄여 그렸다: 축별 쪽 크기 배율로 맞추면 모두 일치한다.
    k = SHRINK
    pdf = shaped(pdf_doc([[pdf_run("가나다라", 100 * k, 400 * k, step=10 * k)]]), shrink=k,
                 lines={0: [[100 * k, 300 * k, 400 * k, 300 * k, 0.36]]}, images={0: [[100 * k, 500 * k, 200 * k, 100 * k]]})
    engine = positioned(engine_doc([[engine_run("가나다라", 100 / 0.75, 390 / 0.75)]]), baselines=[[400 / 0.75]],
                        lines=[[px(100, 300, 400, 300, 1)]], images=[[px(100, 500, 200, 100)]])
    row = compare(pdf, engine)[0]
    assert m7(row) == (4, 4, 4, 4, 4)
    assert (row["m8_05_num"], row["m8_den"]) == pytest.approx((300, 300))
    assert (row["m9_05_num"], row["m9_den"]) == (1, 1)


def test_gradient_stripes_become_fill_but_double_line_stays():
    stripes = [[100, 200 + 0.12 * i, 36.7, 0.1] for i in range(30)]  # 0.02pt 간격으로 맞닿아 높이 3.58pt 면이 된다.
    double = [[100, 400, 100, 0.5], [100, 400.8, 100, 0.5]]  # 간격 0.3pt: 합치지 않는다.
    pdf = shaped(pdf_doc([[]]), rects={0: stripes + double})
    engine = positioned(engine_doc([[]]), lines=[[px(100, 400.25, 200, 400.25, 0.5), px(100, 401.05, 200, 401.05, 0.5)]])
    row = compare(pdf, engine)[0]
    assert row["m8_den"] == pytest.approx(200)
    assert row["m8_05_num"] == pytest.approx(200)
    assert row["m8_fill_count"] == 1
    assert row["m8_fill_area"] == pytest.approx(36.7 * (0.12 * 29 + 0.1))
    assert row["m8_engine_fill_count"] == 0


def test_dashed_pieces_join_but_real_gaps_do_not():
    dashes = [[100 + i, 300, 100.5 + i, 300, 0.36] for i in range(100)]  # 0.5pt 조각, 간격 0.5pt
    pdf = shaped(pdf_doc([[]]), lines={0: dashes + [[300, 300, 350, 300, 0.36], [352, 300, 400, 300, 0.36],
                                                    [500, 300, 500.5, 300, 0.36]]})  # 실제 끊김 2pt, 외톨이 조각
    engine = positioned(engine_doc([[]]), lines=[[px(100, 300, 200, 300, 1), px(300, 300, 400, 300, 1)]])
    row = compare(pdf, engine)[0]
    # 점선은 100~199.5 한 선(99.5pt), 긴 선분 둘은 따로(50 + 48pt), 외톨이 0.5pt 조각은 뺀다.
    assert row["m8_den"] == pytest.approx(99.5 + 98)
    assert row["m8_05_num"] == pytest.approx(99.5 + 98)
    # 엔진 300~400 선 가운데 PDF 끊김 2pt에서 문턱 0.5pt만큼 양쪽을 덮고 남은 1pt만 엔진에만 있다.
    assert row["m8_engine_only"] == pytest.approx(1.0)


def test_image_tiles_merge_before_matching():
    tiles = [[406.2, 75.8 + 4.3 * i, 106.5, 4.3] for i in range(3)]
    pdf = shaped(pdf_doc([[]]), images={0: tiles})
    engine = positioned(engine_doc([[]]), images=[[px(406.3, 75.9, 106.5, 12.9)]])
    row = compare(pdf, engine)[0]
    assert (row["m9_05_num"], row["m9_den"], row["m9_merged"], row["m9_engine_only"]) == (1, 1, 2, 0)


def test_unmeasured_pairs_and_pages_are_counted():
    pdf = shaped(pdf_doc([[pdf_run("가나다", 100, 200)], []]))
    engine = positioned(engine_doc([[engine_run("가나다", 100 / 0.75, 190 / 0.75)], []]), baselines=[[], []],
                        lines=[[], None], images=[None, None])
    row = compare(pdf, engine)[0] | {"mode": "open", "error": "", "doc": "a"}
    assert (row["m7_den"], row["m7_skip_pages"], row["m8_skip_pages"], row["m9_skip_pages"]) == ("", 1, 1, 2)
    result = {r["metric"]: (r["num"], r["den"]) for r in summarize([row], [], set(), ("open",))}
    assert (result["M7_unmeasured"], result["M8_unmeasured"], result["M9_unmeasured"]) == ((1, 1), (1, 1), (1, 2))


def test_text_scale_uses_content_scale_only_to_classify():
    engine = engine_doc([[], [], [], []])
    pdf = pdf_doc([[], [], [], []])
    for page in pdf["layout"]:
        page.update(width=595.0, height=841.0)
    pdf["layout"][0]["content_scale"] = [0.12, 0.12]  # 줄이지 않은 쪽
    pdf["layout"][1]["content_scale"] = [0.119935, 0.11986]  # 쪽 크기에 맞춰 줄인 쪽
    pdf["layout"][2]["content_scale"] = None  # 그리기 연산 없음
    pdf["layout"][3]["content_scale"] = [0.5, 0.5]  # 한/글 단위가 아님
    ratio = (ENGINE_WIDTH * 0.75 / 595.0, 1122.51 * 0.75 / 841.0)
    assert text_scale(pdf, engine, 0) == (1.0, 1.0)
    for p in (1, 2, 3):
        assert text_scale(pdf, engine, p) == pytest.approx(ratio)
    # 선·그림은 쪽마다 쪽 크기 비율이다(줄이지 않은 쪽도).
    for p in range(4):
        assert page_scale(pdf, engine, p) == pytest.approx(ratio)


def test_unshrunk_page_keeps_glyphs_but_scales_lines_and_images():
    # 줄이지 않은 쪽(0.12): 글자는 배율 1로, 선·그림은 쪽 크기 비율로 엔진과 같아진다.
    pdf = shaped(pdf_doc([[pdf_run("가나다라", 100, 400)]]), shrink=SHRINK,
                 lines={0: [[100 * SHRINK, 300 * SHRINK, 400 * SHRINK, 300 * SHRINK, 0.36]]},
                 images={0: [[100 * SHRINK, 500 * SHRINK, 200 * SHRINK, 100 * SHRINK]]})
    pdf["layout"][0]["content_scale"] = [0.12, 0.12]
    engine = positioned(engine_doc([[engine_run("가나다라", 100 / 0.75, 390 / 0.75)]]), baselines=[[400 / 0.75]],
                        lines=[[px(100, 300, 400, 300, 1)]], images=[[px(100, 500, 200, 100)]])
    row = compare(pdf, engine)[0]
    assert m7(row) == (4, 4, 4, 4, 4)
    assert (row["m8_05_num"], row["m8_den"]) == pytest.approx((300, 300))
    assert (row["m9_05_num"], row["m9_den"]) == (1, 1)


def test_glyph_scale_follows_run_cs_and_old_output_uses_page_scale():
    # 줄인 쪽(첫 BT 0.119869)에서 둘째 run만 0.12로 그린 경우: 첫 run은 쪽 크기 비율, 둘째 run은 배율 1이어야 맞다.
    pdf = shaped(pdf_doc([[pdf_run("가나다라", 100 * SHRINK, 200 * SHRINK, step=10 * SHRINK) | {"cs": [0.119869] * 2},
                           pdf_run("마바사아", 100, 600) | {"cs": [0.12, 0.12]}]]), shrink=SHRINK)
    pdf["layout"][0]["content_scale"] = [0.119869, 0.119869]
    engine = positioned(engine_doc([[engine_run("가나다라", 100 / 0.75, 190 / 0.75),
                                     engine_run("마바사아", 100 / 0.75, 590 / 0.75)]]),
                        baselines=[[200 / 0.75, 600 / 0.75]])
    assert m7(compare(pdf, engine)[0]) == (8, 8, 8, 8, 8)
    # 옛 추출 결과(run에 cs 없음)는 쪽 content_scale로 정한다: 둘째 run에도 1/SHRINK를 곱해 어긋난다.
    for run in pdf["layout"][0]["runs"]:
        del run["cs"]
    assert m7(compare(pdf, engine)[0]) == (4, 4, 4, 8, 8)
    # cs가 페이지 값보다 앞선다: 줄이지 않은 쪽이라도 run이 줄인 배율이면 쪽 크기 비율이다.
    pdf["layout"][0]["content_scale"] = [0.12, 0.12]
    ratio = (1 / SHRINK, 1 / SHRINK)
    assert glyph_scale(pdf, engine, 0, [0.119869, 0.119869]) == pytest.approx(ratio)
    assert glyph_scale(pdf, engine, 0, None) == text_scale(pdf, engine, 0) == (1.0, 1.0)
    assert glyph_scale(pdf, engine, 0, [0.12, 0.12]) == (1.0, 1.0)


def test_baseline_grouping_tolerates_float_error_at_rule_boundary():
    # 기준선 차가 규칙 경계(0.3em)와 같으면 한 줄이다. 좌표 변환 왕복에서 생기는 1e-12대 오차가 판정을 뒤집지 않아야 한다.
    char = lambda x: ("가", x, 10.0, "F", False, 0.0)
    lines = baseline_lines([(100.0, 10.0, [char(0.0)]), (103.0 + 1e-12, 10.0, [char(10.0)])])
    assert len(lines) == 1
    # 가로 간격도 경계(3.0em)와 같으면 한 줄로 남는다.
    lines = baseline_lines([(100.0, 10.0, [char(0.0), char(30.0 + 1e-12)])])
    assert len(lines) == 1


def m7g(row):
    return (row["m7g_05_num"], row["m7g_1_num"], row["m7g_2_num"], row["m7_den"])


def test_glyph_free_one_to_one_steals_nearest_and_caps_at_2pt():
    # 같은 글자 둘: PDF x 100·101, 엔진 x 100.6·102.5(같은 기준선). 줄 짝 M7은 순서대로 0.6·1.5로 짝짓는다.
    # 글자 단위는 가장 가까운 쌍(PDF 101 - 엔진 100.6, 0.4)을 먼저 배정해 PDF 100의 가장 가까운 이웃을 빼앗는다.
    # PDF 100에 남은 엔진 102.5는 2.5 > 2pt라 후보가 아니어서 짝이 없다.
    pdf = shaped(pdf_doc([[{"font": "HCRBatang", "size": 10.0, "y": 200, "x": [100.0, 101.0], "text": "가가"}]]))
    engine = engine_doc([[engine_run("가가", 100.6 / 0.75, 190 / 0.75) | {"charX": [0.0, 1.9 / 0.75]}]])
    row = compare(pdf, positioned(engine, baselines=[[200 / 0.75]]))[0]
    assert m7(row) == (0, 1, 2, 2, 2)
    # 2pt 통과도 같은 한 배정에서 센다. 문턱마다 따로 짝지었다면 2pt에서는 둘 다(0.6, 1.5) 통과했을 것이다.
    assert m7g(row) == (1, 1, 1, 2)


@pytest.mark.parametrize("dy, want", [(0.0, (4, 4, 4)), (0.6, (0, 4, 4)), (1.9, (0, 0, 4)), (2.1, (0, 0, 0))])
def test_glyph_free_limits_are_nested(dy, want):
    pdf = shaped(pdf_doc([[pdf_run("가나다라", 100, 200)]]))
    engine = engine_doc([[engine_run("가나다라", 100 / 0.75, 190 / 0.75)]])
    row = compare(pdf, positioned(engine, baselines=[[(200 + dy) / 0.75]]))[0]
    assert m7g(row) == want + (4,)


def test_glyph_free_same_page_only_and_type3_excluded():
    # 다른 쪽으로 밀린 줄은 위치가 같아도 짝이 없다. Type3 PDF 글자는 분모와 짝에서 모두 빠진다.
    pdf = shaped(pdf_doc([[pdf_run("가나", 100, 200), pdf_run("다", 100, 300, font="Type3")], [pdf_run("라마", 100, 200)]]))
    engine = engine_doc([[engine_run("가나", 100 / 0.75, 190 / 0.75), engine_run("다", 100 / 0.75, 290 / 0.75)],
                         [engine_run("바사", 100 / 0.75, 190 / 0.75)]])
    row = compare(pdf, positioned(engine, baselines=[[200 / 0.75, 300 / 0.75], [200 / 0.75]]))[0]
    assert m7g(row) == (2, 2, 2, 4)


def test_engine_crash_stays_in_denominator_instead_of_raising_score(tmp_path):
    pdf_dir, eng_dir = tmp_path / "pdf", tmp_path / "eng"
    pdf_dir.mkdir(), eng_dir.mkdir()
    pdf = shaped(pdf_doc([[pdf_run("가나다라", 100, 200)]]))
    good_eng = positioned(engine_doc([[engine_run("가나다라", 100 / 0.75, 190 / 0.75)]]), baselines=[[200 / 0.75]])
    for name in ("p1", "p2"):
        (pdf_dir / f"{name}.json").write_text(json.dumps(pdf), encoding="utf-8")
    (eng_dir / "d1.open.json").write_text(json.dumps(good_eng), encoding="utf-8")
    r1 = process(("d1", "p1", eng_dir, pdf_dir, {"open": {"error": "", "overflow_pages": 0}}, "", ("open",)))[0][0]
    r2 = process(("d2", "p2", eng_dir, pdf_dir, {"open": {"error": "panic", "overflow_pages": 0}}, "", ("open",)))[0][0]
    assert r2["error"] == "engine_error" and r2["m7_den"] == 4
    summary = {r["metric"]: (r["num"], r["den"]) for r in summarize([r1, r2], [], {"d1", "d2"}, ("open",))}
    assert summary["M1_pages"] == (1, 2)
    assert summary["M7g_0.5pt"] == (4, 8)
