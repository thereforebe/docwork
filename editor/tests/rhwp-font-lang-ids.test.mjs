// 한컴 문서는 언어별 목록 순서가 달라, 한글 목록 ID 하나를 모든 언어에 쓰면 기호(○)가 같은 번호의 다른 글꼴이 된다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const NAME = '휴먼명조';

test('전체 언어 글꼴 ID는 언어별 목록을 따른다', { skip: !process.env.RHWP_FIXTURE }, async () => {
  const pkg = join(process.env.RHWP_FIXTURE, 'pkg');
  const m = await import(pathToFileURL(join(pkg, 'rhwp.js')).href);
  globalThis.measureTextWidth = (_font, text) => text.length * 10;
  m.initSync({ module: readFileSync(join(pkg, 'rhwp_bg.wasm')) });
  const doc = m.HwpDocument.createEmpty();
  doc.createBlankDocument();
  doc.insertText(0, 0, 0, '○ 가나 Ab');
  const ko = doc.findOrCreateFontIdForLang(0, NAME);
  const families = (offset) => JSON.parse(doc.getCharPropertiesAt(0, 0, offset)).fontFamilies;
  doc.applyCharFormat(0, 0, 0, 7, JSON.stringify({ fontId: ko }));
  assert.notEqual(families(0)[5], NAME, '한글 목록 ID를 모든 언어에 쓰면 기호 글꼴이 달라진다');

  const ids = Array.from(doc.findOrCreateFontIds(NAME));
  assert.equal(ids[0], ko, '있는 글꼴은 다시 등록하지 않는다');
  assert.deepEqual(Array.from(doc.findOrCreateFontIds(NAME)), ids);
  doc.applyCharFormat(0, 0, 0, 7, JSON.stringify({ fontIds: ids }));
  assert.deepEqual(families(0), Array(7).fill(NAME), '○(기호)');
  assert.deepEqual(families(2), Array(7).fill(NAME), '한글');
  for (const bytes of [doc.exportHwp(), doc.exportHwpx()]) {
    const saved = new m.HwpDocument(bytes);
    assert.deepEqual(JSON.parse(saved.getCharPropertiesAt(0, 0, 0)).fontFamilies, Array(7).fill(NAME), '저장 왕복');
  }
});
