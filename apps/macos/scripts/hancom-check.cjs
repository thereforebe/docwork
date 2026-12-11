// 한컴 단축키·새 문서 기본 용지 점검(Electron, 실제 앱 페이지, CDP 키): ⌘Y 줄 지우기·⌘Z 복구·⌘N,T 표 만들기,
// 편집 용지(F7) 가로를 "새 문서의 기본값"으로 저장 → 새 문서·다시 읽은 뒤 새 문서 가로, 본문 상용구 뒤에도 용지 유지,
// 표 상용구(빈헤드) 뒤 커서가 표 뒤에 있고 캐럿이 표 아래 줄(입력한 글자 자리)에 그려지는지,
// 그 표 뒤 글자 편집(입력·Backspace·←·Delete·IME 조합·Enter, 선택 굵게·잘라내기)이 한 칸 어긋나지 않는지,
// 그 표 마지막 셀에서 →·↓가 표 바로 뒤로 나가는지, 표 바로 뒤 붙여넣기(한 문단·여러 문단·바깥 HTML)가 제자리에 들어가고
// 붙인 뒤 캐럿이 맞는지, 빈 줄이 든 블록에 ⌘]·⌘Z가 듣는지.
// 실행: npx electron scripts/hancom-check.cjs <상용구.json>   (준말 '동'이 본문 상용구인 파일, import-hwp-autotext.mjs로 만듦)
'use strict';
require('./fresh-build.cjs')('apps/macos/static');
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');
const { hwpxTexts } = require('./hwpx-text.cjs');

