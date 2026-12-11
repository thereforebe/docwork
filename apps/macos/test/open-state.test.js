'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanPaths, droppedDocument, saveOpenDocuments, loadOpenDocuments, MAX_DOCUMENTS } = require('../open-state');

test('절대 경로의 HWP·HWPX·HML만 중복 없이 최대 개수까지 남긴다', () => {
  const many = Array.from({ length: MAX_DOCUMENTS + 5 }, (_, i) => `/doc/${i}.hwp`);
  assert.deepStrictEqual(cleanPaths(['/a/x.hwpx', '/a/x.hwpx', 'rel/y.hwp', '/a/z.pdf', 3, null, '/a/W.HWP', '/a/v.hml']),
    ['/a/x.hwpx', '/a/W.HWP', '/a/v.hml']);
  assert.strictEqual(cleanPaths(many).length, MAX_DOCUMENTS);
  assert.deepStrictEqual(cleanPaths('not a list'), []);
});

test('저장한 목록을 다시 읽고, 없어진 파일·깨진 저장 파일은 건너뛴다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-state-'));
  const file = path.join(dir, 'open-documents.json');
  const kept = path.join(dir, 'kept.hwpx');
  fs.writeFileSync(kept, '');
  saveOpenDocuments(file, [kept, path.join(dir, 'gone.hwp')]);
  assert.deepStrictEqual(loadOpenDocuments(file), [kept]);
  fs.writeFileSync(file, '{broken');
  assert.deepStrictEqual(loadOpenDocuments(file), []);
  assert.deepStrictEqual(loadOpenDocuments(path.join(dir, 'missing.json')), []);
  saveOpenDocuments(path.join(dir, 'no-such-dir', 'x.json'), [kept]); // 쓰기 실패는 예외 없이 넘어간다
});

test('쓰다 끊겨도 앞서 저장한 목록이 남는다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-state-'));
  const file = path.join(dir, 'open-documents.json');
  const kept = path.join(dir, 'kept.hwpx');
  fs.writeFileSync(kept, '');
  saveOpenDocuments(file, [kept]);
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (to, data) => { write(to, data.slice(0, 5)); throw new Error('끊김'); });
  saveOpenDocuments(file, ['/a/x.hwp']);
  assert.deepStrictEqual(loadOpenDocuments(file), [kept]);
});

test('끌어다 놓은 문서는 절대 경로의 HWP·HWPX 일반 파일만 받는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dropped-'));
  const file = path.join(dir, 'a.hwpx');
  fs.writeFileSync(file, 'x');
  fs.mkdirSync(path.join(dir, 'folder.hwp'));
  assert.strictEqual(droppedDocument(file), true);
  for (const bad of [path.join(dir, 'folder.hwp'), path.join(dir, 'gone.hwp'), 'a.hwpx', path.join(dir, 'a.pdf'), 3, null]) {
    assert.strictEqual(droppedDocument(bad), false, String(bad));
  }
  assert.strictEqual(droppedDocument('/dev/x.hwp', () => ({ isFile: () => false })), false);
});
