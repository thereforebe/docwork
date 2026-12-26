import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function loadHost(newDocument, {closeWindow, pickSaveFile, saveFile, openDroppedFile, open, initialized = true, studioFailed} = {}) {
  const source = readFileSync(new URL('../../packages/native-host/host.js', import.meta.url), 'utf8')
    .replace("import { createStudio } from './sdk/index.js';", 'const createStudio = globalThis.__createStudio;');
  const file = join(mkdtempSync(join(tmpdir(), 'native-host-')), 'host.mjs');
  writeFileSync(file, source);
  const calls = {closed: 0, windowClosed: 0, loaded: [], errors: [], files: [], ready: 0, failed: []};
  let studioCloseHandler, studioPicker, studioDrop, loadFile, handle = null, next = null;
  let command;
  const timers = [], watchers = new Set();
  let dialog = null; // Studio 대화상자(modal-overlay)
  const listeners = {}, element = () => ({style: {}, textContent: '', addEventListener() {}});
  const nodes = {error: element(), 'error-text': element(), 'error-close': element(),
    empty: {...element(), classList: {add() {}, remove() {}}, addEventListener: (type, fn) => { listeners[type] = fn; }}, 'empty-new': {...element(), focus() {}}, 'empty-open': element()};
  const studio = {
    element: {contentDocument: {title: 'rhwp-studio', head: {}, body: {}, querySelector: () => dialog},
      contentWindow: {DOMException, rhwpStudio: {close: {setHandler: (fn) => { studioCloseHandler = fn; }}, files: {setPicker: (picker) => { studioPicker = picker; }, getHandle: () => handle, setNextHandle: (h) => { next = h; }, setDropHandler: (fn) => { studioDrop = fn; }}}}},
    loadFile: async (bytes, name) => { const opened = next; next = null; if (name === 'bad.hwp') throw new Error('손상'); await open?.(name); handle = opened; calls.loaded.push(name); if (name === 'slow.hwp') throw new Error('시간 초과'); },
    newDocument,
    getRendererDiagnostics: async () => ({initialized}),
    commands: {execute: async () => ({ok: true})},
  };
  Object.assign(globalThis, {
    window: {hwpHost: {onLoadFile: (fn) => { loadFile = fn; }, onCommand: (fn) => { command = fn; }, setTitle() {}, documentClosed: () => calls.closed++, studioReady: () => calls.ready++,
      ...(studioFailed ? {studioFailed: (e) => calls.failed.push(e.message)} : {}),
      ...(closeWindow ? {closeWindow: () => calls.windowClosed++} : {}),
      ...(pickSaveFile ? {pickSaveFile, saveFile, setFile: (id) => calls.files.push(id)} : {}),
      ...(openDroppedFile ? {openDroppedFile} : {})}},
    document: {getElementById: (id) => nodes[id]},
    location: {href: 'http://localhost/'},
    MutationObserver: class { constructor(fn) { this.fn = fn; } observe() { watchers.add(this.fn); } disconnect() { watchers.delete(this.fn); } },
    fetch: async () => ({ok: false}),
    setInterval: (fn) => { timers.push(fn); },
    __createStudio: async () => studio,
  });
  const origError = console.error;
  console.error = (e) => calls.errors.push(e);
  try {
    await import(pathToFileURL(file).href);
    await Promise.resolve();
  } finally { console.error = origError; }
  const run = async () => {
    console.error = (e) => calls.errors.push(e);
    try { await command('file:close').catch(() => {}); } finally { console.error = origError; }
  };
  const setDialog = (on) => { dialog = on ? {} : null; for (const fn of [...watchers]) fn(); };
  return {calls, run, nodes, setDialog, dropOnStart: (name) => listeners.drop({preventDefault() {}, dataTransfer: {files: [{name}]}}), studioClose: () => studioCloseHandler(), picker: () => studioPicker, handle: () => handle, newDocument: () => { handle = null; timers.forEach((fn) => fn()); }, load: (name, id) => loadFile(name, new Uint8Array(), id), drop: (file) => studioDrop(file)};
}

test('닫기는 새 문서 교체가 끝나기 전에는 복구 기준을 지우지 않고, 끝나면 한 번 지운다', async () => {
  let finish;
  const h = await loadHost(() => new Promise((resolve) => { finish = resolve; }));
  const pending = h.run();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(h.calls.closed, 0, '미저장 확인 대기 중');
  finish({pageCount: 1});
  await pending;
  assert.equal(h.calls.closed, 1);
  assert.equal(h.calls.errors.length, 0);
});

