import copy

from tools.hancom_glyphwidth import W_LIMITS, fake_engine, measure

HANCOM_PT = (595.0, 841.0)  # 한/글 PDF A4 mediabox


def run(text, x0, y, size=12.0, font="HCRBatang", w0=1000.0, marks=(0,), tj=0.0, hx=0.12):
    """v4 PDF run. x0·전진을 hx의 정수배로 두면 1/600in 격자에 놓인다(12pt 전각 = 100단위)."""
    fs = size / hx
    xs, x = [], x0
    for i in range(len(text)):
        xs.append(round(x, 3))
        x += (w0 * 0.001 - tj / 1000) * fs * hx
    return {"font": font, "size": size, "y": y, "x": xs, "text": text, "cs": [hx, hx],
            "fs": fs, "ws": 0.001, "w0": w0, "tc": 0.0, "tw": 0.0, "tz": 100.0, "hx": hx, "tj": tj,
            "set": list(marks)}


def doc(pages):
    return {"pages": len(pages), "layout": [{"width": HANCOM_PT[0], "height": HANCOM_PT[1], "runs": runs,
                                             "content_scale": [0.12, 0.12], "lines": [], "rects": [], "images": []}
                                            for runs in pages]}


def simple_doc():
    # 둘째 run은 반각(w0=500) 6pt 걸음, 셋째 run은 첫 글자 뒤 글자 하나가 위치를 새로 받는다(set).
    third = run("다음쪽", 120.0, 100.0)
    third["set"] = [0, 2]
    return doc([[run("가나다라마", 120.0, 100.0), run("Latin", 120.0, 130.0, w0=500.0)], [third]])


def test_fake_engine_is_exact():
    stats, fonts, error = measure(simple_doc(), *fake_engine(simple_doc()))
    assert error == "" and stats["glyphs"] == 13 and stats["w_den"] == 13
    assert [stats[f"w_{n}"] for n in range(len(W_LIMITS))] == [13, 13, 13]
    # 이웃 쌍: 4 + 4 + 2. 셋째 쪽 2번 글자는 set 층.
    assert stats["s_adv_den"] == 9 and stats["s_set_den"] == 1 and stats["s_space_den"] == 0
    assert all(stats[f"s_{layer}_{n}"] == stats[f"s_{layer}_den"] for layer in ("adv", "set") for n in range(4))
    assert stats["grid_pdf_num"] == stats["grid_pdf_den"] == 13 and stats["size_num"] == stats["size_den"] == 13
    assert stats["nominal_num"] == stats["nominal_den"] == 9  # set 글자 쌍은 빼고 센다
    assert sum(v[0] for v in fonts.values()) == 13


def test_inject_fails_exactly_that_glyph():
    pdf = simple_doc()
    target = ("HCRBatang", ord("다"))  # 첫 쪽 1자 + 셋째 run(다음쪽) 1자
    stats, _, _ = measure(pdf, *fake_engine(pdf, target))
    assert [stats[f"w_{n}"] for n in range(len(W_LIMITS))] == [11, 11, 13]
    assert stats["s_adv_0"] == 9  # 걸음(charX)은 건드리지 않는다


def test_wrong_width_and_step_are_measured():
    pdf = simple_doc()
    engine, natural = fake_engine(pdf)
    natural[0][1] = [w * 1.05 for w in natural[0][1]]  # Latin 반각 6pt → 6.3pt = 0.025em 차이
    engine["layout"][0]["runs"][0]["charX"][2] += 0.3 / 0.75  # '다'를 0.3pt 밀면 걸음 둘이 0.3pt씩 어긋남
    stats, fonts, _ = measure(pdf, engine, natural)
    assert [stats[f"w_{n}"] for n in range(len(W_LIMITS))] == [8, 8, 13]
    # 0.12pt 한도는 2쌍 실패, 0.5pt는 통과. 0.3pt = 0.025em이라 0.01em 실패, 0.05em 통과.
    assert [stats[f"s_adv_{n}"] for n in range(4)] == [7, 9, 7, 9]
    latin = [v for (pf, ef, cp), v in fonts.items() if cp == ord("L")]
    assert latin and abs(latin[0][4] - 0.025) < 1e-9


def test_space_layer_display_and_natural_problems():
    pdf = doc([[run("가나", 120.0, 100.0)]])
    engine, natural = fake_engine(pdf)
    erun = engine["layout"][0]["runs"][0]
    # 엔진은 '가 나'(가운데 공백), PDF는 공백을 그리지 않는다.
    erun["text"] = "가 나"
    erun["charX"] = [erun["charX"][0], erun["charX"][0] + 8.0, erun["charX"][1]]
    natural[0][0] = [natural[0][0][0], 3.0, natural[0][0][1]]
    stats, _, _ = measure(pdf, engine, natural)
    assert stats["s_space_den"] == 1 and stats["s_space_0"] == 1 and stats["s_adv_den"] == 0
    # natural 글자 수가 맞지 않으면 잴 수 없음으로 센다.
    short = copy.deepcopy(natural)
    short[0][0] = short[0][0][:2]
    stats, _, _ = measure(pdf, engine, short)
    assert stats["u_natural_mismatch"] == 2 and stats["w_den"] == 0
    stats, _, _ = measure(pdf, engine, [None])
    assert stats["u_natural_null"] == 2
    erun["displayText"] = erun["text"]
    stats, _, _ = measure(pdf, engine, natural)
    assert stats["u_display"] == 2


def test_off_grid_pdf_and_unmatched():
    pdf = doc([[run("가나", 120.05, 100.0)]])
    engine, natural = fake_engine(pdf)
    stats, _, _ = measure(pdf, engine, natural)
    assert stats["grid_pdf_num"] == 0 and stats["grid_pdf_den"] == 2
    engine["layout"][0]["runs"][0]["x"] += 3.0 / 0.75  # 2pt 상한 밖이면 짝이 없다
    stats, _, _ = measure(pdf, engine, natural)
    assert stats["u_unmatched"] == 2 and stats["w_den"] == 0
