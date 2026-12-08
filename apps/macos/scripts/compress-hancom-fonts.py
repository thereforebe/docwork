#!/usr/bin/env python3
"""수집한 한컴 TTF를 새 폴더의 WOFF2로 압축한다. fonttools[woff]가 필요하다.

사용: python compress-hancom-fonts.py <원본 폴더> <존재하지 않는 출력 폴더>
원본은 보존하며 TTC와 30MiB를 넘는 TTF는 그대로 복사한다. 저장·전송 크기만 줄어들고,
CanvasKit이 해제한 글꼴의 상주 메모리는 줄어들지 않는다.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
import hashlib
import json
from pathlib import Path
import shutil
from urllib.parse import quote

from fontTools.ttLib import TTFont

# CanvasKit의 FreeType은 풀었을 때 30MiB(WOFF2_DEFAULT_MAX_SIZE)를 넘는 WOFF2를 열지 않는다(HBATANG.TTF 32.4MB, 검증 문서 5.28).
WOFF2_MAX_SFNT = 30 * 1024 * 1024


def verify(source, compressed):
    with TTFont(source, recalcTimestamp=False) as original, TTFont(compressed) as restored:
        assert original.getGlyphOrder() == restored.getGlyphOrder(), f"{source.name}: glyph order"
        assert original.getBestCmap() == restored.getBestCmap(), f"{source.name}: cmap"
        assert original["hmtx"].metrics == restored["hmtx"].metrics, f"{source.name}: hmtx"
        assert original["head"].unitsPerEm == restored["head"].unitsPerEm, f"{source.name}: UPM"
        for tag in ("cmap", "name", "hhea", "OS/2", "vhea", "vmtx"):
            if tag in original:
                assert original.getTableData(tag) == restored.getTableData(tag), f"{source.name}: {tag}"


def _convert_file(job):
    src, dest = job
    if dest.suffix == ".woff2":
        with TTFont(src, recalcTimestamp=False) as font:
            font.flavor = "woff2"
            font.save(dest)
        verify(src, dest)
    else:
        shutil.copyfile(src, dest)
    before, after = src.stat().st_size, dest.stat().st_size
    print(f"{src.name}: {before:,} → {after:,} 바이트", flush=True)
    return before, after


def _write_catalog(manifest, files, after, output):
    css = []
    for face in manifest["faces"]:
        face["file"] = files[face["file"]]
        if face["faceIndex"] != 0:
            continue
        fmt = "woff2" if face["file"].endswith(".woff2") else "truetype"
        url = json.dumps(quote(face["file"], safe="-_.!~*'()"))
        for alias in face["aliases"]:
            family = json.dumps(alias, ensure_ascii=False)
            css.append(f'@font-face{{font-family:{family};src:url({url}) format("{fmt}");'
                       f'font-weight:{face["weight"]};font-style:{face["slant"]};font-display:block}}')
    face_json = json.dumps(manifest["faces"], ensure_ascii=False, separators=(",", ":"))
    digest = hashlib.sha256(face_json.encode()).hexdigest()[:8]
    manifest["revision"] = f'hancom-{len(manifest["faces"])}-{after}-{digest}'
    (output / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    (output / "fonts.css").write_text("\n".join(css) + "\n", encoding="utf-8")


def compress(source, output):
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    files = dict.fromkeys(face["file"] for face in manifest["faces"])
    if not files:
        raise ValueError("글꼴 목록이 비어 있습니다")
    for name in files:
        if Path(name).name != name or "\\" in name or Path(name).suffix.lower() not in (".ttf", ".ttc"):
            raise ValueError(f"지원하지 않는 글꼴 파일 이름: {name}")
        woff2 = Path(name).suffix.lower() == ".ttf" and (source / name).stat().st_size <= WOFF2_MAX_SFNT
        files[name] = Path(name).with_suffix(".woff2").name if woff2 else name
    if len({name.casefold() for name in files.values()}) != len(files):
        raise ValueError("출력 글꼴 파일 이름이 겹칩니다")
    output.mkdir()  # 기존 폴더·심볼릭 링크가 있으면 덮어쓰지 않는다.
    before = after = 0
    jobs = ((source / name, output / target) for name, target in files.items())
    with ProcessPoolExecutor(max_workers=2) as pool:
        for original_size, compressed_size in pool.map(_convert_file, jobs):
            before += original_size
            after += compressed_size
    _write_catalog(manifest, files, after, output)
    print(f"검증 완료: {len(files)}개 파일, {before:,} → {after:,} 바이트 ({100 * (1 - after / before):.1f}% 감소)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    compress(args.source, args.output)