test('미저장 확인에서 취소하면 복구 기준과 화면 오류가 그대로다', async () => {
  const h = await loadHost(async () => { throw new Error('문서 생성이 취소되었습니다.'); });
  await h.run();
  assert.equal(h.calls.closed, 0);
  assert.equal(h.calls.errors.length, 0);
  assert.notEqual(h.nodes.error.style.display, 'block');
});

test('새 문서 생성이 실패하면 오류를 알리고 복구 기준은 지우지 않는다', async () => {
  const h = await loadHost(async () => { throw new Error('Editor initialization failed'); });
  await h.run();
  assert.equal(h.calls.closed, 0);
  assert.equal(h.nodes.error.style.display, 'block');
  assert.match(h.nodes['error-text'].textContent, /Editor initialization failed/);
});

test('iPad(창 닫기 없음)는 닫은 뒤 열린 문서 없음 화면을 띄운다', async () => {
  const h = await loadHost(async () => ({pageCount: 1}));
  await h.run();
  assert.equal(h.calls.closed, 1);
  assert.equal(h.nodes.empty.style.display, 'flex');
});

test('macOS는 닫은 뒤 창을 닫고 빈 화면은 띄우지 않는다', async () => {
  const h = await loadHost(async () => ({pageCount: 1}), {closeWindow: true});
  await h.run();
  assert.equal(h.calls.windowClosed, 1);
  assert.notEqual(h.nodes.empty.style.display, 'flex');
});

test('Studio 메뉴의 문서 닫기도 앱 닫기와 같이 마무리한다', async () => {
  const h = await loadHost(async () => ({pageCount: 1}), {closeWindow: true});
  await new Promise((r) => setTimeout(r, 10));
  h.studioClose();
  assert.equal(h.calls.closed, 1);
  assert.equal(h.calls.windowClosed, 1);
});

const save = async (handle, bytes) => { const w = await handle.createWritable(); await w.write(new Blob([new Uint8Array(bytes)])); await w.close(); };
const tick = () => new Promise((r) => setTimeout(r, 10));

test('macOS: 앱이 연 파일의 핸들을 문서에 붙이고, 저장은 이름이 아니라 그 파일 번호에 쓴다', async () => {
  const written = [];
  const h = await loadHost(async () => ({pageCount: 1}), {pickSaveFile: async () => null, saveFile: async (id, bytes) => { written.push([id, bytes.length]); return id !== 9; }});
  await tick();
  await h.load('a.hwpx', 1);
  const first = h.handle();
  await h.load('a.hwpx', 2);
  await save(h.handle(), [1, 2]);
  await save(first, [1]);
  assert.deepEqual(written, [[2, 2], [1, 1]], '같은 이름이어도 각자의 파일');
  assert.deepEqual([await first.isSameEntry(h.handle()), await first.isSameEntry(first)], [false, true]);
  assert.deepEqual(h.calls.files, [1, 2]);
  await h.load('b.hwpx', 9);
  await assert.rejects(save(h.handle(), [1]), /저장하지 못했습니다/);
  // 열지 못했으면 앱에 지금 문서의 파일(없음)을 알려, 같은 파일을 다시 열 수 있게 한다.
  h.calls.files.length = 0;
  await h.load('bad.hwp', 3).catch(() => {});
  assert.deepEqual(h.calls.files, [9]);
  // 기다리는 시간이 지난 뒤 열린 문서도 자기 파일에 붙는다.
  h.calls.files.length = 0;
  await h.load('slow.hwp', 5).catch(() => {});
  assert.deepEqual([h.handle().id, h.calls.files], [5, [5]]);
  // 새 문서로 바뀌면 파일이 없다고 한 번만 알린다.
  h.newDocument();
  h.newDocument();
  assert.deepEqual(h.calls.files, [5, null]);
});

test('macOS 저장 대화상자: 고른 파일의 핸들을 주고, 취소하면 Studio가 아는 AbortError를 낸다', async () => {
  let picked = {id: 4, name: '고른 이름.hwp'};
  const h = await loadHost(async () => ({pageCount: 1}), {pickSaveFile: async () => picked, saveFile: async () => true});
  await tick();
  assert.equal((await h.picker().showSaveFilePicker({suggestedName: 'a.hwp'})).name, '고른 이름.hwp');
  picked = null;
  await assert.rejects(h.picker().showSaveFilePicker({suggestedName: 'a.hwp'}), (e) => e instanceof DOMException && e.name === 'AbortError');
});

