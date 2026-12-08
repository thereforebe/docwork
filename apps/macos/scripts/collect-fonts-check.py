#!/usr/bin/env python3
"""collect-hancom-fonts.mjs의 폴더 순서·이름 규칙을 합성 글꼴로 확인한다(Mac·Linux 전용, fonttools 필요).

사용: ~/docwork/.venv/bin/python scripts/collect-fonts-check.py
Windows 경로 문자열을 현재 폴더 아래 이름으로 흉내 내므로 Windows에서는 실행하지 않는다(실제 C:\\에 쓰게 됨).
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

if os.name == "nt":
    sys.exit("Windows에서는 실행하지 않는다")

SCRIPTS = Path(__file__).resolve().parent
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


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    app = root / "apps" / "macos" / "scripts"
    app.mkdir(parents=True)
    for name in ("collect-hancom-fonts.mjs", "font-meta.mjs"):
        shutil.copy(SCRIPTS / name, app / name)
    run = root / "run"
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
                    f"{HNC}\\Hwp", f"{HNC}\\All"], cwd=run, env={**os.environ, "HOME": str(root / "home")},
                   check=True, capture_output=True)
    faces = {f["file"]: f["aliases"] for f in json.loads((root / "local/hancom-fonts/manifest.json").read_text())["faces"]}

assert set(faces) == {"HANBatang.ttf", "HANBatangB.ttf", "HANDotum.ttf", "HMFMOLD.TTF", "HMKMG.TTF", "HBATANG.TTF",
                      "HFT-HMKBA.ttf", "HFT-HMETR.ttf", "HFT-HMETRI.ttf"}, sorted(faces)
assert "한컴바탕" in faces["HBATANG.TTF"] and "한컴바탕" not in faces["HANBatang.ttf"], faces  # 실제 글꼴이 이름을 가짐
assert "새바탕" in faces["HANBatangB.ttf"] and "한컴돋움" in faces["HANDotum.ttf"], faces  # HDOTUM 없으면 함초롬 유지
print(f"collect-fonts-check: {len(faces)}개 face 통과")
