> 이관(2026-10-18): 현재 소스는 docwork `apps/macos`, `apps/ipad`, `packages/native-host`, `editor`다. 아래 날짜별 측정·명령은 당시 기록이다. 현재 실행 절차는 `editor/README.md`, 진행 상태는 `agent-memory projects/docwork/worklog/editor-consolidation.md`를 따른다. 1장·5장의 작업 지시(`~/rea`, `docs/작업노트.md`)도 이관 전 지시라 지금은 쓰지 않는다.

# Claude Code 작업 지시: macOS·iPadOS 앱 보안·반응성 개선

## 1. Claude Code에게 줄 작업 지시

```text
~/rea의 AGENTS.md와 이 문서를 읽고 macOS·iPadOS 앱의 보안·반응성을 개선해.
먼저 git status·git log·작업노트로 현재 소스가 분석 기준 이후 바뀌었는지 확인하고,
이미 해결된 문제는 제외해. 다른 세션의 변경과 진행 상태를 보존해.

R10의 기준선·자원 일치 검사를 먼저 확보하고, R01 → R03 → R02 → R05 → R06 순으로
작은 수정과 회귀 검증을 진행해. R04는 복구 실패를 재현한 뒤 기존 복구 기능을 활용해 해결해.
R07·R09는 입력 경계와 취약점 도달 가능성을 확인하고 수정하고,
R08의 메모리 최적화는 실제 병목인 부분만 적용해.

각 항목의 근거·최소 변경·완료 기준을 지켜. 생성된 Studio·SDK를 직접 수정하지 말고,
엔진·Studio는 docwork의 원본 패치와 README 빌드 절차를 거쳐 두 앱에 반영해.
한글 조합·상용구·되돌리기·HFT 종류·배치·인쇄 글꼴·문서 복구를 성능과 맞바꾸지 마.
완료한 항목과 재현하지 못한 항목, 실기기에서 남은 확인을 구분해서 보고해.
구현 진행 상태는 docs/작업노트.md에만 갱신해.
```

이 문서는 분석 결과와 구현 지시의 원본이다. **이번 Codex 작업은 분석·문서 작성이며 앱 코드를 수정하지 않았다.** P1·P2는 프로젝트 내 작업 순서이고 CVSS 보안 등급이 아니다.

## 2. 분석 기준과 범위

- 확인일: 2026-10-16 · Mac · Codex. 최초 분석 시 작업 트리는 깨끗했음.
- 앱 소스 기준: `c79002b75a2945eee4a53f9936102c42c6c664ab`. 이 문서·작업노트 커밋은 이 기준 이후에 추가함.
- 대상: `apps/macos/`, `apps/ipad/`, SDK 연결부, 배포된 Studio 번들의 관련 경로. Studio 수정 원본은 docwork의 `editor/patches/studio/rhwp-autotext-studio.patch`와 `rhwp-typing-render-studio.patch`도 읽어 대조함.
- 설치 확인: macOS 26.7.1 · Intel x64 · Node 24.21.0 · Electron 44.7.2 · electron-builder 26.15.3 · Xcode 26.6.
- 가정한 부하: 본인 기기의 단일 사용자, 6~77쪽 문서, 한글 연속 입력·표·그림·269 face 공급 글꼴·상용구, 파일 앱/iCloud/NAS의 문서. 다중 사용자 서버를 위한 설계는 범위 밖임.
- 신뢰 경계: 외부 HWP/HWPX·상용구 JSON·문서의 링크·웹 프레임 메시지·루프백 HTTP 요청. 로컬 파일이라는 이유만으로 신뢰하지 않음.
- 확인 수준은 **재현**, **정적 확인**, **실측 후 적용 후보**로 구분함. WebKit·iPad 실기기 증상이 확인되지 않은 경우 명시함.

### 이전 분석 이후 해결·변경된 것

1. iPad 파일 입력 가로채기는 `#file-input`에만 적용됨. 그림·상용구 파일 선택까지 가로채던 문제는 현재 수정돼 있고, `Checks/scripts.test.mjs`에도 일반 파일 입력 통과 검사가 있음. 다시 구현하지 말 것.
2. 현재 로컬 `apps/macos/static`과 `apps/ipad/web`의 호스트·SDK·Studio 진입 HTML/JS·rhwp WASM·글꼴 revision은 일치함. 이전 분석의 버전 불일치는 현재 사실이 아님. 단, 수동 동기화 누락을 검출하는 빌드 검사는 여전히 없음.
3. 현재 Studio는 `index-7ZBY1L2V.js`(SHA-256 앞 16자리 `37e4fc0ab0bd2a9f`), rhwp WASM은 `rhwp_bg-rvZ5b7yZ.wasm`(`bdcfb90919e57a8b`)임. 글꼴 revision은 `hancom-269-249524996-e9eea95d`임.
4. docwork `3f5bc64`의 입력 렌더링 패치가 반영돼 있음. 앞뒤 쪽 글꼴 훑기는 입력이 멈춘 뒤로 미루고 그림 캐시를 편집 사이에 유지함. 이미 수정한 Typeface·WebGL 문맥·그림 재해독 문제를 새 병목으로 단정하지 말 것.
5. 작업노트에 기록된 77쪽 중앙값 30→12ms 등은 이전 세션의 측정임. 아래 이번 측정과 조건이 같다고 간주하지 말 것.

