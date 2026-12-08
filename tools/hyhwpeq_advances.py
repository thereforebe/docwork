"""HyhwpEQ(한글 2022 수식 글꼴)의 cmap 전진폭을 rhwp 수식 모듈용 Rust 표로 쓴다.

한글 2022는 `hp:equation@font="HYhwpEQ"` 수식을 HyhwpEQ 글리프로 그린다(검증 문서 5.53, 요청 R1).
편집기 수식 레이아웃이 같은 글리프 폭을 쓰도록 cmap 전체의 (코드, 전진폭/1024) 쌍을 뽑는다.
글꼴 파일은 읽기만 하고 결과에는 숫자 폭만 남는다.

사용: .venv/bin/python tools/hyhwpeq_advances.py apps/macos/static/hancom-fonts/HYHWPEQ.woff2 > 표.rs
결과는 `editor/patches/wasm/rhwp-hancom-equation.patch`의 `src/renderer/equation/hyhwpeq.rs` ADVANCES에 넣는다.
"""
import hashlib
import sys

from fontTools.ttLib import TTFont


def main(path: str) -> None:
    font = TTFont(path)
    if font["head"].unitsPerEm != 1024:
        raise SystemExit(f"unitsPerEm {font['head'].unitsPerEm}: 1024가 아님")
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    digest = hashlib.sha256(open(path, "rb").read()).hexdigest()[:16]
    items = sorted((code, hmtx[glyph][0]) for code, glyph in cmap.items())
    print(f"// tools/hyhwpeq_advances.py 생성(HYHWPEQ.woff2 sha256 {digest}…, cmap {len(items)}개, 단위 1/1024em).")
    print("static ADVANCES: &[(u32, u16)] = &[")
    for i in range(0, len(items), 8):
        print("    " + " ".join(f"(0x{c:04X}, {a})," for c, a in items[i:i + 8]))
    print("];")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(sys.argv[1])
