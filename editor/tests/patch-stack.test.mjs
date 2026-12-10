import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {readLock, sha256} from '../artifacts.mjs';

const AREAS = {wasmPatches: 'wasm', sdkPatches: 'sdk', studioPatches: 'studio'};

test('패치 파일과 lock 목록은 누락·중복 없이 일치한다', () => {
  const lock = readLock();
  const names = Object.keys(AREAS).flatMap(key => lock[key]);
  const files = Object.values(AREAS).flatMap(area =>
    readdirSync(new URL(`../patches/${area}/`, import.meta.url)).filter(n => n.endsWith('.patch')).map(n => `${area}/${n}`));
  assert.match(lock.rhwpCommit, /^[0-9a-f]{40}$/);
  assert.equal(new Set(names).size, names.length, '중복 패치 등록');
  assert.deepEqual([...names].sort(), files.sort(), '미등록 또는 누락 패치: 패치 파일을 더하거나 빼거나 이름을 바꾸면 editor/upstream.lock.json 목록과 docs/patch-stack.md 표를 같은 변경에서 고친다');
  const hashes = names.map(name => sha256(readFileSync(new URL('../patches/' + name, import.meta.url))));
  assert.equal(new Set(hashes).size, hashes.length, '내용이 같은 패치');
});

test('lock의 패치는 목록에 맞는 폴더에만 있다', () => {
  const lock = readLock();
  for (const [key, area] of Object.entries(AREAS)) {
    for (const name of lock[key]) assert.match(name, new RegExp(`^${area}/[^/]+\\.patch$`), `${key}: ${name}: 패치는 editor/patches/${area}/에 두고 lock에는 폴더를 포함한 이름으로 적는다`);
  }
  assert.deepEqual(readdirSync(new URL('../patches/', import.meta.url)).filter(n => n.endsWith('.patch')), [], 'editor/patches/ 바로 아래 패치는 어느 단계에도 적용되지 않는다');
});

test('Studio 패치 이름만 -studio.patch로 끝난다', () => {
  const lock = readLock();
  const wrong = [...lock.studioPatches.filter(n => !n.endsWith('-studio.patch')), ...lock.wasmPatches.filter(n => n.endsWith('-studio.patch'))];
  assert.deepEqual(wrong, [], 'Rust 패치는 editor/patches/wasm/<이름>.patch, 같은 기능의 화면 패치는 editor/patches/studio/<이름>-studio.patch로 나눈다');
});

test('Docker WASM 단계는 Rust 패치 폴더만 복사한다', () => {
  const docker = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  const beforeWasm = docker.slice(0, docker.indexOf('node editor/pipeline.mjs wasm'));
  const copied = [...beforeWasm.matchAll(/COPY editor\/patches\/(\S+)/g)].map(m => m[1]);
  assert.deepEqual(copied, ['wasm'], 'WASM 층에 Rust 패치 폴더 외의 패치 복사');
});

test('Docker WASM 단계의 lock 사본에는 SDK·Studio 목록이 없다', () => {
  const docker = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  assert.match(docker, /\{sdkPatches,studioPatches,studioTests,profiles,\.\.\.wasm\}/);
});

test('Studio 회귀 명령은 SDK 시험도 실행하고 SDK 패치가 그 기대 목록을 맞춘다(리뷰 9)', () => {
  const lock = readLock();
  assert.ok(lock.studioTests.includes('../npm/editor/tests/*.test.mjs'));
  const sdk = lock.sdkPatches.map(name => readFileSync(new URL('../patches/' + name, import.meta.url), 'utf8')).join('');
  assert.match(sdk, /^\+\+\+ b\/npm\/editor\/tests\/transport\.test\.mjs$/m);
});

test('lock의 모든 패치가 docs/patch-stack.md에 적혀 있다', () => {
  const lock = readLock();
  const doc = readFileSync(new URL('../../docs/patch-stack.md', import.meta.url), 'utf8');
  const missing = [...lock.wasmPatches, ...lock.sdkPatches, ...lock.studioPatches].filter(name => !doc.includes(name.split('/').pop()));
  assert.deepEqual(missing, [], '문서에 없는 패치: docs/patch-stack.md 표에 lock의 패치마다 한 줄을 적는다');
});