### 유지할 구조

macOS는 Electron, iPad는 UIKit/WKWebView이며 공통 `host.js → SDK → Studio iframe → rhwp WASM/CanvasKit`을 사용한다. SDK에는 MessageChannel, origin/session 검사와 문서 변경 이벤트가 있다. macOS의 `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, 두 서버의 루프백 바인딩·정적 루트 제한·GET/HEAD 제한은 유지한다.

iPad의 현재 저장은 원본 덮어쓰기가 아닌 복사본 내보내기다. 원본 저장·다중 창·PDF 완성, 엔진 Worker 이관, 프레임워크 교체는 이번 최소 수정에 포함하지 않는다. 캐시 문제를 해결하려고 IndexedDB나 상용구 localStorage를 지우지 않는다.

## 3. 이번에 확인한 검증 결과

| 검사 | 이번 결과 | 해석·한계 |
|---|---|---|
| macOS·iPad Node 검사 | 합계 8개 통과 | 경로·글꼴 메타데이터·주입 스크립트 검사. 앱 전체 안전성을 뜻하지 않음 |
| Swift `WebPathRules` 검사 | 통과 | UIKit·WKWebView 전체 빌드는 아님 |
| iPad 입력 로그 합성 재현 | 차단된 keydown 1,000회 뒤 1,060건 보관 | 표기된 120건 상한 위반. 진단 플래그 없이 합성 입력 문자열도 보관됨 |
| macOS HTTP 검사 | 외부 `Host`/`Origin` 조합에도 `/index.html` 200 | 요청 경계 검증이 없음. 실제 브라우저 공격·문서 유출을 재현한 것은 아님 |
| macOS 서비스 워커 경로 검사 | `/studio/sw.js` 404, `/studio/./sw.js` 200 | 서버의 경로 정규화 전후 차단 불일치. 브라우저의 URL 정규화·SW 범위까지 악용한 재현은 아님 |
| Studio CSP 검사 | `/studio/` HTTP 응답에 CSP 없음, 진입 HTML·print.html에도 CSP 없음 | 최상위 호스트 HTML의 meta CSP만으로 자식 문서를 보호하지 못함 |
| npm audit | moderate 8, high/critical 0 | 한 advisory가 빌드 의존성 경로 여러 개에 전파된 결과. 런타임 취약점 8종이라는 뜻이 아님 |
| 현재 77쪽 샘플 60글자 연속 입력 | 순서·60글자 모두 정상 | CDP 합성 IME, 숨김 Chromium 창. 실제 macOS 입력기·iPad 키보드와 구별해야 함 |
| 같은 입력, 프로파일링 끔 | 화면 지표 중앙값 26ms / p90 30ms / 최대 89ms | 이벤트 240개, `insertCompositionText` 평균 6ms / 최대 69ms. 한 번의 기준선이며 통계적 성능 보장은 아님 |
| 같은 입력, 프로파일링 켬 | 중앙값 25ms / p90 31ms / 최대 104ms | 샘플링 합계: rhwp WASM 845ms, Studio·CanvasKit JS 707ms, CanvasKit WASM 78ms. 측정 구간의 유휴 2,997ms는 별도임 |

입력 시험기는 `requestAnimationFrame` 두 번 뒤 시간을 측정한다. 실제 픽셀 표시 완료 시각이나 키보드→화면 전체 지연을 직접 잰 값은 아니다. 프로파일의 함수별 자체 시간과 계층별 합계도 개별 입력의 원인별 지연으로 해석하지 않는다. `getPageLayerTreeObject` 자체 시간 295ms가 관찰됐지만 이 값만으로 엔진/JS 중 어느 쪽을 전면 재설계할 근거는 없다.

이번 측정 원본은 `/tmp/rea-typing-baseline-unprofiled.log`, `/tmp/rea-typing-baseline.log`, `/tmp/rea-typing-baseline.cpuprofile`, `/tmp/rea-app-security-audit.json`이다. 임시 파일은 사라질 수 있으므로 핵심 결과·조건은 이 문서에 남겼다. 실제 업무 문서·입력 문자열·글꼴 파일을 Git에 추가하지 않는다.

## 4. 개선 작업 목록

| ID | 우선순위 | 문제 | 확인 수준 |
|---|---|---|---|
| R01 | P1 | 입력 원문 수집과 상한 없는 진단 기록 | JS 재현 + Swift 정적 확인 |
| R02 | P1 | iPad 메인 스레드의 파일 조정·읽기·base64·저장 | 정적 확인, 실제 멈춤 길이는 미측정 |
| R03 | P1 | 문서 열기 완료 전 네이티브 상태 확정·동시 작업 경합 | 연결 코드 확인 + JS 응답 재현 |
| R04 | P1 | 웹 종료·origin 변경 뒤 최신 편집 상태 복구 보장 없음 | 정적 확인, 실기기 재현 우선 |
| R05 | P2 | 루프백 HTTP의 Host·Origin·경로 정책 불일치 | macOS HTTP 재현, iPad 정적 확인 |
| R06 | P2 | Studio CSP와 네이티브 웹 경계의 보호 공백 | 정적 확인·응답 검사, 공격 성공 미확인 |
| R07 | P2 | 상용구 가져오기의 크기·내용 검증과 오류 복구 부족 | 원본 패치·현재 번들 대조 |
| R08 | P2 | 큰 파일 전달·서버 응답의 메모리 복사와 I/O 오류 경로 | 정적 확인, 최적화는 실측 후 |
| R09 | P2 | 빌드 의존성의 알려진 DoS advisory | npm audit + 설치 트리 확인 |
| R10 | P2 | 보안·반응성·웹 자원 일치의 회귀 검사 부족 | 현재 테스트·빌드 설정 확인 |

### R01. 입력 기록을 명시적 진단 모드로 제한하고 실제 상한 보장

- **근거:** `apps/ipad/HwpEditor/studio-hooks.js:40`부터 `key`, `data`, `target.textContent`를 항상 보관한다. `-HWPDiagText`는 내보낼 때만 사용하므로 수집 자체는 꺼지지 않는다. 캡처 단계는 한 건씩 줄이지만 버블 단계는 제한 없이 추가해, 차단된 키 이벤트마다 상한 초과분이 누적된다. 합성 keydown 1,000회로 길이 1,060을 재현했다.
- **추가 경로:** `EditorViewController.swift:405`의 `webErrors`는 무제한 추가 후 내보낼 때만 마지막 20건을 고른다. 문자열은 `.public`로 통합 로그에 기록된다. `:69`의 `isInspectable`도 항상 켜져 있다. 이는 로컬 검사기 접근 조건의 문제이며 인터넷에 디버깅 포트가 열렸다는 뜻은 아니다.
- **최소 변경:** 입력 원문은 네이티브가 주입한 명시적 시험 플래그가 있을 때만 수집한다. 평상시에는 원문 없는 제한된 수치 지표만 남긴다. 이벤트의 두 추가 경로 모두 실제 상한을 적용하고, 오류 목록도 추가 시점에 개수·문자열 길이를 제한한다. 메시지 원문을 공개 로그로 남기지 않는다. 웹 검사기는 진단 실행에서만 켠다.
- **완료 기준:** 기본 모드에서 `key`의 문자·`data`·입력 요소 본문이 수집되지 않는다. 진단 모드에서 캡처/버블을 섞어 10,000회 보내도 120건 이하이며 최근 순서가 맞는다. 오류 목록도 정한 상한을 넘지 않는다. 수치 지연 계측과 기존 키보드·상용구 기능은 유지한다.
- **미수정 시:** 오래 편집할수록 진단 메모리가 증가하고 입력 원문이 필요 이상으로 메모리에 남는다.

### R02. iPad의 파일 I/O와 변환을 메인 스레드에서 분리

- **근거:** `EditorViewController.swift:127`의 파일 조정과 `Data(contentsOf:)`는 UIKit 파일 선택기·Scene 콜백에서 동기로 실행된다. NAS/iCloud 응답이 늦으면 그동안 UI가 기다린다. `:162`의 base64 인코딩, `:178`의 디코딩·임시 파일 쓰기, `:237`·`:355`의 진단 JSON 변환·쓰기도 MainActor에서 실행된다. `Task { @MainActor in ... }`로 감싸는 것은 백그라운드 분리가 아니다.
- **최소 변경:** 파일 조정·읽기·큰 변환·쓰기를 제한된 백그라운드 작업으로 옮긴다. 보안 범위 URL 권한의 시작·종료 수명은 실제 읽기 완료까지 유지하고 파일 조정도 유지한다. WKWebView 호출과 화면 갱신만 MainActor에서 한다. 중복 열기·내보내기·진단은 실행 중 상태로 관리하고 늦게 끝난 작업이 새 문서를 덮지 못하게 한다.
- **완료 기준:** 지연된 파일 공급자를 모사한 읽기에서도 UI가 반응한다. 성공·실패·취소 모두 보안 범위 권한이 해제된다. 연속 A→B 열기에서 오래 걸린 A의 완료가 B를 바꾸지 않는다. 공개 샘플 및 정상 최대 크기 문서로 단계별 시간·메모리를 기록한다. 파일 읽기를 MainActor의 다른 `Task`로 옮기는 수정은 완료로 인정하지 않는다.
- **미수정 시:** 편집 중이 아니어도 파일 열기·내보내기·진단에서 앱이 멈춘 것처럼 보일 수 있다. 실제 멈춤 시간을 이번 분석에서 측정하지는 않았다.

### R03. 성공한 문서만 현재 상태로 확정

- **근거:** `EditorViewController.swift:152`는 웹 열기 성공 전에 `currentName`·`lastLoaded`를 바꾸고, `:159`는 전달 성공 전에 `pending`을 비운다. `host-adapter.js:40`의 `__deliver`는 콜백 Promise를 기다리지 않고 `true`를 반환하며 공통 `host.js:21`도 Promise를 반환하지 않는다. JS 재현에서 열기 콜백이 취소 오류를 내도 `__deliver`는 성공값을 먼저 반환했다.
- **구체적 상황:** A 편집 중 B를 선택한 뒤 Studio의 미저장 확인에서 취소하거나 B 파싱에 실패하면, 화면의 문서와 내보내기 이름·재시작 대상이 달라질 수 있다. 준비 전 대기열도 `forEach(run)`으로 병렬 실행돼 여러 열기·명령의 순서가 보장되지 않는다.
- **최소 변경:** 준비 대기부터 실제 Studio 문서 열기까지 성공·취소·오류가 네이티브로 전달되게 한다. 성공한 요청만 현재 이름·복구 원본으로 확정한다. 기존 문서를 바꾸는 작업을 직렬화하고 요청 식별자 또는 현재 작업 확인으로 오래된 완료를 무시한다. 공통 호스트 변경은 macOS 호출부·iPad 어댑터·시험기까지 반영한다.
- **완료 기준:** B 취소·손상 파일 실패 뒤 A의 이름·내용·복구 대상이 그대로다. 준비 전 연속 열기, 느린 A 뒤 빠른 B, 열기 도중 내보내기를 시험한다. 문서 전달 ACK는 실제 완료 뒤 반환한다. 취소를 성공 또는 일반 오류 알림으로 바꾸지 않는다.
- **미수정 시:** 잘못된 이름으로 내보내거나 예상과 다른 문서를 재시작 시 열 수 있다.

### R04. 웹 종료·origin 변경 시 복구 흐름 검증 및 보존

- **근거:** `EditorViewController.swift:103`·`:473`은 재시작 때 처음 읽은 바이트인 `lastLoaded`를 다시 넘긴다. 이 값은 편집·복사본 내보내기 뒤 갱신되지 않는다. Studio에는 IndexedDB 복구 기능이 있으나 이 네이티브 경로와 함께 최신 편집본을 보존하는지는 검증되지 않았다. 현재 번들 문서 교체 경로에는 `beginDocument(..., { discardPreviousDraft: true })`도 있어 순서 확인이 필요하다.
- **먼저 재현:** 샘플 편집 후 웹 프로세스 종료, 백그라운드→복귀, 포트 충돌로 origin 변경을 각각 시험한다. 기존 복구본을 먼저 제시하는지, 원본 재열기가 복구본을 없애는지 확인한다. 새 문서처럼 `lastLoaded`가 없는 경우도 포함한다. 이 시험은 전용 프로필·공개 샘플로만 한다.
- **최소 변경:** 기존 Studio 복구 기능을 먼저 사용하고, SDK의 `getDocumentState`·`onDocumentChanged`를 활용해 성공적으로 연 문서와 편집본을 구별한다. 추가 스냅샷이 필요하면 변경이 멈춘 뒤 또는 백그라운드 전환 시 제한적으로 저장하고, 글자마다 전체 HWPX를 내보내지 않는다. origin이 바뀔 때 기존 저장소가 다른 origin으로 자동 이전된다고 가정하지 않는다.
- **완료 기준:** 실제 복구 가능한 마지막 편집본을 보존하거나 사용자에게 정확한 복구 시점·한계를 알린다. 복구 확인 전에 이전 draft를 삭제하지 않는다. 내보내기 바이트를 만들었다는 이유만으로 `notifySaved`를 호출하지 않는다. 파일 선택기에서 취소한 경우도 미저장 상태가 유지된다.
- **미수정 시:** 웹 프로세스 종료·포트 변경 때 마지막 편집 내용이 복구되지 않을 위험이 남는다. 이번에 실제 편집본 소실을 재현한 것은 아니다.

### R05. 두 루프백 서버의 요청 경계와 경로 정책 통일

- **근거:** `apps/macos/server.js:49`와 `apps/ipad/HwpEditor/LoopbackServer.swift:110`은 메서드·경로만 검사하고 `Host`·`Origin`을 검사하지 않는다. macOS 서버에 `Host: foreign.invalid`, `Origin: https://foreign.invalid`를 보낸 요청은 200이었다. macOS `resolveRequest`는 차단 목록 확인 뒤 경로를 정규화해 `/studio/./sw.js`를 허용하지만 Swift는 점 경로를 거부한다.
- **위험 해석:** 서버는 앱 정적 자원만 제공한다. 이 응답만으로 현재 편집 중 문서·임의의 파일이 유출되거나 RCE가 가능하다고 주장하지 않는다. 외부 페이지·DNS rebinding 같은 조건에서 루프백 자원 접근을 제한하기 위한 경계 보강이다. Host 검증은 로컬 악성 프로세스에 대한 인증 수단도 아니다.
- **최소 변경:** 실제 바인딩한 `127.0.0.1:<port>`의 Host만 받는다. Origin이 있는 요청은 앱 origin과 일치해야 한다. Origin 없는 정상 탐색·글꼴·WASM GET/HEAD는 유지한다. 정규화 뒤 같은 차단 규칙을 적용하거나 Swift처럼 점 경로를 일관되게 거부한다. NUL·잘못된 인코딩·루트 밖 경로 거부를 유지한다. IndexedDB 때문에 포트를 무작위로 바꾸는 해결책은 사용하지 않는다.
- **완료 기준:** 정상 GET/HEAD, 포트 재시도, 파일 이름 인코딩, 글꼴 로딩은 통과하고 잘못된 Host/Origin은 거부한다. 직접·중복 슬래시·인코딩·점 경로로 요청한 서비스 워커 차단이 두 구현에서 일치한다. HTTP 테스트와 Swift 공통 사례를 함께 추가한다.

