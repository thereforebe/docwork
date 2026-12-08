'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanPaths, saveOpenDocuments, loadOpenDocuments, MAX_DOCUMENTS } = require('../open-state');

test('절대 경로의 HWP·HWPX만 중복 없이 최대 개수까지 남긴다', () => {
  const many = Array.from({ length: MAX_DOCUMENTS + 5 }, (_, i) => `/doc/${i}.hwp`);
  assert.deepStrictEqual(cleanPaths(['/a/x.hwpx', '/a/x.hwpx', 'rel/y.hwp', '/a/z.pdf', 3, null, '/a/W.HWP']),
    ['/a/x.hwpx', '/a/W.HWP']);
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