test('끌어다 놓은 문서: macOS는 경로로 새 창에 열고, 경로가 없으면 이 화면에 열며 바로 저장 대상에서 뺀다', async () => {
  const file = {name: 'a.hwpx', arrayBuffer: async () => new ArrayBuffer(1)};
  const mac = await loadHost(async () => ({pageCount: 1}), {openDroppedFile: () => true});
  await new Promise((r) => setTimeout(r, 10));
  await mac.drop(file);
  assert.deepEqual(mac.calls.loaded, [], '새 창에서 연다');

  const h = await loadHost(async () => ({pageCount: 1}), {openDroppedFile: () => false, pickSaveFile: async () => null, saveFile: async () => true});
  await tick();
  await h.load('a.hwpx', 1);
  await h.drop(file);
  assert.deepEqual(h.calls.loaded, ['a.hwpx', 'a.hwpx'], 'Finder로 연 것과 끌어다 놓아 연 것');
  assert.equal(h.calls.closed, 1, '재시작 복구 기준을 지운다');
  assert.equal(h.handle(), null, '같은 이름이어도 Finder 파일에 쓰지 않는다');
});

test('시작 화면에서 연 암호 문서: 암호 창이 뜨면 비켜나고, 취소하면 돌아오며, 열리면 닫힌다', async () => {
  let answer;
  const h = await loadHost(async () => ({pageCount: 1}), {open: () => { h.setDialog(true); return new Promise((resolve, reject) => { answer = {resolve, reject}; }); }});
  const shown = () => h.nodes.empty.style.display === 'flex';
  await h.run();
  assert.equal(shown(), true, '문서를 닫은 뒤');
  for (const [end, after] of [['reject', true], ['resolve', false]]) {
    const opening = h.load('암호.hwp', 1).catch(() => {});
    await tick();
    assert.equal(shown(), false, '암호 창이 시작 화면에 가림');
    h.setDialog(false);
    answer[end](new Error('문서 열기가 취소되었습니다.'));
    await opening;
    assert.equal(shown(), after, end);
  }
});

test('시작 화면에서 연 문서가 열리지 않으면 시작 화면으로 돌아가고, 시간 초과면 늦게 열릴 수 있으므로 덮지 않는다', async () => {
  for (const [message, back] of [['손상된 문서', true], ['Request timeout: loadFile', false]]) {
    const h = await loadHost(async () => ({pageCount: 1}), {open: async () => { h.setDialog(true); h.setDialog(false); throw new Error(message); }});
    await h.run();
    await h.load('암호.hwp', 1).catch(() => {});
    assert.equal(h.nodes.empty.style.display === 'flex', back, message);
  }
});

test('시작 화면에 놓은 HWP·HWPX·HML을 앱에 맡기고, 문서가 열릴 때까지 시작 화면을 그대로 둔다', async () => {
  const dropped = [];
  const h = await loadHost(async () => ({pageCount: 1}), {openDroppedFile: (file) => { dropped.push(file.name); return true; }});
  await h.run();
  for (const name of ['a.hwp', 'b.HWPX', 'c.hml', 'd.pdf']) h.dropOnStart(name);
  await tick();
  assert.deepEqual(dropped, ['a.hwp', 'b.HWPX', 'c.hml']);
  assert.equal(h.nodes.empty.style.display, 'flex');
});

test('Studio 대화상자를 둔 채 문서를 닫아도 시작 화면이 보인다', async () => {
  const h = await loadHost(async () => ({pageCount: 1}));
  h.setDialog(true);
  await h.run();
  assert.equal(h.nodes.empty.style.display, 'flex');
});

test('엔진까지 준비된 뒤에만 준비됐다고 알리고, 받지 못하면 앱(iPad)에 맡기거나 화면에 알린다', async () => {
  for (const [initialized, studioFailed, ready, shown, failed] of [[true, true, 1, false, 0], [false, false, 0, true, 0], [false, true, 0, false, 1]]) {
    const h = await loadHost(async () => ({pageCount: 1}), {initialized, studioFailed});
    await tick();
    assert.deepEqual([h.calls.ready, h.nodes.error.style.display === 'block', h.calls.failed.length], [ready, shown, failed], `엔진 ${initialized}, 앱 ${studioFailed}`);
  }
});