### R06. Studio CSP 및 네이티브 프레임·팝업·메시지 검사 보강

- **근거:** `static/index.html:7`에는 meta CSP가 있지만 Studio·print.html에는 정책이 없고 두 서버도 CSP를 보내지 않는다. macOS `main.js:52`는 주석과 달리 인쇄 경로에 한정하지 않고 모든 앱 origin 새 창을 허용한다. `:205`의 제목 IPC에는 송신 프레임 검사가 없다. `preload.cjs:5`는 최상위 여부만으로 브리지를 노출한다. iPad `EditorViewController.swift:429`는 URL 검사 전에 다운로드를 허용하고 `blob`·`data`·`about` 탐색을 구분 없이 허용한다.
- **현재 보호도 명시:** macOS 브리지가 노출하는 기능은 파일 읽기·셸 실행이 아니라 제목 변경과 수신 콜백이다. iPad 메시지는 http/127.0.0.1/포트를 확인한다. 따라서 위 부족함을 샌드박스 탈출·RCE가 확인된 것으로 보고하지 않는다.
- **최소 변경:** 자식 Studio·인쇄 문서에도 적용되는 CSP를 두 서버에서 제공한다. WASM 실행, 로컬 글꼴, blob 이미지/다운로드, 기존 인쇄 처리에 필요한 지시어를 실제 검사로 정하고 원격 스크립트·불필요한 네트워크·플러그인 객체를 제한한다. 정당한 blob 다운로드와 무관한 최상위 data 문서 탐색은 구별한다. macOS 새 창은 실제 사용 경로를 확인해 제한하고, 자식 창에도 탐색 정책을 적용한다. 브리지 노출과 IPC 수신에서 기대 origin·프레임·메시지 형식을 확인한다. 필요 없는 권한은 호출 경로를 확인한 뒤 줄인다.
- **주의:** `nodeIntegrationInSubFrames`를 무조건 끄면 인쇄용 글꼴 preload가 깨질 수 있다. 무분별한 `unsafe-eval` 추가나 `webSecurity` 해제로 통과시키지 않는다. Studio의 HTTP 요구 때문에 HTTPS·사용자 정의 scheme로 전면 전환하는 작업도 제외한다.
- **완료 기준:** 임의 origin·프레임의 메시지와 불필요한 새 창/최상위 탐색은 차단한다. 정상 Studio·인쇄·HWP/HWPX·상용구 JSON 다운로드·그림 삽입·글꼴·외부 링크는 유지한다. 실제 렌더러와 자식 창에서 sandbox·격리·Node 미노출을 확인한다. 근거 자료는 7절 Electron 공식 문서를 따른다.