const AUTOTEXT = process.argv[2];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const MOD = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const VK = { F7: 118, Escape: 27, Backspace: 8, Delete: 46, Enter: 13, End: 35, ArrowLeft: 37, ArrowRight: 39, ArrowDown: 40, ']': 221 };
const CODE = { ']': 'BracketRight' };

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'hancom-check-'))); // 설정(localStorage)을 깨끗이 시작
app.whenReady().then(async () => {
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47962);
  const win = new BrowserWindow({ show: false, width: 1400, height: 1000,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  const key = async (spec) => {
    const parts = spec.split('+'), k = parts.pop();
    const base = { key: k, code: CODE[k] ?? (k.length === 1 ? 'Key' + k.toUpperCase() : k),
      windowsVirtualKeyCode: VK[k] ?? k.toUpperCase().charCodeAt(0), modifiers: parts.reduce((m, p) => m | MOD[p], 0) };
    for (const type of ['rawKeyDown', 'keyUp']) await dbg.sendCommand('Input.dispatchKeyEvent', { type, ...base });
    await wait(400);
  };
  const studio = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
  const host = (js) => win.webContents.executeJavaScript(js);
  const focus = () => studio().executeJavaScript(`document.querySelector('textarea').focus(), true`);
  const newDoc = async () => {
    await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500));
      await window.__hwpStudio.newDocument({ skipUnsavedGuard: true }); })()`);
    await wait(1500);
    await focus();
  };
  const state = async () => {
    const b64 = await host(`(async () => { const b = await window.__hwpStudio.exportHwpx();
      let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
    const file = path.join(os.tmpdir(), `hancom-check-${process.pid}.hwpx`);
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml']).toString();
    return { xml, text: (await hwpxTexts(win.webContents, xml, { unit: 'hp:t' })).join('|'),
      page: (xml.match(/<hp:pagePr[^>]*>/) || [''])[0] + (xml.match(/<hp:margin [^>]*>/) || [''])[0] };
  };
  const r = { console: [] };
  win.webContents.on('console-message', (e) => { const m = String(e.message ?? e); if (/error|Dispatcher/i.test(m)) r.console.push(m.slice(0, 200)); });
  try {
    await win.loadURL(`${origin}/index.html`);
    await newDoc();
    r.defaultPage = (await state()).page;
    await dbg.sendCommand('Input.insertText', { text: 'abc def' });
    await key('Meta+y');
    r.deleteLine = (await state()).text; // ''
    await key('Meta+z');
    r.undo = (await state()).text; // 'abc def'
    r.bodyBefore = await studio().executeJavaScript('document.body.children.length');
    await key('Meta+n'); await key('t');
    r.tablePicker = await studio().executeJavaScript(`[...document.body.children].slice(${r.bodyBefore}).some((e) => e.textContent.includes('표 만들기'))`);
    await key('Escape');
    await focus();
    if (AUTOTEXT) { // 세로 용지: 표가 단 너비를 채워 표 뒤 글자는 표 아래 줄에 놓인다
      await studio().executeJavaScript(`localStorage.setItem('rhwp-autotext-v1', ${JSON.stringify(fs.readFileSync(AUTOTEXT, 'utf8'))}), true`);
      const caret = () => studio().executeJavaScript(`(() => { const r = document.querySelector('.caret').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; })()`);
      await newDoc();
      await dbg.sendCommand('Input.insertText', { text: '빈헤드' });
      await key('Alt+i'); await wait(600);
      r.caretAfterTable = await caret();
      await dbg.sendCommand('Input.insertText', { text: 'x' }); await wait(500);
      r.typedAfterTable = /<hp:tbl[\s\S]*>x</.test((await state()).xml);
      await key('Backspace'); await wait(800);
      r.caretTypingLine = await caret(); // 글자를 넣은 뒤 Backspace한 캐럿 = 실제 입력 줄
      // 표 뒤 글자 편집: 캐럿은 표를 한 칸으로 세고 본문 글자 API는 표를 세지 않는다(한 칸 어긋나면 x가 남거나 엉뚱한 글자가 지워짐)
      const tail = async () => { // 표와 같은 문단의 표 뒤 글자들, 다음 문단 글자
        const { xml } = await state();
        const texts = (s) => [...(s || '').matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((m) => m[1]).join('');
        const m = xml.match(/<\/hp:tbl>([\s\S]*?)<\/hp:p>([\s\S]*?<\/hp:p>)?/);
        return m ? texts(m[1]) + (m[2] ? '/' + texts(m[2]) : '') : 'no-table';
      };
      const type = async (t) => { await dbg.sendCommand('Input.insertText', { text: t }); await wait(500); };
      r.afterTableEdit = [await tail()]; // 'x'를 Backspace로 지움 → ''
      await type('yz'); await key('ArrowLeft'); await key('Backspace'); await type('Q');
      r.afterTableEdit.push(await tail()); // 'Qz'
      await key('Delete'); r.afterTableEdit.push(await tail()); // 'Q'
      await key('ArrowLeft'); // 표 바로 뒤에서 IME 조합
      await dbg.sendCommand('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 }); await wait(300);
      await dbg.sendCommand('Input.imeSetComposition', { text: '하', selectionStart: 1, selectionEnd: 1 }); await wait(300);
      await type('한'); r.afterTableEdit.push(await tail()); // '한Q'
      await key('Shift+ArrowLeft'); await key('Meta+b'); // '한'만 굵게
      const bold = await (async () => {
        const b64 = await host(`(async () => { const b = await window.__hwpStudio.exportHwpx();
          let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
        const file = path.join(os.tmpdir(), `hancom-check-${process.pid}.hwpx`);
        fs.writeFileSync(file, Buffer.from(b64, 'base64'));
        const header = execFileSync('unzip', ['-p', file, 'Contents/header.xml']).toString();
        const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml']).toString();
        const isBold = (id) => /<hh:bold\/>/.test((header.match(new RegExp(`<hh:charPr id="${id}"[\\s\\S]*?</hh:charPr>`)) || [''])[0]);
        const after = xml.slice(xml.lastIndexOf('<hp:run', xml.indexOf('<hp:tbl'))) // 표가 든 run부터, 표 안 글자는 뺌
          .replace(/<hp:tbl[\s\S]*<\/hp:tbl>/, '');
        return [...after.matchAll(/<hp:run charPrIDRef="(\d+)"[^>]*>(?:(?!<\/hp:run>)[\s\S])*?<hp:t>([^<]+)<\/hp:t>/g)]
          .map((m) => `${m[2]}${isBold(m[1]) ? '*' : ''}`).join('');
      })();
      r.afterTableEdit.push(bold); // '한*Q'
      win.webContents.cut(); await wait(500); r.afterTableEdit.push(await tail()); // 'Q' (앱 메뉴 잘라내기와 같은 경로)
      await key('Enter'); r.afterTableEdit.push(await tail()); // '/Q'
      // 마지막 셀에서 →·↓는 같은 문단의 표 바로 뒤로 나간다
      r.tableExit = [];
      for (const [k, ch] of [['ArrowRight', 'R'], ['ArrowDown', 'D']]) {
        await newDoc();
        await dbg.sendCommand('Input.insertText', { text: '빈헤드' });
        await key('Alt+i'); await wait(600);
        for (let i = 0; i < 2; i++) { // 앞선 표 고르기 창을 닫은 뒤 첫 클릭은 흘려질 수 있다
          for (const type of ['mousePressed', 'mouseReleased']) await dbg.sendCommand('Input.dispatchMouseEvent',
            { type, x: r.caretTypingLine.x + 200, y: r.caretTypingLine.y - 20, button: 'left', clickCount: 1 });
          await wait(400);
        }
        await key('ArrowDown'); await key('End'); await key(k); // 클릭은 가운데 행, ↓로 마지막 행
        await dbg.sendCommand('Input.insertText', { text: ch }); await wait(500);
        r.tableExit.push(new RegExp(`</hp:tbl>(<[^>]*>)*<hp:t>${ch}<`).test((await state()).xml));
      }
      // 표 뒤 붙여넣기: 캐럿(논리 오프셋)과 붙여넣기 오프셋이 한 칸 어긋나지 않는다.
      // 붙인 뒤 'Q'를 쳐서 붙여넣기가 돌려준 캐럿 위치까지 본다.
      const copyIt = async () => { win.webContents.copy(); await wait(400); };
      const pasteIt = async () => { win.webContents.paste(); await wait(800); };
      // 선택이 있으면 →가 끝 쪽으로 한 칸 더 가므로 n은 표 바로 뒤까지 ←를 누를 횟수에서 그만큼 뺀 값
      const afterTable = async (n) => { await key('ArrowRight'); for (let i = 0; i < n; i++) await key('ArrowLeft'); };
      r.pasteAfterTable = [];
      await newDoc(); // 한 문단 글자: 'z'를 복사해 끝과 표 바로 뒤에 붙인다
      await dbg.sendCommand('Input.insertText', { text: '빈헤드' });
      await key('Alt+i'); await wait(600);
      await type('xyz'); await key('Shift+ArrowLeft'); await copyIt();
      await key('ArrowRight'); await pasteIt(); r.pasteAfterTable.push(await tail()); // 'xyzz'
      await afterTable(4); await pasteIt(); await type('Q'); r.pasteAfterTable.push(await tail()); // 'zQxyzz'
      await newDoc(); // 여러 문단 글자: 'y¶uv'를 표 바로 뒤에 붙인다
      await dbg.sendCommand('Input.insertText', { text: '빈헤드' });
      await key('Alt+i'); await wait(600);
      await type('xy'); await key('Enter'); await type('uv');
      for (let i = 0; i < 4; i++) await key('Shift+ArrowLeft');
      await copyIt(); await afterTable(2); await pasteIt(); await type('Q');
      r.pasteAfterTable.push(await tail()); // 'y/uvQxy'
      await newDoc(); // 바깥 HTML 한 문단: 'HH'를 표 바로 뒤에 붙인다
      await dbg.sendCommand('Input.insertText', { text: '빈헤드' });
      await key('Alt+i'); await wait(600);
      await type('xy'); await afterTable(2);
      await studio().executeJavaScript(`(() => { const h = (e) => { e.stopImmediatePropagation(); e.preventDefault();
        e.clipboardData.setData('text/html', '<p>HH</p>'); e.clipboardData.setData('text/plain', 'HH'); document.removeEventListener('copy', h, true); };
        document.addEventListener('copy', h, true); return true; })()`);
      await copyIt(); // 앱 밖(워드 등)에서 복사한 것처럼 표식 없는 HTML만 클립보드에 둔다
      await pasteIt(); await type('Q'); r.pasteAfterTable.push(await tail()); // 'HHQxy'
      // 빈 줄이 든 블록도 ⌘]로 글자 크기가 바뀌고 ⌘Z로 돌아온다
      await newDoc();
      await dbg.sendCommand('Input.insertText', { text: 'abc' }); await key('Enter'); await key('Enter');
      await dbg.sendCommand('Input.insertText', { text: 'def' });
      const heights = async () => {
        const b64 = await host(`(async () => { const b = await window.__hwpStudio.exportHwpx();
          let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
        const file = path.join(os.tmpdir(), `hancom-check-${process.pid}.hwpx`);
        fs.writeFileSync(file, Buffer.from(b64, 'base64'));
        const header = execFileSync('unzip', ['-p', file, 'Contents/header.xml']).toString();
        const size = new Map([...header.matchAll(/<hh:charPr id="(\d+)" height="(\d+)"/g)].map((m) => [m[1], m[2]]));
        const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml']).toString();
        // 문단마다 마지막 글자 모양(빈 줄은 그 줄의 모양)
        return [...xml.matchAll(/<hp:p [\s\S]*?<\/hp:p>/g)].map((m) => size.get([...m[0].matchAll(/charPrIDRef="(\d+)"/g)].pop()[1])).join(',');
      };
      r.emptyLineSize = [await heights()];
      await key('Meta+a'); await key('Meta+]'); r.emptyLineSize.push(await heights());
      await key('Meta+z'); r.emptyLineSize.push(await heights());
      await focus();
    }
    await key('F7'); await wait(400);
    r.pageDialog = await studio().executeJavaScript(`(() => {
      document.querySelector('input[name="orient"][value="true"]').click();
      const box = [...document.querySelectorAll('label')].find((l) => l.textContent.includes('새 문서의 기본값'))?.querySelector('input');
      if (!box) return 'no-checkbox';
      box.checked = true;
      [...document.querySelectorAll('.dialog-btn-primary')].find((b) => b.offsetParent).click();
      return 'ok'; })()`);
    await wait(800);
    r.landscape = (await state()).page;
    await newDoc();
    r.newDocPage = (await state()).page;
    await win.loadURL(`${origin}/index.html`); // 설정을 localStorage에서 다시 읽는다(재시작과 같은 경로)
    await newDoc();
    r.reloadPage = (await state()).page;
    if (AUTOTEXT) {
      await studio().executeJavaScript(`localStorage.setItem('rhwp-autotext-v1', ${JSON.stringify(fs.readFileSync(AUTOTEXT, 'utf8'))}), true`);
      await dbg.sendCommand('Input.insertText', { text: '동' });
      await key('Alt+i'); await wait(600);
      const after = await state();
      r.autotextText = after.text.slice(0, 60);
      r.autotextPage = after.page;
    }
    r.ok = r.deleteLine === '' && r.undo === 'abc def' && r.tablePicker && r.pageDialog === 'ok'
      && r.landscape !== r.defaultPage && r.newDocPage === r.landscape && r.reloadPage === r.landscape
      && (!AUTOTEXT || (r.autotextPage === r.landscape && r.autotextText !== '' && !r.autotextText.includes('동')
        && r.typedAfterTable && r.tableExit.every(Boolean) && r.afterTableEdit.join(',') === ',Qz,Q,한Q,한*Q,Q,/Q'
        && r.pasteAfterTable.join(',') === 'xyzz,zQxyzz,y/uvQxy,HHQxy'
        && r.emptyLineSize[0] === r.emptyLineSize[2] && r.emptyLineSize[1].split(',').every((h) => Number(h) > Number(r.emptyLineSize[0].split(',')[0]))
        && Math.abs(r.caretAfterTable.y - r.caretTypingLine.y) <= 10 && Math.abs(r.caretAfterTable.x - r.caretTypingLine.x) <= 10))
      && r.console.length === 0;
  } catch (e) {
    r.error = String(e && e.stack || e);
  }
  console.log(JSON.stringify(r));
  server.close();
  app.exit(r.ok ? 0 : 1);
});
