'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULT_SETTINGS, readJson, writeJson, cleanSettings, cleanRecent, addRecent, fileIdFor, recentByName, windowForOpen } = require('../app-state');

test('설정은 허용 값만 남기고 나머지는 기본값이다', () => {
  assert.deepStrictEqual(cleanSettings(null), DEFAULT_SETTINGS);
  assert.deepStrictEqual(cleanSettings({ startup: 'new', recentLimit: 20, extra: 1 }), { startup: 'new', recentLimit: 20 });
  assert.deepStrictEqual(cleanSettings({ startup: 'restore', recentLimit: 7 }), DEFAULT_SETTINGS);
});

test('최근 문서는 절대 경로의 HWP·HWPX만, 같은 경로 하나, 새것부터, 개수 제한', () => {
  const list = cleanRecent([
    { path: '/a/old.hwp', at: 1 }, { path: '/a/new.hwpx', at: 5 }, { path: '/a/old.hwp', at: 3 },
    { path: 'rel.hwp', at: 9 }, { path: '/a/x.pdf', at: 9 }, null, { path: '/a/noat.hwpx' },
  ], 10);
  assert.deepStrictEqual(list, [{ path: '/a/new.hwpx', at: 5 }, { path: '/a/old.hwp', at: 1 }, { path: '/a/noat.hwpx', at: 0 }]);
  assert.strictEqual(cleanRecent(list, 2).length, 2);
  assert.deepStrictEqual(addRecent(list, '/a/old.hwp', 9, 10)[0], { path: '/a/old.hwp', at: 9 });
  assert.strictEqual(addRecent(list, '/a/old.hwp', 9, 10).length, 3);
});

test('JSON 읽기·쓰기 실패는 예외 없이 넘어간다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-state-'));
  const file = path.join(dir, 's.json');
  assert.strictEqual(readJson(file), null);
  assert.strictEqual(writeJson(file, { a: 1 }), true);
  assert.deepStrictEqual(readJson(file), { a: 1 });
  fs.writeFileSync(file, '{broken');
  assert.strictEqual(readJson(file), null);
  assert.strictEqual(writeJson(path.join(dir, 'none', 'x.json'), {}), false);
});

test('열기는 그 파일을 연 창, 다시 쓸 빈 창, 새 창 순서로 고른다', () => {
  const doc = { __file: '/a/x.hwp', __loaded: true }, blank = { __blank: true, __loaded: true }, loading = { __blank: true };
  assert.deepStrictEqual(windowForOpen('/a/x.hwp', [blank, doc]), { open: doc });
  assert.deepStrictEqual(windowForOpen('/a/y.hwp', [loading, doc, blank]), { blank });
  assert.deepStrictEqual(windowForOpen('/a/y.hwp', [doc]), {});
  // 다른 폴더의 같은 이름 파일은 다른 파일이다. 새 문서로 바꾼 창(__file 없음)은 원래 파일의 창이 아니다.
  assert.deepStrictEqual(windowForOpen('/b/x.hwp', [doc]), {});
  assert.deepStrictEqual(windowForOpen('/a/x.hwp', [{ ...doc, __file: null }]), {});
});

test('파일 번호는 경로마다 하나이고, 같은 이름의 다른 파일은 번호가 다르다', () => {
  const files = new Map();
  assert.strictEqual(fileIdFor(files, '/a/x.hwp'), 1);
  assert.strictEqual(fileIdFor(files, '/b/x.hwp'), 2);
  assert.strictEqual(fileIdFor(files, '/a/x.hwp'), 1);
  assert.strictEqual(files.get(2), '/b/x.hwp');
});

test('이름으로 최근 문서를 찾을 때 같은 이름이 둘이면 고르지 않는다', () => {
  const list = [{ path: '/a/x.hwp' }, { path: '/a/y.hwp' }, { path: '/b/x.hwp' }];
  assert.strictEqual(recentByName(list, 'y.hwp'), '/a/y.hwp');
  assert.strictEqual(recentByName(list, 'x.hwp'), null);
  assert.strictEqual(recentByName(list, 'z.hwp'), null);
});

test('설정 쓰기가 도중에 실패해도 이전 파일을 그대로 두고 임시 파일을 남기지 않는다', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-state-'));
  const file = path.join(dir, 'settings.json');
  assert.strictEqual(writeJson(file, { startup: 'new' }), true);
  const real = fs.writeFileSync;
  fs.writeFileSync = (target, data) => { real(target, String(data).slice(0, 3)); throw new Error('디스크 가득 참'); };
  try {
    assert.strictEqual(writeJson(file, { startup: 'start', recentLimit: 20 }), false);
  } finally { fs.writeFileSync = real; }
  assert.deepStrictEqual(readJson(file), { startup: 'new' });
  assert.deepStrictEqual(fs.readdirSync(dir), ['settings.json']);
});