### R07. 상용구 JSON의 입력 상한·유효성·실패 보존

- **근거:** docwork `editor/patches/studio/rhwp-autotext-studio.patch:184`의 항목 검사는 문자열/종류/비어 있지 않음만 확인한다. `:508`은 파일 크기를 확인하기 전에 전체를 읽고 JSON.parse·병합·localStorage 저장·목록 생성을 실행한다. 본문 `data`의 base64·문서 형식·크기와 항목 수 상한은 없다. 이 로직은 현재 Studio 번들과 대조했다. 삽입 경로 `:297`은 본문 데이터 해석 전에 준말 삭제를 시도하므로 오류 시 스냅샷 되돌림 보존을 확인해야 한다.
- **구체적 상황:** 비어 있지 않은 잘못된 `data`도 목록으로 가져올 수 있고 삽입할 때 실패한다. 큰 JSON이나 localStorage 한도 초과는 UI 지연·실패를 만들 수 있다. 이 자료만으로 코드 실행이나 ZIP bomb 공격이 성립한다고 단정하지 않는다.
- **최소 변경:** `File.size`를 읽기 전에 확인하고 항목 수·준말·본문 글자·base64 및 디코딩 크기에 문서화된 상한을 적용한다. 정상 최대 문서·표 상용구를 확인해 한도를 정한다. 이번 로컬 상용구 파일은 101항목·247,001B·최대 본문 base64 10,032자였으며, 이 한 파일을 전체 사용 범위의 상한으로 삼지 않는다. 잘못된 데이터·지원하지 않는 문서는 현재 문서를 바꾸기 전에 거부하고, 저장 실패 때 기존 목록을 보존한다. 이름·미리보기는 현재처럼 `textContent`를 사용한다.
- **완료 기준:** 잘못된 JSON/base64·손상 본문·한도 경계·저장 용량 초과·혼합 유효/무효 항목의 처리 기준이 명확하다. 실패 뒤 기존 목록·본문·준말·되돌리기 기록이 유지된다. 정상 표/서식 상용구와 한 번의 되돌리기는 통과한다. 작은 목록에서 문제없는 선형 검색을 먼저 복잡한 색인으로 바꾸지 않는다.

