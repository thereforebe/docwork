# 공통 문서 편집기

NAS·macOS·iPad는 `upstream.lock.json`의 rhwp 커밋과 같은 순서의 패치를 사용한다. Rust·SDK·Studio 원본은 빌드 컨테이너에서만 패치한다. 생성물을 직접 수정하지 않는다.

## 빌드와 준비

저장소 루트에서 실행한다. Docker Desktop과 Node.js 24.21.0이 필요하다.

```bash
npm run editor:nas
npm run editor:native
npm run prepare:native
node editor/cli.mjs check-native
npm ci --prefix apps/macos
npm start --prefix apps/macos
```

두 빌드 모두 Studio 패치 뒤 `upstream.lock.json`의 `studioTests`(현재 Studio `tests/*.test.ts`와 SDK `../npm/editor/tests/*.test.mjs` 전체)를 실행하고, 실패하면 자원을 만들지 않는다. SDK 원본 시험의 기대값은 SDK 패치(`patches/sdk/`)가 docwork capability 목록만 고친다. 원본 업그레이드 가드(뮤테이션 원장·라우팅 헬퍼 등)도 여기서 걸리므로 의도된 변경이면 그 기능 패치에서 시험 기대값을 근거와 함께 고친다. `pkg-node`가 필요한 Studio 2건(`pending-char-shape`·`mixed-char-format`)은 이 단계에서 건너뛰고 Docker `studio-node-tests` 단계가 `node-wasm` 단계의 Node용 WASM으로 실제로 실행한다. 원본 checkout은 표본 폴더를 받지 않고 시험이 읽는 표본 7개(`samples/hml/aligns.hml`과 Vite 표본 서빙 시험의 6개)만 받는다. 새 시험이 다른 표본을 읽으면 `pipeline.mjs`의 sparse 목록에 더한다. lock을 고치면 WASM 단계 캐시가 무효화되므로 시험 목록은 glob으로 둔다.

Rust 패치는 `rhwp-source` 단계(`pipeline.mjs patch-wasm`)에서 적용하고, WASM 빌드(`editor-toolchain`)와 Rust 시험(`rust-lib-tests`·`rust-tests`)이 그 단계에서 갈라진다. Node용 WASM(`node-wasm`, `studio-node-tests`가 씀)은 `editor-toolchain`에서 갈라져 Studio 패치만 바뀐 빌드에서는 다시 컴파일하지 않는다. Rust 단계(`editor-toolchain`·`node-wasm`·`rust-lib-tests`·`rust-tests`·`rust-lint`)는 cargo 내려받기와 `target`을 BuildKit 캐시 마운트(`docwork-cargo-*`, `docwork-rhwp-target`, `sharing=locked`)에 둔다. 패치가 바뀌어도 의존 크레이트는 다시 컴파일하지 않는다(GitHub 호스트 실행기는 마운트가 매번 비어 처음부터 컴파일한다). 캐시는 이미지 층에 남지 않고 산출물 검사(engineId·파일 해시)와 무관하다. 동시에 두 빌드를 돌리면 이 단계는 차례로 돈다. 컴파일 병렬 수는 `CARGO_BUILD_JOBS` 6이며 Docker 메모리 8GB 기준이다. 캐시가 커지면 `docker builder prune --filter type=exec.cachemount`로 비운다(다음 빌드가 처음부터 컴파일).

화면만 빨리 볼 때는 `npm run editor:native:fast`를 쓴다. WASM을 LTO 끔·codegen-units 16·opt-level 1·증분 컴파일·wasm-opt 생략으로 별도 `target-fast`에 만들고 `pkg/DOCWORK-FAST-WASM.txt` 표시를 남긴 뒤 두 앱 자원까지 준비한다. 이 표시가 있으면 `check-native`(Mac `npm start`·`dist:mac` 앞 검사, iPad Xcode 빌드 단계 `check-web.sh` 포함)·`verify-local`·`--fast` 없는 `prepare`가 거부한다. 빠른 자원으로 Mac 앱을 띄울 때는 `DOCWORK_ALLOW_FAST_WASM=1 npm start --prefix apps/macos`를 쓴다. 커밋·배포·앱 설치 전에는 `npm run editor:native`와 `npm run prepare:native`로 되돌린다. CI·NAS는 기본값(release)만 쓴다. Rust를 한 줄 고친 뒤 WASM 재빌드는 빠른 빌드 약 71초, release 약 720초다(확인 2026-11-12 · Mac, 웜 기준).

`editor:nas`는 `/rhwp/` base, HwpCtrl 제외 프로필이다. `editor:native`는 상대 base, HwpCtrl 포함 프로필이다. 외부 웹폰트는 둘 다 끈다. 두 manifest의 `engineCommit`·`engineId`는 같아야 한다. `engineId`는 lock·패치·빌드 로직의 SHA-256 조합이고, 파일 목록·크기·SHA-256도 검사한다. 프로필이나 소스·자원 hash가 다르면 준비·Xcode 빌드를 중단한다.

