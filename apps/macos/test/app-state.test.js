'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULT_SETTINGS, readJson, writeJson, cleanSettings, cleanRecent, addRecent, windowForOpen, DOC_NAME_MAX } = require('../app-state');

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
  // Studio 안에서 다른 문서로 바꾼 창은 원래 파일의 창이 아니다. 이름을 받은 창·여는 중인 창은 그 파일의 창이다.
  assert.deepStrictEqual(windowForOpen('/a/x.hwp', [{ ...doc, __docName: 'other.hwp' }]), {});
  const named = { ...doc, __docName: 'x.hwp' };
  assert.deepStrictEqual(windowForOpen('/a/x.hwp', [named]), { open: named });
  // 긴 이름은 main.js가 잘라 둔 이름과 비교한다.
  const long = '/a/' + '가'.repeat(DOC_NAME_MAX) + '.hwp', longWin = { __file: long, __docName: '가'.repeat(DOC_NAME_MAX) };
  assert.deepStrictEqual(windowForOpen(long, [longWin]), { open: longWin });
});