### R08. 큰 데이터의 중복 복사·서버 메모리 및 I/O 오류 경로

- **근거:** iPad는 문서 바이트 → base64 문자열 → JS 바이트 → SDK 복사 경로를 거친다. base64 길이는 `4 × ceil(N/3)`이며 실제 메모리 배율은 문자열 표현·복사 수에 따라 달라지므로 단정하지 않는다. `LoopbackServer.swift:114`는 HEAD에도 파일 전체를 매핑해 읽고 GET에서는 헤더와 본문을 새 Data에 합친다. 큰 TTC/WASM의 동시 요청은 추가 메모리 압력을 줄 수 있다. macOS `server.js:72`의 파일 스트림에는 오류 처리가 없어 stat 뒤 파일이 없어지는 등의 실패 경로가 보호되지 않는다.
- **최소 변경:** 먼저 공개 대용량 샘플의 단계별 시간·메모리와 동시 글꼴 요청을 측정한다. Swift HEAD는 메타데이터만 읽고, 큰 GET은 추가 결합 복사를 줄인다. 수치상 필요할 때만 제한된 청크 전달을 적용한다. macOS 스트림 오류·클라이언트 종료는 응답을 종료하고 프로세스를 유지한다. base64를 대체하려면 기존 루프백 서버를 재사용하는 최소 경로를 검토하되, 임시 문서 URL의 비추측성·허용 파일·수명·origin 검사를 먼저 설계한다. 보안 검증 없이 문서를 일반 정적 루트에 두지 않는다.
- **완료 기준:** HEAD가 파일 본문을 만들지 않으며 GET 바이트·Content-Length는 정확하다. 요청 중단·파일 읽기 실패·백그라운드 전환에도 서버가 복구된다. 최적화를 적용하면 같은 문서·동시 요청 수에서 메모리/지연 전후를 제시한다. `appFootprintMB`는 네이티브 프로세스만 포함하므로 WebContent 메모리까지 측정하지 않은 상태에서 iPad 전체 메모리가 줄었다고 쓰지 않는다.
- **적용 조건:** base64 교체·스트리밍 전면 개편은 이번 수치만으로 필수라고 확정하지 않는다. 기존 전달을 유지하면서 R02의 메인 스레드 분리와 크기 검증으로 충분하면 거기서 멈춘다.

