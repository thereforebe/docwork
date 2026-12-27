# syntax=docker/dockerfile:1
# The build stage is pinned (its cache holds the Rust/WASM build); the runtime tag floats and the deployer builds with --pull.
# lock을 단계별 입력으로 나눈다. 아래 COPY --link는 뽑은 내용이 같으면 캐시를 쓰므로 Studio·SDK 패치 목록만 바뀐 lock은
# 도구 설치·원본 받기·WASM·Rust 회귀 층을 다시 빌드하지 않는다(CI 사용량 절감, 2026-11-05 실험: --link 없는 COPY --from은 다시 실행).
FROM node:24.21.0-bookworm@sha256:3d27e5c11e5786e309ec3e03f93ae536eb36e6e5eb3714d5eb3300a36157add0 AS locks
COPY editor/upstream.lock.json /lock.json
RUN node -e "const fs=require('fs'),{sdkPatches,studioPatches,studioTests,profiles,...wasm}=require('/lock.json');for(const [d,v] of [['toolchain',{toolchain:wasm.toolchain}],['wasm',wasm]]){fs.mkdirSync('/'+d);fs.writeFileSync('/'+d+'/upstream.lock.json',JSON.stringify(v))}"

FROM node:24.21.0-bookworm@sha256:3d27e5c11e5786e309ec3e03f93ae536eb36e6e5eb3714d5eb3300a36157add0 AS rhwp-source
ENV CARGO_HOME=/opt/cargo RUSTUP_HOME=/opt/rustup PATH=/opt/cargo/bin:$PATH
RUN apt-get update && apt-get install -y --no-install-recommends curl git ca-certificates build-essential pkg-config && rm -rf /var/lib/apt/lists/*
WORKDIR /build
# 도구 버전·체크섬은 lock의 toolchain만 따른다(이 단계의 lock 사본은 toolchain만 든다).
COPY --link --from=locks /toolchain/upstream.lock.json ./editor/
COPY editor/toolchain.mjs ./editor/
RUN node editor/toolchain.mjs

# 여기부터 lock은 WASM 입력(기준 커밋·도구·Rust 패치 목록)만 든 사본이다. Studio·SDK 패치·프로필은 editor-tested에서 전체 editor 폴더로 덮어쓴다.
COPY --link --from=locks /wasm/upstream.lock.json ./editor/
COPY editor/pipeline.mjs editor/artifacts.mjs editor/fresh-sources.mjs editor/git-fetch.mjs ./editor/
RUN node editor/pipeline.mjs checkout
COPY editor/patches/wasm ./editor/patches/wasm
# Rust 패치를 적용한 원본. WASM 빌드(engine-build)와 Rust 시험(rust-lib-tests)이 여기서 갈라져 서로 기다리지 않는다
# (CI는 두 쪽을 별도 작업으로 동시에 돌린다).
RUN node editor/pipeline.mjs patch-wasm

FROM rhwp-source AS engine-build
# cargo 내려받기·target은 BuildKit 캐시에 둔다(이미지 층에 남지 않음). 패치가 바뀌면 rhwp만 다시 컴파일한다.
# DOCWORK_WASM_BUILD=fast는 화면 확인용(LTO 끔·codegen-units 16·opt-level 1·증분·wasm-opt 생략, 별도 target). 표시 파일 때문에 앱 준비·검사가 거부한다.
ARG DOCWORK_WASM_BUILD=release
# release WASM은 .wasm만 만들고 rhwp를 16개로 나눠 컴파일한다. 원본 기본값(rlib까지, 한 덩어리)은 CPU 하나만 써서 2배 걸린다
# (2026-12-23 Mac: 815초 → 373초). node-wasm도 같은 값을 물려받아야 컴파일한 것을 다시 쓴다.
ENV RHWP_WASM_CDYLIB_ONLY=1 CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16
RUN --mount=type=cache,id=docwork-rhwp-target-fast,target=/build/rhwp/target-fast,sharing=locked --mount=type=cache,id=docwork-cargo-registry,target=/opt/cargo/registry,sharing=locked --mount=type=cache,id=docwork-cargo-git,target=/opt/cargo/git,sharing=locked --mount=type=cache,id=docwork-rhwp-target,target=/build/rhwp/target,sharing=locked --mount=type=cache,id=docwork-wasm-pack,target=/root/.cache/.wasm-pack,sharing=locked node editor/pipeline.mjs wasm

# NAS 배포기는 CI가 만든 엔진으로 이 단계를 바꿔 끼워(--build-context engine-web=<폴더>) 컴파일하지 않는다.
FROM scratch AS engine-web
COPY --from=engine-build /build/rhwp/pkg/ /

FROM rhwp-source AS editor-toolchain
COPY --link --from=engine-web / ./rhwp/pkg/
WORKDIR /build/rhwp/rhwp-studio
RUN npm ci

FROM editor-toolchain AS editor-tested
WORKDIR /build
# editor 폴더 전체를 복사하면 이 단계와 무관한 파일(Rust 검사 스크립트·저장소 시험)만 바뀐 PR도 Studio 사슬을 다시 빌드한다.
# 이 단계가 읽는 것만 복사한다(pipeline.mjs·artifacts.mjs·patches/wasm은 앞 단계에 있다).
COPY editor/upstream.lock.json editor/check-toolchain.mjs editor/native.mjs ./editor/
COPY editor/patches/sdk ./editor/patches/sdk
COPY editor/patches/studio ./editor/patches/studio
COPY editor/tests/rhwp-font-lang-ids.test.mjs editor/tests/artifacts.test.mjs editor/tests/native.test.mjs editor/tests/sdk-patch.test.mjs ./editor/tests/
RUN node editor/check-toolchain.mjs && node editor/pipeline.mjs patch-studio

FROM editor-tested AS editor-nas
RUN node /build/editor/pipeline.mjs assets nas

FROM scratch AS nas-assets
COPY --from=editor-nas /artifacts/ /

FROM editor-tested AS editor-native
RUN node /build/editor/pipeline.mjs assets native

FROM scratch AS native-assets
COPY --from=editor-native /artifacts/ /

# Rust 회귀는 Studio·앱 검사 변경으로 재컴파일하지 않고, WASM release 빌드도 기다리지 않는다.
FROM rhwp-source AS rust-lib-tests
WORKDIR /build
COPY editor/rust-source.mjs editor/rust-lib.mjs ./editor/
RUN --mount=type=cache,id=docwork-cargo-registry,target=/opt/cargo/registry,sharing=locked --mount=type=cache,id=docwork-cargo-git,target=/opt/cargo/git,sharing=locked --mount=type=cache,id=docwork-rhwp-target,target=/build/rhwp/target,sharing=locked node /build/editor/rust-lib.mjs

FROM rust-lib-tests AS rust-tests
COPY editor/rust-integration.mjs ./editor/
RUN --mount=type=cache,id=docwork-cargo-registry,target=/opt/cargo/registry,sharing=locked --mount=type=cache,id=docwork-cargo-git,target=/opt/cargo/git,sharing=locked --mount=type=cache,id=docwork-rhwp-target,target=/build/rhwp/target,sharing=locked node /build/editor/rust-integration.mjs

# Clippy(-D warnings)는 원본 rhwp CI와 같은 세 명령이다(editor/rust-lint.mjs). 시험 target과 잠금을 다투지 않게 target 캐시를 따로 둔다.
FROM rhwp-source AS rust-lint
WORKDIR /build
COPY editor/rust-source.mjs editor/rust-lint.mjs ./editor/
ARG DOCWORK_CLIPPY_WARN_ONLY=
ARG DOCWORK_CLIPPY_SET=
RUN --mount=type=cache,id=docwork-cargo-registry,target=/opt/cargo/registry,sharing=locked --mount=type=cache,id=docwork-cargo-git,target=/opt/cargo/git,sharing=locked --mount=type=cache,id=docwork-rhwp-target-lint,target=/build/rhwp/target,sharing=locked node /build/editor/rust-lint.mjs

# Node용 WASM은 엔진 입력에만 달렸다. Studio 단계와 갈라 두어 Studio 패치만 바뀐 빌드는 이 층을 다시 쓴다.
FROM engine-build AS node-wasm
WORKDIR /build/rhwp
RUN --mount=type=cache,id=docwork-rhwp-target,target=/build/rhwp/target,sharing=locked --mount=type=cache,id=docwork-cargo-registry,target=/opt/cargo/registry,sharing=locked --mount=type=cache,id=docwork-cargo-git,target=/opt/cargo/git,sharing=locked --mount=type=cache,id=docwork-wasm-pack,target=/root/.cache/.wasm-pack,sharing=locked CARGO_BUILD_JOBS=6 node /build/editor/fresh-sources.mjs target/.docwork-wasm.json sh scripts/wasm-pack-locked.sh --target nodejs --out-dir pkg-node --no-opt

# editor-tested는 Node용 WASM(pkg-node)이 없어 이 두 행위 시험을 건너뛴다. 여기서 실제로 실행한다(제품 이미지에는 들어가지 않음).
FROM editor-tested AS studio-node-tests
WORKDIR /build/rhwp
COPY --from=node-wasm /build/rhwp/pkg-node ./pkg-node
RUN git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=60 show HEAD:samples/2010-01-06.hwp > samples/2010-01-06.hwp
WORKDIR /build/rhwp/rhwp-studio
# pkg-node가 없으면 두 시험은 건너뛴 채 통과한다.
RUN test -f ../pkg-node/rhwp.js && node --test tests/pending-char-shape.test.ts tests/mixed-char-format.test.ts

FROM editor-nas AS builder
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/index.html web/tsconfig.json web/vite.config.js ./
COPY web/src ./src
COPY web/scripts ./scripts
RUN mkdir -p vendor/rhwp-editor && cp /artifacts/sdk/*.* vendor/rhwp-editor/ && npm run build
RUN mkdir -p dist/rhwp/fonts dist/licenses \
    && cp -a /artifacts/studio/. dist/rhwp/ \
    && cp -a /artifacts/fonts/. dist/rhwp/fonts/ \
    && cp -a /artifacts/fonts/licenses/. dist/licenses/ \
    && cp /artifacts/manifest.json dist/editor-manifest.json \
    && cp /artifacts/LICENSE-rhwp.txt dist/licenses/rhwp-LICENSE \
    && cp /artifacts/fonts/FONTS.md dist/licenses/ \
    && cp /artifacts/fonts/SourceHanSerifK-OFL.txt dist/licenses/ \
    && node /build/web/scripts/check-static.mjs dist

FROM python:3.13-slim-bookworm AS runtime
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    DOCWORK_DOCUMENTS_DIR=/documents DOCWORK_DATA_DIR=/data DOCWORK_STATIC_DIR=/app/static HOME=/tmp
WORKDIR /app
COPY pyproject.toml src/constraints.txt ./
# Dependencies install against a stub package so code changes reinstall only docanalyzer itself.
RUN mkdir -p src/docanalyzer && touch src/docanalyzer/__init__.py \
    && pip install --no-cache-dir -c constraints.txt '.[web]' && mkdir /documents /data
COPY src ./src
RUN pip install --no-cache-dir --no-deps .
COPY --from=builder /build/web/dist ./static
# Last, so a new commit does not invalidate the layers above. /health reports it.
ARG DOCWORK_REVISION=
ENV DOCWORK_REVISION=$DOCWORK_REVISION
USER 1000:1000
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8787/health', timeout=3)"
CMD ["uvicorn", "docanalyzer.web.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8787", "--workers", "1", "--no-access-log", "--no-proxy-headers"]
