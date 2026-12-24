#!/bin/sh
# P1 E1 엔진 출력기 실행: 쌍 manifest에서 한 등급의 문서를 doc_sha256 기준으로 중복 없이 골라
# 측정 트리에서 tools/hancom_layout_probe.rs를 Docker로 돌린다(열기·재조판·한 문단 넣고 지우기·전체 넣고 지우기 네 경로).
# 사용: sh tools/hancom_layout_probe.sh [쌍 폴더] [출력 폴더] [등급]
#   기본값: input/public-pairs/rhwp-upstream, output/hancom-fidelity/p1/engine, A
#   측정 트리: 환경변수 PROBE_TREE(기본 output/rhwp-upstream-20261112/next), 스레드: PROBE_JOBS(기본 6)
#   목록: PROBE_LIST_FILE(`<id>\t/pairs/<문서>` 줄, 주면 manifest 등급 고르기 대신 씀), 경로: PROBE_MODES(예: reflow)
#   부르는 쪽의 RHWP_* 환경 변수(진단 출력 등)는 컨테이너에 그대로 넘긴다. 단위마다 docker 실행·하네스 사본을 따로 만들지 않는다.
# 결과: <출력 폴더>/<id>.<open|reflow|edit1|edit>.json, <id>.segs.json(저장·재조판 줄 정보, 문단 경로, 글자 자연 폭; 형식은 정본 머리 주석), summary.tsv. id는 doc_sha256 앞 16자. 빌드·실행 로그는 표준 출력(예: > output/hancom-fidelity/p1/engine-run.log 2>&1).
set -eu
R=$(cd "$(dirname "$0")/.." && pwd)
PAIRS=$(cd "${1:-$R/input/public-pairs/rhwp-upstream}" && pwd)
OUT=${2:-$R/output/hancom-fidelity/p1/engine}
GRADE=${3:-A}
TREE=$(cd "${PROBE_TREE:-$R/output/rhwp-upstream-20261112/next}" && pwd)
# 아래에서 목록과 트리를 고치므로, 도는 실행이 있으면 여기서 멈춘다(engine_test.py의 CONTAINER).
if docker container inspect dw-engine-test > /dev/null 2>&1; then echo "다른 엔진 시험이 돌고 있다(dw-engine-test). 끝난 뒤 다시 돌린다" >&2; exit 1; fi
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)

# 목록: manifest 열 1=doc, 3=doc_sha256, 13=grade. 같은 문서는 처음 행만 쓴다.
if [ -n "${PROBE_LIST_FILE:-}" ]; then [ "$PROBE_LIST_FILE" -ef "$OUT/list.tsv" ] || cp "$PROBE_LIST_FILE" "$OUT/list.tsv"; else
awk -F'\t' -v g="$GRADE" 'NR > 1 && $13 == g && !seen[$3]++ { print substr($3, 1, 16) "\t/pairs/" $1 }' \
  "$PAIRS/manifest.tsv" > "$OUT/list.tsv"
fi
# 앞 실행의 중간 기록은 이름을 바꿔 둔다(새 실행이 이어 붙지 않게).
[ -f "$OUT/summary.tsv.part" ] && mv "$OUT/summary.tsv.part" "$OUT/summary.tsv.part.$(date +%Y%m%d%H%M%S)"

mkdir -p "$TREE/tests/cases"
cp "$R/tools/hancom_layout_probe.rs" "$TREE/tests/cases/hancom_layout_probe.rs"

python3 "$R/tools/engine_test.py" "$TREE" -v "$PAIRS:/pairs:ro" -v "$OUT:/out" \
  -e PROBE_LIST=/out/list.tsv -e PROBE_OUT=/out -e PROBE_JOBS="${PROBE_JOBS:-6}" -e PROBE_MODES="${PROBE_MODES:-}" \
  -- --test hancom_layout_probe -- --nocapture 2>&1

# 문서 × 경로만큼 줄이 있고 하나라도 읽혔는지 본다. 시험이 통과해도 잰 것이 없으면 실패다(빈 목록, 잘못된 폴더, 빈 경로 이름).
awk -F'\t' -v modes="${PROBE_MODES:-open,reflow,edit1,edit}" '
  NR == FNR { if (NF > 1) docs++; next }
  FNR > 1 { rows++; if ($NF == "") ok++ }
  END {
    want = docs * split(modes, m, ",")
    printf "done: %d rows (%d measured, want %d)\n", rows, ok, want
    if (!want || rows != want || !ok) { print "잰 결과가 목록과 맞지 않는다: list.tsv·쌍 폴더·PROBE_MODES를 확인한다"; exit 1 }
  }' "$OUT/list.tsv" "$OUT/summary.tsv"