### R09. 빌드 의존성 경고의 도달 가능성 확인 후 최소 조치

- **이번 결과:** `npm audit --json --ignore-scripts`는 moderate 8개를 반환했다. 근본 advisory는 `sprintf-js <=1.1.3`의 형식 정밀도 검증 부족에 따른 DoS, `GHSA-hp3w-g68c-fv3c`/`CVE-2026-97058`이다. 설치 경로는 `electron-builder@26.15.3 → app-builder-lib → @electron/get@3.1.0 → global-agent → roarr → sprintf-js@1.1.3`이다. 경고 8개는 이 advisory의 상위 패키지 전파를 포함한다.
- **노출 구분:** 이 경로는 설치·패키징 도구 계열이다. 배포 앱에서 사용자의 HWP가 이 형식 문자열에 도달한다는 증거는 확보하지 않았다. Electron 자체도 devDependency로 표기되지만 실행 바이너리는 배포되므로 devDependency라는 이유만으로 런타임 안전성을 판단하지 않는다. npm audit는 Chromium·Node 내장 요소·Rust/WASM 전체를 검사하지도 않는다.
- **최소 변경:** 구현 시 최신 advisory·실제 호출·패키징 포함 여부를 다시 확인한다. 영향 없는 경로라면 도달 불가 근거를 기록하고, 필요한 경우 지원되는 최소 의존성 조합으로 고친다. 감사의 자동 제안은 electron-builder 26.5.0으로 변경하는 것이므로 `npm audit fix --force`로 그대로 적용하지 않는다. 필요 없는 Windows 빌드 패키지 삭제나 overrides 추가도 실제 설치 트리를 검증한 뒤 결정한다.
- **완료 기준:** 경고 해결 또는 재현 가능한 비노출 근거가 있고, 의존성을 바꾸면 잠금 파일·설치 재현·macOS dmg/zip·앱 실행·저장이 통과한다. 고위험/치명 경고 0이라는 결과를 전체 앱에 취약점이 없다는 뜻으로 보고하지 않는다.