`prepare:native`는 `.generated/editor/native/`를 검사하고 `packages/native-host/{index.html,host.js}`와 선택적 `local/hancom-fonts/`를 합쳐 `.generated/native/`를 만든다. 두 앱의 `static/`·`web/`은 이 자원의 복사본이다. 교체 전 사본은 `.generated/backups/`에 최근 2개(`KEEP_BACKUPS`, `build`가 바꾼 편집기 자원 포함)만 보존하며 중간 실패 시 복원한다. 성공한 준비 작업의 `.generated/staging/` 사본은 지우고 실패한 작업의 것만 남긴다. 공통 호스트나 글꼴을 바꾸었을 때도 준비를 다시 실행한다.

`engineId`는 Docker 사슬 캐시를 지키려고 `Dockerfile`을 해시하지 않는다. 대신 `build`가 성공하면 빌드 시작 때의 `Dockerfile` SHA-256과 그 빌드의 `manifest.json` SHA-256을 `.generated/editor/<프로필>.build.json`에 적고(`build-recipe.mjs`, Docker에 복사하지 않음), `prepare`는 이 기록이 없거나 지금 `Dockerfile`·산출물과 다르면(백업에서 되살린 산출물 포함) 다시 빌드하라며 거부한다. 이 기록이 생기기 전에 만든 산출물도 한 번 다시 빌드해야 넣을 수 있다.

## 수정할 위치

패치별 목적·의존성과 재생성·통합·복구 절차는 [패치 스택 관리](../docs/patch-stack.md)를 따른다. 적용 순서는 `upstream.lock.json`이 정본이며, `node --test editor/tests/patch-stack.test.mjs`로 목록 누락·중복과 Docker COPY 일치를 확인한다.

| 변경 | 원본 |
|---|---|
| rhwp 커밋·패치 순서·프로필 | `editor/upstream.lock.json` |
| Rust 동작 | `editor/patches/wasm/` |
| SDK 보정 | `editor/patches/sdk/` |
| Studio 동작 | `editor/patches/studio/` |
| 빌드 도구 설치 | `editor/toolchain.mjs`(버전은 lock의 `toolchain`) |
| 빌드·검증·자원 준비 | `editor/{pipeline,artifacts,native,cli}.mjs`, `Dockerfile` |
| 앱 공유 브리지·글꼴 공급 | `packages/native-host/` |
| Mac 메뉴·열기·저장·서버 | `apps/macos/{main.js,host-save.js,preload.cjs,server.js}` |
| iPad 열기·저장·웹 브리지 | `apps/ipad/HwpEditor/` |
| NAS 서버·화면 | `src/docanalyzer/web/`, `web/src/` |

`server.js`와 iPad `WebPathRules.swift`의 경로 규칙은 함께 바꾼다. 기존 앱 ID·사용자 데이터 경로·loopback origin은 구조 이동으로 바꾸지 않는다. 한컴 글꼴·HFT·변환 TTF·DLL은 Git에 넣지 않으며 글꼴을 포함한 앱은 개인 기기에서만 쓴다.

## 검증

검증점·미검증 경계는 [TESTS.md](../TESTS.md), 모듈별 하위 전파와 실행 명령은 [REGRESSION.md](../REGRESSION.md)를 따른다.

```bash
node --test editor/tests/*.test.mjs web/scripts/*.test.mjs apps/ipad/Checks/scripts.test.mjs
npm run verify:local
docker build --target rust-tests .
docker build --target rust-lint .   # 원본 rhwp CI와 같은 clippy 세 명령(-D warnings), editor/rust-lint.mjs
docker build --target runtime -t docwork-web:consolidation .
python3 checks/nas-smoke.py docwork-web:consolidation
```

Python 가상환경이 다른 경로면 `DOCWORK_PYTHON=/경로/python npm run verify:local`을 쓴다. CI는 `test`(Python·manifest·NAS 프로필·NAS 합성 문서 저장/충돌/복원), `rust`·`rust-lint`(Rust), `native`(native 프로필), `macos`(Mac 앱·Electron 점검) 작업으로 나눠 검사한다. Linux Node 검사는 WKWebView·실제 한글 입력기·저장 대화상자를 검증하지 않는다. Mac의 Electron 검사와 iPad WebKit XCTest, 실제 입력기·실기기·패키징 앱 확인을 별도로 남긴다. 상세 앱별 명령은 각 앱 README에 있다.

## 복구와 운영 전환

manifest 오류는 자원을 직접 고쳐 우회하지 말고 원본을 수정한 뒤 해당 프로필을 다시 빌드한다. 준비 실패 시 기존 앱 자원은 유지한다. 이전 자원은 `.generated/backups/`와 당시 Git 커밋으로 복구한다. NAS는 `nas-deployer`가 배포하며 네이티브 앱·호스트·개인 글꼴 변경은 NAS 이미지 입력이 아니다. 개인용 NAS는 기존 데이터 마운트에 글꼴을 별도로 공급할 수 있다(`agent-memory projects/docwork/docs/docwork-web.md`의 개인 NAS 글꼴 공급). 실제 전환 순서·백업·남은 확인은 `agent-memory projects/docwork/worklog/editor-consolidation.md`를 따른다.
