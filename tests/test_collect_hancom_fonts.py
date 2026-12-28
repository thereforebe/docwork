"""collect-hancom-fonts.mjs의 폴더 순서와 이름 규칙을 합성 글꼴로 확인한다.

Windows 경로 문자열을 현재 폴더 아래 이름으로 흉내 내므로 Windows에서는 돌리지 않는다(실제 C:\\에 쓰게 됨).
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

pytest.importorskip("fontTools")
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

SCRIPTS = Path(__file__).resolve().parents[1] / "apps/macos/scripts"
HNC = "C:\\Program Files (x86)\\HNC\\Office 2022\\HOffice120\\Shared\\TTF"


def font(path, family, ko=None, weight=400, italic=False):
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder([".notdef", "A"])
    fb.setupCharacterMap({65: "A"})
    pen = TTGlyphPen(None)
    pen.moveTo((0, 0)), pen.lineTo((0, 10)), pen.lineTo((10, 0)), pen.closePath()
    glyph = pen.glyph()
    fb.setupGlyf({".notdef": glyph, "A": glyph})
    fb.setupHorizontalMetrics({".notdef": (500, 0), "A": (500, 0)})
    fb.setupHorizontalHeader()
    style = "Italic" if italic else "Regular"
    fb.setupNameTable({"familyName": family, "styleName": style, "psName": f"P{abs(hash(path)) % 10**8}-{style}",
                       "fullName": f"{family} {style}"})
    if ko:
        fb.font["name"].setName(ko, 1, 3, 1, 0x412)
    fb.setupOS2(usWeightClass=weight, fsSelection=0x01 if italic else 0x40)
    fb.setupPost()
    fb.font["head"].macStyle = 2 if italic else 0
    path.parent.mkdir(parents=True, exist_ok=True)
    fb.save(path)


@pytest.mark.skipif(sys.platform == "win32", reason="실제 C:\\에 쓰게 된다")
@pytest.mark.skipif(not shutil.which("node"), reason="node가 없다")
def test_folder_order_and_names(tmp_path):
    app = tmp_path / "apps" / "macos" / "scripts"
    app.mkdir(parents=True)
    for name in ("collect-hancom-fonts.mjs", "font-meta.mjs"):
        shutil.copy(SCRIPTS / name, app / name)
    run = tmp_path / "run"
    win, hwp, all_, hft = run / "C:\\Windows\\Fonts", run / f"{HNC}\\Hwp", run / f"{HNC}\\All", run / "hft"
    font(win / "HANBatang.ttf", "HCR Batang", "함초롬바탕")
    font(win / "HANBatangB.ttf", "HCR Batang", "함초롬바탕", 700)
    font(win / "HANDotum.ttf", "HCR Dotum", "함초롬돋움")
    font(win / "HMFMOLD.TTF", "휴먼옛체")
    font(hwp / "HMKMG.TTF", "휴먼고딕")
    font(hwp / "HMKMOLD.TTF", "휴먼옛체")
    font(all_ / "HBATANG.TTF", "Haansoft Batang", "한컴바탕")
    font(hft / "HFT-HMKMG.ttf", "휴먼고딕")
    font(hft / "HFT-HMKOLD.ttf", "휴먼옛체", weight=700)
    font(hft / "HFT-HMKBA.ttf", "굵은안상수체", weight=700)
    font(hft / "HFT-HMETR.ttf", "HCI Tulip")
    font(hft / "HFT-HMETRI.ttf", "HCI Tulip", italic=True)
    subprocess.run(["node", str(app / "collect-hancom-fonts.mjs"), "--hft", "hft", "C:\\Windows\\Fonts",
                    f"{HNC}\\Hwp", f"{HNC}\\All"], cwd=run, env={**os.environ, "HOME": str(tmp_path / "home")},
                   check=True, capture_output=True)
    faces = {f["file"]: f["aliases"] for f in json.loads((tmp_path / "local/hancom-fonts/manifest.json").read_text())["faces"]}

    assert set(faces) == {"HANBatang.ttf", "HANBatangB.ttf", "HANDotum.ttf", "HMFMOLD.TTF", "HMKMG.TTF", "HBATANG.TTF",
                          "HFT-HMKBA.ttf", "HFT-HMETR.ttf", "HFT-HMETRI.ttf"}, sorted(faces)
    assert "한컴바탕" in faces["HBATANG.TTF"] and "한컴바탕" not in faces["HANBatang.ttf"], faces  # 실제 글꼴이 이름을 가짐
    assert "새바탕" in faces["HANBatangB.ttf"] and "한컴돋움" in faces["HANDotum.ttf"], faces  # HDOTUM 없으면 함초롬 유지


@pytest.mark.skipif(sys.platform == "win32", reason="실제 C:\\에 쓰게 된다")
@pytest.mark.skipif(not shutil.which("node"), reason="node가 없다")
def test_missing_dir_keeps_previous_bundle_and_hft_hmksm_and_zero_weight(tmp_path):
    app = tmp_path / "apps" / "macos" / "scripts"
    app.mkdir(parents=True)
    for name in ("collect-hancom-fonts.mjs", "font-meta.mjs"):
        shutil.copy(SCRIPTS / name, app / name)
    out = tmp_path / "local" / "hancom-fonts"
    out.mkdir(parents=True)
    (out / "keep.txt").write_text("existing", encoding="utf-8")
    env = {**os.environ, "HOME": str(tmp_path / "home")}
    bad = subprocess.run(["node", str(app / "collect-hancom-fonts.mjs"), str(tmp_path / "no-such-dir")],
                         cwd=tmp_path, env=env, capture_output=True)
    assert bad.returncode != 0
    assert (out / "keep.txt").read_text(encoding="utf-8") == "existing"

    hft = tmp_path / "hft"
    font(hft / "HFT-HMKSM.ttf", "휴먼명조", weight=0)
    subprocess.run(["node", str(app / "collect-hancom-fonts.mjs"), "--hft", str(hft)],
                   cwd=tmp_path, env=env, check=True, capture_output=True)
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    by_file = {f["file"]: f for f in manifest["faces"]}
    assert "HFT-HMKSM.ttf" in by_file
    assert by_file["HFT-HMKSM.ttf"]["weight"] == 400

    extra = tmp_path / "extra"
    font(extra / "HMKSM-Hancom.ttf", "HMKSM")
    subprocess.run(["node", str(app / "collect-hancom-fonts.mjs"), "--hft", str(hft), "--extra", str(extra)],
                   cwd=tmp_path, env=env, check=True, capture_output=True)
    by_file2 = {f["file"]: f for f in json.loads((out / "manifest.json").read_text(encoding="utf-8"))["faces"]}
    assert "HMKSM-Hancom.ttf" in by_file2 and "휴먼명조" in by_file2["HMKSM-Hancom.ttf"]["aliases"]
    assert "HFT-HMKSM.ttf" not in by_file2