### R10. 회귀 검사와 반응성 기준선을 먼저 고정

- **현재 공백:** Node 검사 8개가 통과해도 R01·R03은 검출되지 않는다. `sync-web.sh`는 수동 실행이며 Xcode 빌드는 웹 자원 일치를 검사하지 않는다. 입력 시험기의 두 프레임 지표는 숨김 창·부하·렌더러에 영향을 받는다. 이번 1회 측정을 즉시 강제 CI 한도로 삼지 않는다.
- **최소 변경:** 새 항목의 회귀 검사는 해당 경계에 추가한다. R01/어댑터는 `Checks/scripts.test.mjs`, HTTP는 Node 서버 테스트, 공유 경로 규칙은 Swift 검사, 문서 교체/복구는 WKWebView 통합 검사에 둔다. Xcode 빌드 전에 공유 호스트·SDK·Studio 진입 자원·WASM·글꼴 revision의 불일치를 검출하고 갱신 절차를 안내한다. 매번 글꼴 239MB 전체를 복사·해시하는 검사를 입력 경로에 넣지 않는다.
- **성능 절차:** 같은 기기·전용 프로필·문서·렌더러·입력 수·간격을 고정해 프로파일링 없는 기준선을 최소 3회 측정하고, 필요할 때만 CPU 프로파일을 별도로 수집한다. 새 문서·77쪽 문서·표·그림·글꼴 변경을 포함한다. 중앙값·p90·최대·메인 스레드 긴 작업·문자열 일치를 함께 기록한다. 제안 회귀 경계는 같은 조건의 기존 p90 대비 20% 이상 악화가 반복되는 경우 원인을 확인하는 것으로 두되, 이 값은 프로젝트의 임시 운영 기준이지 플랫폼의 공식 보장값이 아니다.
- **정확성 기준:** 실제 macOS 한글 입력기 기존 19개 시나리오와 iPad 화면 키보드/외장 키보드를 각각 확인한다. CDP의 성공을 실제 IME 성공으로 대체하지 않는다. 쪽 수·SVG 글자 좌표·HFT 종류·표/그림·상용구 되돌리기·인쇄 글꼴을 보존한다.
- **멈출 조건:** 재현된 문제를 수정하고 관련 회귀·보존 검사가 통과하면 종료한다. 이후 미세 최적화·Worker 이관은 새 측정으로 병목이 입증된 경우에만 별도 작업으로 한다.

## 5. 구현·검증 순서와 명령

1. `~/rea/AGENTS.md`, 두 앱 README, `docs/작업노트.md`의 현재 상태, `git status`·`git log`를 확인한다. 기존 Claude Code의 iPad 실기기 작업을 임의로 완료 처리하지 않는다. 원격 유무도 다시 확인한다. 이번 rea에는 원격이 없어 로컬 커밋만 했다.
2. R10 기준선 → R01·R03의 실패 테스트 → 해당 최소 수정 → R02를 진행한다. 네이티브 원문 진단 플래그를 추가할 때 주입 순서·기본값도 함께 검사한다.
3. R05·R06은 두 서버·WebKit·Electron의 동일한 정상 동작을 보존하면서 적용한다. R04 재현·복구, R07 입력 검증, R08 측정, R09 의존성 검토를 순차 진행한다.
4. Studio/SDK/엔진 변경은 docwork의 해당 `AGENTS.md`·README·작업노트를 먼저 확인한다. `apps/macos/README.md`의 rhwp 갱신 절차에 따라 원본 패치를 수정·빌드·동기화한다. docwork main push는 배포를 유발할 수 있으므로 그 저장소의 승인·배포 지침을 따른다.
5. 단계별 결과는 작업노트 현재 상태에 갱신·커밋한다. 한컴 글꼴·HFT·DLL·실제 업무자료는 Git에 넣지 않는다. 기존 자원·사용자 데이터를 지우지 말고 필요한 교체본은 휴지통 규칙을 따른다.

기본 검사(rea 루트):

