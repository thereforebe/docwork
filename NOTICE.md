# 제3자 고지

- `editor/patches/`의 패치와 그 빌드 산출물(WASM·Studio)은 [rhwp](https://github.com/edwardkim/rhwp)(MIT, Copyright (c) 2025-2026 Edward Kim)의 파생물이다. 빌드할 때 `editor/pipeline.mjs`가 rhwp의 `LICENSE`와 `THIRD_PARTY_LICENSES.md`를 산출물(`LICENSE-rhwp.txt`)에 함께 넣는다.
- macOS 앱 배포물의 고지는 `apps/macos/NOTICE.md`를 따른다.
- Python·Node 의존성은 `pyproject.toml`·`src/constraints.txt`·각 `package.json`·lock 파일로 받으며 이 저장소에 소스를 포함하지 않는다.
- 한컴 보안 모듈 DLL 등 한컴 배포물은 포함하지 않는다(`tools/HancomSecurityModule/`는 Git 제외).
