# 공통 문서 편집기

NAS·macOS·iPad는 `upstream.lock.json`의 rhwp 커밋과 같은 순서의 패치로 만든 엔진 하나를 쓴다. 원본은 빌드 컨테이너에서만 패치하고, 생성물(`.generated/`, 앱의 `static/`·`web/`)은 고치지 않는다. 패치를 고치는 방법은 [패치 스택 관리](../docs/patch-stack.md)에 있다.

## 빌드와 준비

Docker Desktop과 Node.js 24.21.0이 필요하다. 저장소 루트에서 실행한다.

```bash
npm run editor:native && npm run prepare:native   # 앱용 릴리스(약 12분)를 만들어 두 앱에 넣는다
npm run editor:native:fast                        # 화면 확인용(약 1분)을 만들어 넣는다. 배포·앱 설치 전에 릴리스로 되돌린다
npm run editor:nas                                # 웹앱용
npm ci --prefix apps/macos                        # 처음 한 번. 앱 점검도 여기 설치한 Electron을 쓴다
DOCWORK_ALLOW_FAST_WASM=1 npm start --prefix apps/macos   # 빠른 빌드로 앱 띄우기(릴리스면 변수를 뺀다)
```

- 원본의 시험이 실패하면 원인부터 본다. 의도한 변경일 때만 그 기능 패치에서 기대값을 고치고 근거를 적는다.
- 컴파일 병렬 수(`pipeline.mjs`의 `CARGO_BUILD_JOBS` 6)는 Docker 메모리 8GB 기준이다.
- 빌드 캐시가 커지면 `docker builder prune --filter type=exec.cachemount`로 비운다. 다음 빌드는 처음부터 컴파일한다.
- manifest 오류는 자원을 고쳐 우회하지 말고 원본을 고친 뒤 다시 빌드한다. 바꾸기 전 자원은 `.generated/backups/`에 최근 2개가 있다.
- 앱 ID, 사용자 데이터 경로, 루프백 포트는 기기에 남은 자료(자동 저장 복구본, 설정)와 이어지므로 바꾸지 않는다.

## 검증

`npm run verify:local`이 push 전에 돌릴 가벼운 검사(문서·Python·Node)를 돌린다. `npm run verify:local -- all`은 CI가 돌리는 검사를 모두(Windows에서만 도는 PowerShell 검사는 빼고) 돌린다. `npm run verify:local -- node app-checks`처럼 고를 수 있고, 돌리지 않은 것은 끝에 나온다. 시험이 보지 않는 것은 [TESTS.md](../TESTS.md)에 있다.

NAS는 병합하면 자동으로 배포된다. 개인 NAS에는 기존 데이터 마운트로 글꼴을 따로 공급할 수 있다.