```bash
node --test apps/macos/test/*.test.* apps/ipad/Checks/scripts.test.mjs
swiftc -module-cache-path /tmp/rea-swift-cache apps/ipad/HwpEditor/WebPathRules.swift apps/ipad/Checks/main.swift -o /tmp/rea-pathcheck
/tmp/rea-pathcheck
```

공개 샘플 입력 기준선(hwp-mac 폴더, 전용 프로필 이름은 실행마다 새로 지정):

```bash
./node_modules/.bin/electron scripts/typing-check.cjs static/studio/samples/kps-ai.hwp 60 --user-data-dir=/tmp/rea-typing-검사별새이름
```

`--user-data-dir`는 시험기의 문서·글자 수 인자 뒤에 둔다. 실제 한글 입력기 시험은 README 절차대로 권한·화면 잠금 해제·입력 소스 복원을 확인한 뒤 실행한다. 공개 샘플만 사용하고 사용 중인 편집 창에 키를 보내지 않는다.

웹 자원을 바꿨다면 iPad 빌드 전에 동기화한다(기존 web은 스크립트가 휴지통에 보존):

```bash
cd ~/rea/hwp-ipad  # 이관 전 명령 기록; 현재 실행 절차는 editor/README.md를 따른다.
sh scripts/sync-web.sh
xcodebuild -project HwpEditor.xcodeproj -scheme HwpEditor -configuration Debug -destination 'generic/platform=iOS Simulator' build
node --test Checks/scripts.test.mjs
```

Chromium 어댑터 검사는 `Checks/harness-electron.cjs`를 재사용하되 WebKit 검증으로 부르지 않는다. UIKit/프로세스 복구·보안 범위 URL·진짜 키보드는 시뮬레이터/실기기에서 따로 확인한다.

## 6. 완료 보고 형식과 이번 미확인 범위

Claude Code는 항목별로 **ID / 재현 여부 / 바꾼 파일 / 통과한 검사 / 반응성·메모리 전후 / 남은 기기 확인 / 커밋**을 보고한다. 실패한 입력·저장을 숨기거나 단순 경고 제거를 보안 해결로 취급하지 않는다. 실제 기기 검증이 필요하면 구현·로컬 검증·복구 절차까지 끝낸 구체적인 결과를 준비한 뒤 남은 확인을 요청한다.

이번에는 전체 Xcode 재빌드·iPad 실기기·실제 macOS IME·복구 중 웹 프로세스 종료·대용량 파일 공급자 지연·CSP 적용 후 앱 실행·WASM 내부 파서/압축 해제/메모리 안전성 감사를 수행하지 않았다. 악성 문서의 XSS·임의 코드 실행·실제 정보 유출도 입증하지 않았다. 문서 분량이나 최근 캐시 개선만으로 앱 전체가 안전하거나 모든 반응성 문제가 해결됐다고 결론 내리지 않는다.

## 7. 근거 자료

### 저장소의 원본

- `apps/macos/main.js`, `server.js`, `preload.cjs`, `static/host.js`, `static/index.html`, `package.json`, `package-lock.json`.
- `apps/ipad/HwpEditor/EditorViewController.swift`, `LoopbackServer.swift`, `WebPathRules.swift`, `AppDelegate.swift`, `host-adapter.js`, `studio-hooks.js`.
- `apps/macos/test/`, `apps/ipad/Checks/`, 두 README, `apps/ipad/scripts/sync-web.sh`, `HwpEditor.xcodeproj/project.pbxproj`.
- docwork `editor/patches/studio/rhwp-autotext-studio.patch`, `rhwp-typing-render-studio.patch`. 인용 행 번호는 분석 당시 파일 기준이며 구현 시 심볼·호출부를 다시 검색한다.

### 공식 외부 자료(2026-10-16 확인)

- [Security — Electron](https://www.electronjs.org/docs/latest/tutorial/security) — Electron 공식 문서, 페이지 발행일 표기 없음. CSP·샌드박스·프레임/새 창 제한·IPC 송신자 검증의 기준. 이 권고 자체가 현재 앱에서 공격에 성공했다는 증거는 아니다.
- [Improving app responsiveness — Apple Developer](https://developer.apple.com/documentation/xcode/improving-app-responsiveness) — Apple 공식 문서, 페이지 발행일 표기 없음. MainActor에서 UI 외 작업을 분리하고 실제 기기에서 hangs/hitches를 측정하는 기준.
- [Improving performance and stability when accessing the file system — Apple Developer](https://developer.apple.com/documentation/foundation/improving-performance-and-stability-when-accessing-the-file-system) — Apple 공식 문서, 페이지 발행일 표기 없음. 메인 스레드 I/O 회피와 파일 조정의 근거.
- [GHSA-hp3w-g68c-fv3c](https://github.com/advisories/GHSA-hp3w-g68c-fv3c) — GitHub Advisory Database, 2026-09-24 공개·2026-10-05 갱신. npm audit가 반환한 `sprintf-js` advisory. 실제 앱의 도달 가능성은 별도 확인 대상임.
