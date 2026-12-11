// HWPX section XML의 글자를 XML 파서로 뽑는다. 정규식 <hp:t>([^<]*)</hp:t>는 <hp:tab/> 같은 안쪽 요소가 든 글자를 통째로 놓친다.
// 정규식은 &lt; 같은 엔터티도 풀지 않는다. Node에는 XML 파서가 없어서 이미 띄운 Electron 페이지의 DOMParser를 쓴다.
// 자체 점검은 apps/macos 폴더에서 npx electron scripts/hwpx-text.cjs로 돌린다.
'use strict';

// pageTexts는 문자열로 페이지에 보내져 페이지 안에서 실행된다. unit 요소마다 글자 하나를 돌려주고, unit의 기본값은 hp:p다.
// 안에 든 다른 unit의 글자는 뺀다. 예를 들어 표를 가진 문단은 표 칸 문단의 글자를 갖지 않는다.
// skip에 적은 요소 아래의 글자도 뺀다. 숨은 설명이나 덧말을 뺄 때 쓴다.
// within이 있으면 within 요소 안의 unit만 본다. unit이 null이면 within 요소마다 하나를 돌려주고, within도 없으면 문서 전체로 하나다.
// leaf면 다른 unit을 품은 unit을 뺀다. unit이 hp:t면 hp:t 요소마다 하나를 돌려준다.
function pageTexts(xml, { unit = 'hp:p', within = null, skip = [], tab = '\t', leaf = false } = {}) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('HWPX XML 파싱 실패');
  const roots = within ? [...doc.getElementsByTagName(within)] : [doc.documentElement];
  const skipped = (n) => { for (let a = n.parentNode; a && a.nodeType === 1; a = a.parentNode) if (skip.includes(a.nodeName)) return true; return false; };
  const units = (unit ? roots.flatMap((r) => [...r.getElementsByTagName(unit)]) : roots)
    .filter((u) => !(unit && skipped(u)) && !(leaf && u.getElementsByTagName(unit).length));
  const owned = (t, u) => {
    for (let a = t.parentNode; t !== u && a !== u; a = a.parentNode) if (a.nodeName === unit || skip.includes(a.nodeName)) return false;
    return true;
  };
  // hp:t 안의 글자 노드는 그대로 쓴다. <hp:tab/>은 tab으로, <hp:lineBreak/>는 줄바꿈으로 바꾸고, 형광펜 같은 다른 요소는 버린다.
  const text = (t) => [...t.childNodes].map((n) => n.nodeType === 3 ? n.data
    : n.nodeName === 'hp:tab' ? tab : n.nodeName === 'hp:lineBreak' ? '\n' : '').join('');
  return units.map((u) => (u.nodeName === 'hp:t' ? [u] : [...u.getElementsByTagName('hp:t')]).filter((t) => owned(t, u)).map(text).join(''));
}

/** webContents의 페이지에서 pageTexts를 실행한다. 반환은 문자열 배열(unit 또는 within 요소 순서). */
function hwpxTexts(webContents, xml, options = {}) {
  return webContents.executeJavaScript(`(${pageTexts})(${JSON.stringify(xml)}, ${JSON.stringify(options)})`);
}

module.exports = { hwpxTexts, pageTexts };

// Electron이 진입 스크립트를 불러올 때는 require.main이 이 모듈이 아니라서 실행 인자로 가린다.
if (require('node:path').basename(process.argv[1] ?? '') === 'hwpx-text.cjs') {
  const { app } = require('electron');
  const { checkWindow } = require('./check-env.cjs')();
  const assert = require('node:assert');
  app.whenReady().then(async () => {
    const win = checkWindow({ show: false });
    let code = 0;
    try {
      await win.loadURL('data:text/html,<p>');
      const xml = `<hs:sec xmlns:hs="s" xmlns:hp="p"><hp:p><hp:run><hp:t>a&amp;b<hp:tab width="1"/>c</hp:t><hp:t/></hp:run>
        <hp:run><hp:tbl><hp:tc><hp:subList><hp:p><hp:run><hp:t>칸&lt;1&gt;</hp:t></hp:run></hp:p></hp:subList></hp:tc></hp:tbl><hp:t>뒤</hp:t></hp:run></hp:p>
        <hp:p><hp:run><hp:t>x<hp:lineBreak/>y</hp:t><hp:dutmal><hp:t>덧</hp:t></hp:dutmal></hp:run></hp:p></hs:sec>`;
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml), ['a&b\tc뒤', '칸<1>', 'x\ny덧']);
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml, { skip: ['hp:dutmal'], tab: '>' }), ['a&b>c뒤', '칸<1>', 'x\ny']);
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml, { unit: 'hp:tc' }), ['칸<1>']);
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml, { unit: null }), ['a&b\tc칸<1>뒤x\ny덧']);
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml, { unit: null, within: 'hp:dutmal' }), ['덧']);
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml, { leaf: true }), ['칸<1>', 'x\ny덧']);
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml, { unit: 'hp:t' }), ['a&b\tc', '', '칸<1>', '뒤', 'x\ny', '덧']);
      assert.deepStrictEqual(await hwpxTexts(win.webContents, xml, { skip: ['hp:tbl'] }), ['a&b\tc뒤', 'x\ny덧']);
      await assert.rejects(hwpxTexts(win.webContents, '<hp:p>')); // 페이지 예외는 Electron이 일반 문구로 바꿔 전한다
      console.log(JSON.stringify({ ok: true }));
    } catch (e) {
      console.error(e); code = 1;
    } finally {
      win.destroy(); app.exit(code);
    }
  });
}
