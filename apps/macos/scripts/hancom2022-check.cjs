// 한글 2022 단축키 일람 점검(Electron, 실제 앱 페이지, CDP 키): 표 안 쉬운 계산식(⌘⇧H/V/J/B/K/N),
// 쪽 번호 매기기(⌘N,P → 번호 위치·모양 → HWPX pageNum), 책갈피 바로 넣기·이동(⌘K,1 / ⌘Q,1),
// 문단 이동(⌥⇧↑/↓)과 ⌘Z 복구, 구역 나누기(⌥⇧Enter → section1.xml), 표 자동 채우기(셀 블록 A),
// 표 빠져나가기(⇧Esc), 다단 설정 나누기(⌘⌥Enter → 구간별 단 수), 날짜/시간 형식(⌘K,F)·문자열(⌘K,D),
// 표 선택 상태 F5(첫째 셀 블록), 글자 바꾸기(대소문자·전각/반각·일어, 글자 모양 경계 유지),
// 개체 글 앞으로/뒤로(⇧Home/⇧End), 빠른 메뉴(⇧F10), 문서 닫기(⌘F4), 표 뒤집기(표 선택 T), 문단 첫 글자 장식(2줄·3줄·없음), 단 방향(오른쪽부터), 회색조 보기, 칸 단위 블록(F4), 메모(넣기·고치기·지우기), 문서 끼워 넣기, 빠른 교정,
// 쪽 복사하기·붙이기, 개인 정보 찾아서 보호, 미리 보기, 한자 발음 표시, 그림 파일로 저장, 공공누리 넣기, 메일 머지(⌘K,M·⌥M),
// 표 세로쓰기 기호 대체, 스타일마당, 문서마당(⌘⌥N), 줄 번호(표시·현재 문단 건너뜀·설정), 쪽 윤곽(⌘G,L), 문서 암호 설정·해제, 바탕쪽.
// 실행: npx electron scripts/hancom2022-check.cjs
'use strict';
const { checkWindow, staticDir, python } = require('./check-env.cjs')('apps/macos/static');
const { app, clipboard, ipcMain } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');
const { hwpxTexts } = require('./hwpx-text.cjs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Studio가 뒤로 미룬 일(타이머·프레임)이 언제 도는지 적는다. 페이지 스크립트보다 먼저 넣어야 모두 잡힌다.
const TRACK_PENDING = `{
  const due = new Map();
  for (const [start, stop] of [['setTimeout', 'clearTimeout'], ['requestAnimationFrame', 'cancelAnimationFrame'], ['requestIdleCallback', 'cancelIdleCallback']]) {
    const begin = window[start].bind(window), end = window[stop].bind(window);
    window[start] = (run, option, ...rest) => {
      const id = begin((...given) => { due.delete(start + id); run(...given); }, option, ...rest);
      due.set(start + id, performance.now() + (start === 'setTimeout' ? Number(option) || 0 : 0));
      return id;
    };
    window[stop] = (id) => { due.delete(start + id); end(id); };
  }
  window.__pendingWithin = (ms) => [...due.values()].some((at) => at <= performance.now() + ms);
}`;
const MOD = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const VK = { F9: 120, ArrowLeft: 37, ArrowRight: 39, F4: 115, F5: 116, Tab: 9, Enter: 13, Escape: 27, Home: 36, End: 35, ArrowUp: 38, ArrowDown: 40, Delete: 46, PageUp: 33, PageDown: 34, F8: 119, F10: 121 };

app.whenReady().then(async () => {
  const { server, origin } = await listen(staticDir, 47963);
  const win = checkWindow({ show: false, width: 1400, height: 968, enableLargerThanScreen: true,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  // 내려받기(그림 파일로 저장)는 임시 폴더에 받아 파일 이름·PNG 서명을 확인한다.
  win.webContents.session.on('will-download', (_e, item) => {
    const file = path.join(os.tmpdir(), `hancom2022-check-${process.pid}-${item.getFilename()}`);
    item.setSavePath(file);
    item.once('done', (_ev, state) => {
      const head = state === 'completed' ? fs.readFileSync(file).subarray(1, 4).toString() : state;
      r.objectImage = `${path.extname(item.getFilename())}:${head}`;
    });
  });
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  await win.loadURL('about:blank'); // 페이지가 하나도 없으면 아래 명령이 응답하지 않는다
  await dbg.sendCommand('Page.enable');
  await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: TRACK_PENDING });
  // ms 안에 돌 일이 Studio에 남지 않으면 먼저 넘어가고, 남아 있으면 ms까지 기다린다.
  const settle = async (ms) => {
    const end = Date.now() + ms;
    for (let quiet = 0; quiet < 3 && Date.now() < end;) {
      await wait(20);
      quiet = await studio().executeJavaScript(`window.__pendingWithin(${end - Date.now()})`) ? 0 : quiet + 1;
    }
  };
  const key = async (spec) => {
    const parts = spec.split('+'), k = parts.pop();
    const code = /^\d$/.test(k) ? 'Digit' + k : k.length === 1 ? 'Key' + k.toUpperCase() : k;
    const base = { key: k, code, windowsVirtualKeyCode: VK[k] ?? k.toUpperCase().charCodeAt(0),
      modifiers: parts.reduce((m, p) => m | MOD[p], 0) };
    for (const type of ['rawKeyDown', 'keyUp']) await dbg.sendCommand('Input.dispatchKeyEvent', { type, ...base });
    await settle(300);
  };
  // Studio는 300ms 안에 이어진 입력을 실행 취소 한 단위로 묶는다. 입력마다 따로 되돌릴 수 있게 그만큼 띄운다.
  let typedAt = 0;
  const type = async (text) => { await wait(typedAt + 320 - Date.now()); await dbg.sendCommand('Input.insertText', { text }); typedAt = Date.now(); await settle(300); };
  const studio = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
  const host = (js) => win.webContents.executeJavaScript(js);
  const focus = () => studio().executeJavaScript(`document.querySelector('textarea, [aria-label="문서 편집 입력"]').focus(), true`);
  const newDoc = async () => {
    await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500));
      await window.__hwpStudio.newDocument({ skipUnsavedGuard: true }); })()`);
    await settle(1500);
    // 앞 단계가 바이트로 연 문서(메일 머지 결과·문서마당·점자 문서)는 새 프로필이라 rhwp의 '로컬 글꼴 감지' 첫 실행 창을 띄운다.
    // 그 창은 모든 키를 가로채고 새 문서로 바꿔도 남으므로 닫기를 누른다.
    r.localFontsClosed = (r.localFontsClosed ?? 0) + await studio().executeJavaScript(`[...document.querySelectorAll('.modal-overlay')]
      .filter((m) => m.querySelector('.dialog-title')?.textContent.includes('로컬 글꼴 감지')).map((m) => m.querySelector('.dialog-close')?.click()).length`);
    await focus();
  };
  const hwpx = async () => {
    const b64 = await host(`(async () => { const b = await window.__hwpStudio.exportHwpx();
      let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
    const file = path.join(os.tmpdir(), `hancom2022-check-${process.pid}.hwpx`);
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    return file;
  };
  const xml = async (n = 0) => execFileSync('unzip', ['-p', await hwpx(), `Contents/section${n}.xml`]).toString();
  // 구역 n의 글자를 뽑는다. options는 apps/macos/scripts/hwpx-text.cjs의 pageTexts 선택 사항이다.
  // sectionTexts는 기본으로 문단마다 글자 하나를 돌려주고, bodyOf는 구역 전체 글자 하나를 돌려준다.
  const sectionTexts = async (options, n = 0) => hwpxTexts(win.webContents, await xml(n), options);
  const bodyOf = async (options, n = 0) => (await sectionTexts({ unit: null, ...options }, n))[0];
  const paragraphs = () => sectionTexts();
  const r = { console: [] };
  win.webContents.on('console-message', (e) => { const m = String(e.message ?? e); if (/error|실패/i.test(m)) r.console.push(m.slice(0, 200)); });
  try {
    await win.loadURL(`${origin}/index.html`);
    const makeTable = async (rows, cols) => {
      await key('Meta+n'); await key('t');
      await studio().executeJavaScript(`(() => {
        const cell = [...document.querySelectorAll('[data-row="${rows - 1}"][data-col="${cols - 1}"]')].pop();
        const b = cell.getBoundingClientRect(), grid = cell.parentElement;
        grid.dispatchEvent(new MouseEvent('mousemove', { clientX: b.x + 3, clientY: b.y + 3, bubbles: true }));
        grid.dispatchEvent(new MouseEvent('click', { clientX: b.x + 3, clientY: b.y + 3, bubbles: true }));
        return true; })()`);
      await wait(800);
      await focus();
    };
    const tableCells = () => sectionTexts({ unit: 'hp:tc' });

    // 표 자동 채우기: 2×5 표 첫 두 칸 1, 2 → 셀 블록 전체 A → 1..10. ⌘Z로 되돌린다.
    await newDoc();
    await makeTable(2, 5);
    await type('1'); await key('Tab'); await type('2'); await key('Shift+Tab');
    await key('Shift+F5'); // 블록 확장 셀 선택(F5 두 번과 같음)
    for (let i = 0; i < 4; i++) await key('ArrowRight');
    await key('ArrowDown');
    await key('a'); await wait(500);
    r.autofill = (await tableCells()).join(',');
    await key('Escape'); await key('Meta+z'); await wait(500);
    r.autofillUndo = (await tableCells()).join(',');
    // 표 빠져나가기: ⌘Z가 되살린 셀 블록에서도 ⇧Esc 뒤 입력은 표 뒤 글자다.
    await key('Shift+Escape'); await type('Q');
    r.exitTable = /<\/hp:tbl>(<[^>]*>)*<hp:t>Q</.test(await xml());

    // 날짜/시간 문자열: 기본 형식 'YYYY년 MM월 DD일', ⌘K,F에서 'YYYY-MM-DD'를 고르면 그 형식.
    await newDoc();
    const now = new Date(), p2 = (n) => String(n).padStart(2, '0');
    await key('Meta+k'); await key('d');
    r.dateDefault = (await paragraphs()).join('|') === `${now.getFullYear()}년 ${p2(now.getMonth() + 1)}월 ${p2(now.getDate())}일`;
    await key('Enter');
    await key('Meta+k'); await key('f'); await wait(400);
    r.dateDialog = await studio().executeJavaScript(`(() => { const radios = document.querySelectorAll('input[name="date-format"]');
      radios[12].click(); document.querySelector('.dialog-btn-primary').click(); return radios.length; })()`);
    await wait(400); await focus();
    await key('Meta+k'); await key('d');
    r.dateIso = (await paragraphs())[1] === now.toLocaleDateString('sv-SE');

    // 표 선택 상태 F5: 첫째 셀을 셀 블록으로 잡는다(Delete로 그 셀만 비움).
    await newDoc();
    await makeTable(1, 2);
    await type('z'); await key('Tab'); await type('y'); await key('Escape'); await wait(300);
    r.tableSelected = await host('window.__hwpStudio.getSelectionContext?.().tableObject ?? null');
    await key('F5'); await key('Delete'); await wait(400);
    r.tableFirstCell = (await tableCells()).join(',');

    // 표 뒤집기(표 선택 상태 T): 2×3 a..f → 시계 방향 90도 → 3×2 d,a / e,b / f,c → ⌘Z.
    await newDoc();
    await makeTable(2, 3);
    for (const [i, ch] of [...'abcdef'].entries()) { await type(ch); if (i < 5) await key('Tab'); }
    await key('Escape'); await wait(300);
    await key('t'); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('input[name="char-convert-mode"][value="5"]').click();
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(600); await focus();
    const tblSize = async () => { const x = await xml(); return `${x.match(/rowCnt="(\d+)"/)?.[1]}x${x.match(/colCnt="(\d+)"/)?.[1]}`; };
    r.tableFlip = `${await tblSize()}:${(await tableCells()).join(',')}`;
    await key('Meta+z'); await wait(400);
    r.tableFlipUndo = `${await tblSize()}:${(await tableCells()).join(',')}`;

    // 표마당: 3×3 표에 '수평 무늬 - 파랑'(제목 줄 #b8cce4)을 적용하면 테두리/배경에 그 색이 생기고 ⌘Z면 없어진다.
    await newDoc();
    await makeTable(3, 3); await type('a');
    await host(`window.__hwpStudio.commands.execute('table:style-gallery', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { const list = document.querySelector('.table-style-list');
      list.value = [...list.options].find(o => o.text === '수평 무늬 - 파랑').value; list.dispatchEvent(new Event('change'));
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(600); await focus();
    const headerXml = async () => execFileSync('unzip', ['-p', await hwpx(), 'Contents/header.xml']).toString();
    const faces = (x) => (x.match(/faceColor="#B8CCE4"/gi) ?? []).length;
    const styled = faces(await headerXml());
    await key('Meta+z'); await wait(400);
    r.tableStyle = `${styled > 0}:${faces(await headerXml()) === 0}:${(await tableCells()).join(',')}`;

    // 칸 단위 블록(F4): Tab으로 나눈 세 줄의 가운데 칸 → 복사 'b|e|h', 지우기 → 가운데 칸만 빠짐, ⌘Z.
    await newDoc();
    await type('a\tb\tc'); await key('Enter'); await type('d\te\tf'); await key('Enter'); await type('g\th\ti');
    await key('ArrowUp'); await key('ArrowUp'); await key('Home'); await key('ArrowRight'); await key('ArrowRight');
    await key('F4'); await key('ArrowRight'); await key('ArrowDown'); await key('ArrowDown');
    clipboard.clear(); win.webContents.copy(); await wait(400);
    r.columnBlockCopy = String(await clipboard.readText()).split(/\r?\n/).join('|');
    // HWPX의 Tab은 <hp:t> 안 <hp:tab/> 요소다 — '>'로 적는다.
    const tabParagraphs = () => sectionTexts({ tab: '>' });
    await key('Delete'); await wait(400);
    r.columnBlockDelete = (await tabParagraphs()).join('|');
    await key('Meta+z'); await wait(400);
    r.columnBlockUndo = (await tabParagraphs()).join('|');

    await newDoc(); await type('가나 다라');
    const memoText = async (text) => {
      await studio().executeJavaScript(`(() => { const a = document.querySelector('.memo-card textarea'); a.value = ${JSON.stringify(text)};
        a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true; })()`);
      await wait(600); await focus();
    };
    await host(`window.__hwpStudio.commands.execute('insert:memo-here', undefined, { allowDialog: true })`); await wait(300); await memoText('첫 메모');
    const memoState = async () => {
      const x = await xml();
      const box = await studio().executeJavaScript(`(() => { const b = document.querySelector('.memo-card'); if (!b) return 'none';
        const page = document.querySelector('canvas.document-page-canvas').getBoundingClientRect();
        return (b.getBoundingClientRect().left >= page.right) + ':' + b.querySelector('.memo-card-text').textContent; })()`);
      const sub = x.match(/<hp:fieldBegin[^>]*type="MEMO"[\s\S]*?<\/hp:fieldBegin>/)?.[0] ?? '';
      const texts = (v) => [...v.matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((t) => t[1]).join('');
      return `${box}|${texts(sub)}|${texts(sub ? x.replace(sub, '') : x)}`;
    };
    r.memo = await memoState();
    await studio().executeJavaScript(`document.querySelector('.memo-card-text').click(), true`); await wait(300); await memoText('고친 메모');
    r.memoEdit = await memoState();
    await host(`window.__hwpStudio.commands.execute('insert:memo-delete-all')`); await wait(600); await focus();
    r.memoDelete = await memoState();
    await key('Meta+z'); await wait(400);
    r.memoUndo = await memoState();
    await key('Home'); await host(`window.__hwpStudio.commands.execute('insert:memo-next')`); await wait(300); await focus(); await type('Z');
    r.memoNext = (await memoState()).split('|')[2];

    // 문서 끼워 넣기: 'ab' 문서를 HWPX로 만들어 두고, 'XY' 문서 맨 앞에 끼워 넣는다 → ab가 XY 앞, ⌘Z면 XY.
    await newDoc(); await type('ab');
    await host(`(async () => { window.__insertBytes = await window.__hwpStudio.exportHwpx(); return true; })()`);
    await newDoc(); await type('XY'); await key('Home');
    await host(`window.__hwpStudio.commands.execute('insert:insert-file', { bytes: window.__insertBytes })`); await wait(800); await focus();
    r.insertFile = (await paragraphs()).filter(Boolean).join('|');
    await key('Meta+z'); await wait(400);
    r.insertFileUndo = (await paragraphs()).filter(Boolean).join('|');
    await key('Meta+a'); await host(`window.__hwpStudio.commands.execute('insert:insert-file', { bytes: new Uint8Array([1, 2, 3]) })`); await wait(800); await focus();
    r.insertFileBroken = (await paragraphs()).filter(Boolean).join('|');
    await key('Meta+a'); await host(`window.__hwpStudio.commands.execute('insert:insert-file', { bytes: window.__insertBytes })`); await wait(800); await focus(); await type('Z');
    r.insertFileOver = (await paragraphs()).filter(Boolean).join('|');

    // 빠른 교정: '휴계실' 뒤 공백 → '휴게실', ⌘Z면 되돌림(교정만), '됬다' 뒤 Enter → '됐다'.
    await newDoc(); await type('오늘 휴계실'); await type(' ');
    r.quickCorrect = (await paragraphs()).join('|');
    await key('Meta+z'); await wait(300);
    r.quickCorrectUndo = (await paragraphs()).join('|');
    await type('됬다'); await key('Enter'); await wait(300);
    r.quickCorrectEnter = (await paragraphs()).join('|');

    // 회색조 보기: 화면의 문서 쪽 캔버스만 grayscale, 다시 고르면 컬러.
    const pageFilter = async () => {
      await host(`window.__hwpStudio.commands.execute('view:grayscale')`); await wait(200);
      return studio().executeJavaScript(`getComputedStyle(document.querySelector('canvas.document-page-canvas')).filter`);
    };
    r.grayscale = `${await pageFilter()}|${await pageFilter()}`;

    // 문단 첫 글자 장식:긴 문단에 2줄 → 첫 글자가 글상자로(dropcapstyle) → 3줄 → 없음(글자 복귀) → ⌘Z면 3줄.
    await newDoc(); await type('가' + '나다라마바사아자차카 '.repeat(12));
    const dropCap = async (style) => {
      await host(`window.__hwpStudio.commands.execute('format:drop-cap', undefined, { allowDialog: true })`); await wait(400);
      await studio().executeJavaScript(`(() => { document.querySelector('input[name="drop-cap-style"][value="${style}"]').click();
        document.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(600); await focus();
      const x = await xml(), box = (await sectionTexts({ unit: null, within: 'hp:drawText' }))[0] ?? '';
      return `${x.match(/dropcapstyle="(\w+)"/)?.[1] ?? '-'}:${box}:${(await bodyOf({ skip: ['hp:drawText'] })).slice(0, 3)}`;
    };
    r.dropCap2 = await dropCap('DoubleLine');
    r.dropCap3 = await dropCap('TripleLine');
    r.dropCapNone = await dropCap('None');
    await key('Meta+z'); await wait(400);
    r.dropCapUndo = (await xml()).match(/dropcapstyle="(\w+)"/)?.[1] ?? '-';

    // 글자 바꾸기: 앞 단어만 굵게 한 뒤 전체를 바꿔도 굵게 경계가 그대로다.
    await newDoc();
    await type('hello world');
    await key('Home'); for (let i = 0; i < 5; i++) await key('Shift+ArrowRight');
    await key('Meta+b'); await key('End');
    const convert = async (cmd, mode, uncheck = []) => {
      await key('Meta+a');
      await host(`window.__hwpStudio.commands.execute('${cmd}', undefined, { allowDialog: true })`); await wait(400);
      await studio().executeJavaScript(`(() => {
        document.querySelector('input[name="char-convert-mode"][value="${mode}"]').click();
        for (const id of ${JSON.stringify(uncheck)}) document.querySelector('input[name="char-convert-target"][value="' + id + '"]').click();
        document.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(500); await focus();
    };
    const runs = async () => [...(await xml()).matchAll(/<hp:run charPrIDRef="(\d+)"[^>]*>(?:<[^>]*>)*?<hp:t>([^<]*)<\/hp:t>/g)].map((m) => `${m[1]}:${m[2]}`);
    const before = await runs();
    await convert('edit:change-case', 'word');
    r.caseWord = (await paragraphs()).join('|');
    await convert('edit:change-case', 'upper');
    const after = await runs();
    r.caseRuns = before.map((x) => x.split(':')[0]).join() === after.map((x) => x.split(':')[0]).join()
      && after.some((x) => x.endsWith(':HELLO')) && !after.some((x) => x.includes('HELLO WORLD'));
    r.caseUpper = after.map((x) => x.split(':')[1]).join('');
    await convert('edit:change-width', 'full', ['symbol']);
    r.widthFull = (await paragraphs()).join('|');
    await key('Meta+z');
    r.widthUndo = (await paragraphs()).join('|');
    await key('End'); await key('Enter'); await type('ひらがな');
    await convert('edit:change-japanese', 'katakana');
    r.kana = (await paragraphs()).join('|');

    // 간체/번체 바꾸기(⌥⇧F9): 블록의 한자만 바꾸고 한글·영문은 그대로. ⌘Z.
    await newDoc(); await type('汉语 发展 한글 abc'); await key('Meta+a');
    await key('Alt+Shift+F9'); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('input[name="char-convert-mode"][value="traditional"]').click();
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(500); await focus();
    r.china = (await paragraphs()).join('|');
    await key('Meta+z'); await wait(400);
    r.chinaUndo = (await paragraphs()).join('|');

    // 문서 정보(⌘Q,I): 문서 통계 탭의 글자·한자·낱말·문단과 글꼴 정보 탭.
    await newDoc(); await type('가나 漢字 ab'); await key('Enter'); await type('다라');
    await key('Meta+q'); await key('i'); await wait(500);
    r.docInfo = await studio().executeJavaScript(`(() => {
      const d = [...document.querySelectorAll('.dialog-wrap')].pop();
      if (!d || !d.querySelector('.dialog-title').textContent.startsWith('문서 정보')) return 'no-dialog';
      const row = (label) => [...d.querySelectorAll('[data-tab="statistics"] tr')].find(tr => tr.cells[0].textContent === label)?.cells[1].textContent;
      const out = [row('글자(공백 포함)'), row('글자에 포함된 한자 수'), row('낱말'), row('문단'), row('쪽'),
        d.querySelectorAll('[data-tab="fonts"] .document-info-font-list div').length > 0,
        d.querySelectorAll('[data-tab="summary"] input, [data-tab="summary"] textarea').length, row('내용 작성 날짜') !== undefined].join(',');
      d.querySelector('.dialog-btn-primary').click(); return out; })()`);
    await focus();

    // 글꼴 정보에서 첫 글꼴을 골라 '나눔고딕'으로 바꾸고(확인), 다시 열어 목록을 본다. ⌘Z면 되돌아온다.
    const fontsInInfo = async (replace) => {
      await key('Meta+q'); await key('i'); await wait(500);
      const out = await studio().executeJavaScript(`(() => {
        const d = [...document.querySelectorAll('.dialog-wrap')].pop();
        const names = [...d.querySelectorAll('[data-font]')].map(r => r.dataset.font);
        names.title = d.querySelector('.document-info-summary-title').value;
        if (${replace}) { d.querySelector('[data-font]').click();
          d.querySelector('.document-info-font-target').value = '나눔고딕';
          d.querySelector('.document-info-summary-title').value = '점검 제목'; }
        d.querySelector('.dialog-btn-primary').click(); return [...names, 'title:' + names.title]; })()`);
      await wait(800); await focus(); return out;
    };
    const fontsBefore = await fontsInInfo(true);
    const fontsAfter = await fontsInInfo(false);
    // HWP 저장본의 요약 스트림을 olefile로 읽어 제목이 들어갔는지 본다(한글이 읽는 OLE 속성 집합 형식 확인).
    const hwpB64 = await host(`(async () => { const b = await window.__hwpStudio.exportHwp();
      let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
    const hwpFile = path.join(os.tmpdir(), `hancom2022-check-${process.pid}.hwp`);
    fs.writeFileSync(hwpFile, Buffer.from(hwpB64, 'base64'));
    r.summaryOle = execFileSync(python, ['-I', '-c',
      "import olefile,sys; o=olefile.OleFileIO(sys.argv[1]); s=o.openstream('\\x05HwpSummaryInformation').read(); print('점검 제목'.encode('utf-16-le') in s)",
      hwpFile]).toString().trim();
    await key('Meta+z'); await wait(600);
    const fontsUndo = await fontsInInfo(false);
    r.fontReplace = [fontsAfter.includes('나눔고딕'), !fontsAfter.includes(fontsBefore[0]),
      fontsUndo.includes(fontsBefore[0]), !fontsUndo.includes('나눔고딕'),
      fontsAfter.includes('title:점검 제목'), !fontsUndo.includes('title:점검 제목')].join(',');

    // 다단 설정 나누기: 뒤 문단부터 새 구간, 그 구간만 2단. 앞 문서의 셀 블록을 놓지 않은 채 새 문서를
    // 연다 — 셀 블록이 새 문서로 넘어오면 ←가 먹지 않아 'abcd|'가 된다(고치기 전 실제 결과).
    await newDoc();
    await type('abcd'); await key('ArrowLeft'); await key('ArrowLeft');
    await key('Meta+Alt+Enter');
    await host(`window.__hwpStudio.commands.execute('page:col-2')`); await wait(600);
    r.multicolumn = [...(await xml()).matchAll(/<hp:colPr [^>]*colCount="(\d+)"/g)].map((m) => m[1]).join(',');
    r.multicolumnText = (await paragraphs()).join('|');

    // 왼쪽/오른쪽 단으로(⌘⌥←/→): 2단 문서에서 같은 높이의 옆 단으로 간다.
    await newDoc();
    await host(`window.__hwpStudio.commands.execute('page:col-2')`); await wait(600); await focus();
    await type('a'); await key('Meta+Shift+Enter'); await type('b');
    await key('Meta+Alt+ArrowLeft'); await type('X');
    await key('Meta+Alt+ArrowRight'); await type('Y');
    r.columnMove = (await paragraphs()).join('|');
    // 단 방향: 단 설정에서 '오른쪽부터' → HWPX colPr layout="RIGHT", 2단 단추(page:col-2)는 방향을 그대로 둠, ⌘Z면 LEFT.
    await host(`window.__hwpStudio.commands.execute('page:col-settings', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { const s = document.querySelector('select.column-direction'); s.value = '1';
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(600); await focus();
    const layout = async () => (await xml()).match(/<hp:colPr [^>]*layout="(\w+)"/)?.[1];
    r.columnDirection = await layout();
    await host(`window.__hwpStudio.commands.execute('page:col-2')`); await wait(600);
    r.columnDirectionKept = await layout();
    await key('Meta+z'); await wait(400); await key('Meta+z'); await wait(400);
    r.columnDirectionUndo = await layout();

    // 개체 선택 상태 Shift+Tab(이전 개체)·L(표는 테두리 탭): 둘째 표 셀에서 Esc(표 선택) → ⇧Tab 첫 표 → L →
    // 대화상자 탭 확인 후 취소 → F5·Delete로 고른 표의 첫 셀을 비운다(첫 표가 골라졌다면 ',q').
    await newDoc();
    await makeTable(1, 1); await type('p'); await key('Shift+Escape'); await key('Enter');
    await makeTable(1, 1); await type('q'); await key('Escape'); await wait(300);
    await key('Shift+Tab'); await wait(400);
    await key('l'); await wait(600);
    r.objectTab = await studio().executeJavaScript(`(() => { const t = [...document.querySelectorAll('.dialog-tab.active')].pop();
      const v = t ? t.dataset.tab : 'none'; [...document.querySelectorAll('button')].filter((b) => b.textContent.trim() === '취소').pop()?.click(); return v; })()`);
    await wait(400); await focus();
    await key('F5'); await key('Delete'); await wait(400);
    r.objectPrev = (await tableCells()).join(',');

    // 쉬운 계산식: 3×3 표. 결과를 넣을 셀에 커서를 두고 실행하면 왼쪽(가로)·위쪽(세로) 셀을 계산한다.
    await newDoc();
    await key('Meta+n'); await key('t');
    await studio().executeJavaScript(`(() => {
      const cell = [...document.querySelectorAll('[data-row="2"][data-col="2"]')].pop();
      const b = cell.getBoundingClientRect(), grid = cell.parentElement;
      grid.dispatchEvent(new MouseEvent('mousemove', { clientX: b.x + 3, clientY: b.y + 3, bubbles: true }));
      grid.dispatchEvent(new MouseEvent('click', { clientX: b.x + 3, clientY: b.y + 3, bubbles: true }));
      return true; })()`);
    await wait(800);
    await focus();
    await type('2'); await key('Tab'); await type('3'); await key('Tab'); await key('Meta+Shift+h'); await key('Tab');
    await type('4'); await key('Tab'); await type('6'); await key('Tab'); await key('Meta+Shift+k'); await key('Tab');
    await key('Meta+Shift+v'); await key('Tab'); await key('Meta+Shift+b'); await key('Tab'); await key('Meta+Shift+n');
    await wait(500);
    r.cells = await sectionTexts({ unit: 'hp:tc' });
    const nums = r.cells.map((t) => Number.parseFloat(t.replace(/,/g, '')));
    // 2 3 5 / 4 6 24 / 6 4.5 120
    r.easyCalc = JSON.stringify(nums) === JSON.stringify([2, 3, 5, 4, 6, 24, 6, 4.5, 120]);

    // 쪽 번호 매기기: 오른쪽 아래·I, II, III.
    await newDoc();
    await type('본문');
    await key('Meta+n'); await key('p'); await wait(400);
    r.pageDialog = await studio().executeJavaScript(`(() => {
      const pos = document.querySelector('select[name="page-number-position"]');
      const fmt = document.querySelector('select[name="page-number-format"]');
      if (!pos || !fmt) return 'no-dialog';
      pos.value = '6'; fmt.value = '2';
      document.querySelector('.dialog-btn-primary').click();
      return 'ok'; })()`);
    await wait(800);
    const pageXml = await xml();
    r.pageNum = (pageXml.match(/<hp:pageNum [^>]*>/) || [''])[0];
    r.pageText = await paragraphs();
    // 다시 실행하면 같은 구역의 표시를 고친다(하나만 남음).
    await key('Meta+n'); await key('p'); await wait(400);
    r.pageDialogPrefill = await studio().executeJavaScript(`document.querySelector('select[name="page-number-position"]').value
      + ',' + document.querySelector('select[name="page-number-format"]').value`);
    await studio().executeJavaScript(`document.querySelector('select[name="page-number-position"]').value = '2';
      document.querySelector('.dialog-btn-primary').click(), true`);
    await wait(800);
    r.pageNumCount = ((await xml()).match(/<hp:pageNum /g) || []).length;
    r.pageNum2 = ((await xml()).match(/<hp:pageNum [^>]*>/) || [''])[0];
    await key('Meta+z'); await wait(500);
    r.pageNumUndo = ((await xml()).match(/<hp:pageNum [^>]*>/) || [''])[0];

    // 책갈피 바로 넣기(⌘K,1)는 위치만 기억하고, ⌘Q,1로 그 자리에 돌아온다.
    await newDoc();
    await type('abc'); await key('Home'); await key('Meta+k'); await key('1');
    await key('End'); await key('Meta+q'); await key('1'); await type('Z');
    await key('Meta+q'); await key('2');
    r.quickMark = (await paragraphs()).join('|');

    // 문단 이동: 셋째 문단을 위로, 다시 아래로, ⌘Z 복구.
    await newDoc();
    await type('a'); await key('Enter'); await type('b'); await key('Enter'); await type('c');
    await key('Alt+Shift+ArrowUp');
    r.moveUp = (await paragraphs()).join('|');
    await key('Alt+Shift+ArrowDown');
    r.moveDown = (await paragraphs()).join('|');
    await key('Alt+Shift+ArrowUp'); await key('Meta+z');
    r.moveUndo = (await paragraphs()).join('|');
    await type('!');
    r.moveCaret = (await paragraphs()).join('|');

    // 구역 나누기: 커서 뒤 글자가 새 구역 첫 문단이 된다(새 쪽 시작은 Rust 시험).
    await newDoc();
    await type('abcd'); await key('ArrowLeft'); await key('ArrowLeft');
    await key('Alt+Shift+Enter'); await type('X');
    const sec = (n) => bodyOf({}, n);
    r.sectionBreak = [await sec(0), await sec(1)].join('|');
    await key('Meta+z'); await key('Meta+z');
    r.sectionUndo = await sec(0);

    // 정렬: 본문 블록 문단(가나다), 숫자 내림차순, 표 셀 블록 줄(제목 줄 제외). ⌘Z 복구.
    const sortRun = async (setup = '') => {
      await host(`window.__hwpStudio.commands.execute('tool:sort', undefined, { allowDialog: true })`); await wait(400);
      await studio().executeJavaScript(`(() => { const s = document.querySelectorAll('.dialog-wrap select');
        ${setup} document.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(600); await focus();
    };
    await newDoc();
    await type('다 3'); await key('Enter'); await type('가 10'); await key('Enter'); await type('나 2');
    await key('Meta+a'); await sortRun();
    r.sortText = (await paragraphs()).join('|');
    await key('Meta+a');
    await sortRun("s[0].value = 'word'; document.querySelector('.dialog-wrap input[type=number]').value = '2'; s[1].value = 'number'; s[2].value = 'desc';");
    r.sortNumber = (await paragraphs()).join('|');
    await key('Meta+z'); await wait(400);
    r.sortUndo = (await paragraphs()).join('|');
    await newDoc();
    await makeTable(3, 2);
    await type('이름'); await key('Tab'); await type('값'); await key('Tab');
    await type('나'); await key('Tab'); await type('2'); await key('Tab'); await type('가'); await key('Tab'); await type('1');
    await key('Shift+Tab'); await key('Shift+Tab'); await key('Shift+Tab');
    await key('Shift+F5'); await key('ArrowRight'); await key('ArrowDown');
    await sortRun();
    r.sortTable = (await tableCells()).join(',');
    // 셀 안 문단 정렬: 한 셀에 다/가/나 → 블록 → 가/나/다. ⌘Z.
    await newDoc();
    await makeTable(1, 1);
    await type('다'); await key('Enter'); await type('가'); await key('Enter'); await type('나');
    await key('Shift+ArrowUp'); await key('Shift+ArrowUp'); await key('Shift+Home');
    await sortRun();
    r.sortCell = (await tableCells()).join(',');
    await key('Meta+z'); await wait(400);
    r.sortCellUndo = (await tableCells()).join(',');

    // 조판 부호 지우기: 블록 없음 = 문서 전체. 대화상자에는 있는 종류만 보인다. ⌘Z 복구.
    await newDoc();
    await makeTable(1, 2);
    await key('Escape'); await key('Escape');
    await host(`window.__hwpStudio.commands.execute('edit:erase-code', undefined, { allowDialog: true })`); await wait(400);
    r.eraseKinds = await studio().executeJavaScript(`(() => { const boxes = [...document.querySelectorAll('input[name="erase-code-kind"]')];
      const kinds = boxes.map((b) => b.value).join(); boxes.forEach((b) => { b.checked = b.value === 'table'; });
      document.querySelector('.dialog-btn-primary').click(); return kinds; })()`);
    await wait(600); await focus();
    r.eraseTables = ((await xml()).match(/<hp:tbl\b/g) || []).length;
    await key('Meta+z'); await wait(500);
    r.eraseUndo = ((await xml()).match(/<hp:tbl\b/g) || []).length;

    // 캡션 위치: 셀 안에서 왼쪽 아래로 새로 넣기 → 아래로 옮기기 → 캡션 없음 → ⌘Z.
    await newDoc();
    await makeTable(1, 1);
    const side = async () => ((await xml()).match(/<hp:caption [^>]*side="([A-Z]+)"/) || [, 'none'])[1];
    const caption = async (id) => { await host(`window.__hwpStudio.commands.execute('insert:caption-${id}')`); await wait(500); };
    await caption('lb'); r.captionLeft = await side();
    await caption('bottom'); r.captionBottom = await side();
    await caption('none'); r.captionNone = await side();
    await focus(); await key('Meta+z'); await wait(500); r.captionUndo = await side();

    // 문단 띠 Ctrl+N,L: 사각형 하나(높이 300=1.06mm, 너비 문단에 따라 100%), ⌘Z로 사라진다.
    await newDoc();
    await type('a'); await key('Meta+n'); await key('l'); await wait(500);
    const band = (await xml()).match(/<hp:rect\b[\s\S]*?<hp:sz width="(\d+)" widthRelTo="(\w+)"[^>]*height="(\d+)"/);
    r.paraBand = band ? `${band[1]}:${band[2]}:${band[3]}` : 'none';
    await key('Meta+z'); await wait(500);
    r.paraBandUndo = ((await xml()).match(/<hp:rect\b/g) || []).length;

    // 문자열을 표로(쉼표) → 표를 문자열로(기타 문자열 '-') → ⌘Z로 표가 돌아온다.
    const tableText = async (cmd, mode, custom = '') => {
      await host(`window.__hwpStudio.commands.execute('${cmd}', undefined, { allowDialog: true })`); await wait(400);
      await studio().executeJavaScript(`(() => { document.querySelector('input[name="table-text-mode"][value="${mode}"]').click();
        document.querySelector('input[name="table-text-custom"]').value = ${JSON.stringify(custom)};
        document.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(600); await focus();
    };
    await newDoc();
    await type('a,b'); await key('Enter'); await type('c,d,e');
    await key('Meta+a'); await tableText('table:text-to-table', 'comma');
    r.textToTable = (await tableCells()).join(',');
    r.textToTableParas = (await paragraphs()).length;
    await tableText('table:table-to-text', 'string', '-');
    r.tableToText = (await paragraphs()).join('|');
    await key('Meta+z'); await wait(500);
    r.tableToTextUndo = (await tableCells()).join(',');

    // 각주↔미주: 각주 하나 → 모든 각주를 미주로 → ⌘Z.
    await newDoc();
    await type('ab'); await key('Meta+n'); await key('n'); await wait(400); await type('x');
    await host(`window.__hwpStudio.commands.execute('insert:note-close')`); await wait(400); await focus();
    const notes = async () => { const x = await xml(); return `${(x.match(/<hp:footNote\b/g) || []).length}/${(x.match(/<hp:endNote\b/g) || []).length}`; };
    r.noteBefore = await notes();
    await host(`window.__hwpStudio.commands.execute('insert:note-convert', undefined, { allowDialog: true })`); await wait(400);
    r.noteModes = await studio().executeJavaScript(`(() => { const r = [...document.querySelectorAll('input[name="note-convert-mode"]')].map((x) => x.value + (x.disabled ? '-' : '+')).join();
      document.querySelector('.dialog-btn-primary').click(); return r; })()`);
    await wait(600); await focus();
    r.noteAfter = await notes();
    await key('Meta+z'); await wait(500);
    r.noteUndo = await notes();

    // 숨은 설명: 본문 글자는 그대로, 파일에는 숨은 설명 내용이 남는다. ⌘Z로 사라진다.
    await newDoc();
    await type('abcd'); await key('ArrowLeft'); await key('ArrowLeft');
    await host(`window.__hwpStudio.commands.execute('insert:hidden-comment', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('textarea[name="hidden-comment-text"]').value = '숨은 메모';
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(600); await focus();
    const hidden = async () => (await sectionTexts({ unit: null, within: 'hp:hiddenComment' }))[0] ?? 'none';
    r.hiddenComment = await hidden();
    await type('X');
    r.hiddenBody = (await sectionTexts({ skip: ['hp:hiddenComment'] })).join('|');
    // 고치기(편집-고치기, Ctrl+N,K): 조판 부호 바로 뒤에서 내용이 열리고 바꾼 내용이 저장된다.
    await key('ArrowLeft');
    await key('Meta+n'); await key('k'); await wait(400);
    r.hiddenModifyInitial = await studio().executeJavaScript(`(() => { const a = document.querySelector('textarea[name="hidden-comment-text"]');
      if (!a) return 'no dialog'; const v = a.value; a.value = '고친 메모'; document.querySelector('.dialog-btn-primary').click(); return v; })()`);
    await wait(600); await focus();
    r.hiddenModified = await hidden();
    await key('Meta+z'); await wait(400);
    r.hiddenModifyUndo = await hidden();
    await key('Meta+z'); await key('Meta+z'); await wait(500);
    r.hiddenUndo = await hidden();

    // 글자 겹치기: 원 + 90% → compose(SHAPE_CIRCLE, charSz=-4), 뒤 입력은 겹친 글자 뒤. ⌘Z.
    // 한/글 ComposeChars 기본 CharSize는 -3이고 그대로 charSz="-3"으로 저장한다(extra-20261206 실측). 편집기는 100%를 -3으로 쓴다.
    await newDoc();
    await type('ab'); await key('ArrowLeft');
    await host(`window.__hwpStudio.commands.execute('insert:char-overlap', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('input[name="char-overlap-chars"]').value = 'A 1';
      document.querySelector('select[name="char-overlap-shape"]').value = '1';
      document.querySelector('input[name="char-overlap-size"]').value = '90';
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(600); await focus();
    await type('X');
    const composeXml = await xml();
    r.overlap = (composeXml.match(/<hp:compose [^>]*>/) || ['none'])[0].replace(/ charPrCnt="\d+"/, '');
    r.overlapOrder = /<hp:t>a<\/hp:t>[\s\S]*<hp:compose[\s\S]*<hp:t>Xb<\/hp:t>/.test(composeXml) || /a<\/hp:t>[\s\S]*compose[\s\S]*X/.test(composeXml);
    await key('Meta+z'); await key('Meta+z'); await wait(500);
    r.overlapUndo = /<hp:compose /.test(await xml());

    // 덧말 넣기: 블록 '한글'이 본말, 덧말 '덧' 위. 고치기(Ctrl+N,K)로 아래로, 덧말 지움은 본말을 본문에 남긴다. ⌘Z.
    await newDoc();
    await type('a한글b'); await key('ArrowLeft'); await key('Shift+ArrowLeft'); await key('Shift+ArrowLeft');
    await host(`window.__hwpStudio.commands.execute('insert:ruby', undefined, { allowDialog: true })`); await wait(400);
    r.rubyMainInitial = await studio().executeJavaScript(`(() => { const m = document.querySelector('input[name="ruby-main"]'); if (!m) return 'no dialog';
      document.querySelector('input[name="ruby-text"]').value = '덧'; const v = m.value; document.querySelector('.dialog-btn-primary').click(); return v; })()`);
    await wait(600); await focus();
    const dutmal = async () => { const m = (await xml()).match(/<hp:dutmal posType="(\w+)"[^>]*szRatio="(\d+)"[^>]*><hp:mainText>([^<]*)<\/hp:mainText><hp:subText>([^<]*)<\/hp:subText>/); return m ? m.slice(1).join(':') : 'none'; };
    const bodyText = () => bodyOf({ skip: ['hp:dutmal'] });
    r.ruby = await dutmal(); r.rubyBody = await bodyText();
    await key('ArrowLeft');
    await key('Meta+n'); await key('k'); await wait(400);
    r.rubyEditInitial = await studio().executeJavaScript(`(() => { const m = document.querySelector('input[name="ruby-main"]'); if (!m) return 'no dialog';
      document.querySelector('select[name="ruby-pos"]').value = '1'; const v = m.value + '/' + document.querySelector('input[name="ruby-text"]').value;
      document.querySelector('.dialog-btn-primary').click(); return v; })()`);
    await wait(600); await focus();
    r.rubyModified = await dutmal();
    await key('Meta+n'); await key('k'); await wait(400);
    await studio().executeJavaScript(`document.querySelector('button[name="ruby-remove"]').click(), true`);
    await wait(600); await focus();
    r.rubyRemoved = `${await dutmal()}|${await bodyText()}`;
    await key('Meta+z'); await wait(500);
    r.rubyRemoveUndo = await dutmal();

    // 개요 적용/해제: 일반 문단 → '개요 1'(Enter 뒤 문단도 개요), 개요 문단 → '바탕글'. ⌘Z.
    await newDoc();
    await type('개요 시험');
    await host(`window.__hwpStudio.commands.execute('format:outline-toggle')`); await wait(400); await focus();
    await key('Enter'); await type('둘째');
    const styleNames = async () => {
      const header = execFileSync('unzip', ['-p', await hwpx(), 'Contents/header.xml']).toString();
      const names = Object.fromEntries([...header.matchAll(/<hh:style id="(\d+)"[^>]*name="([^"]*)"/g)].map((m) => [m[1], m[2]]));
      return [...(await xml()).matchAll(/<hp:p\b[^>]*styleIDRef="(\d+)"/g)].map((m) => names[m[1]]).join('|');
    };
    r.outlineOn = await styleNames();
    await host(`window.__hwpStudio.commands.execute('format:outline-toggle')`); await wait(400); await focus();
    r.outlineOff = await styleNames();
    await key('Meta+z'); await wait(400);
    r.outlineUndo = await styleNames();

    // 개요 번호 모양(Ctrl+K,O): '1. 1.1 1.1.1' 모양을 문서 전체에 적용하면 구역 outlineShapeIDRef 가 새 번호 정의(^1. / ^1.^2)를 가리킨다. ⌘Z.
    const outlineShape = async () => {
      const id = ((await xml()).match(/outlineShapeIDRef="(\d+)"/) || [])[1];
      const header = execFileSync('unzip', ['-p', await hwpx(), 'Contents/header.xml']).toString();
      const n = (header.match(new RegExp(`<hh:numbering id="${id}"[\\s\\S]*?</hh:numbering>`)) || [''])[0];
      return [...n.matchAll(/<hh:paraHead\b[^>]*level="([12])"[^>]*>([^<]*)</g)].map((m) => m[2]).join(' ') || `none:${id}`;
    };
    r.outlineShapeBefore = await outlineShape();
    await key('Meta+k'); await key('o'); await wait(400);
    r.outlineShapeDialog = await studio().executeJavaScript(`(() => { const s = document.querySelector('select[name="outline-preset"]'); if (!s) return 'no dialog';
      s.value = String(s.options.length - 1); document.querySelector('select[name="outline-scope"]').value = 'all';
      const v = s.options[s.selectedIndex].text; document.querySelector('.dialog-btn-primary').click(); return v; })()`);
    await wait(600); await focus();
    r.outlineShape = await outlineShape();
    await key('Meta+z'); await wait(400);
    r.outlineShapeUndo = await outlineShape();

    // 하이퍼링크 연결 대상 '현재 문서 책갈피': Command ?목적;0;0;0;, 링크를 누르면 책갈피로, Ctrl+Q,B 이전·Ctrl+Q,R 다음.
    // 커서 위치는 표시 글자(Z·Y·W)를 쳐 저장 결과로 본다(배포 빌드에는 디버그 전역이 없다).
    await newDoc();
    await type('가기'); await key('Enter'); await type('목적지'); await key('ArrowLeft'); await key('ArrowLeft');
    await host(`window.__hwpStudio.commands.execute('insert:bookmark', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { const i = document.querySelector('.bm-name-input'); i.value = '목적';
      [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('넣기')).click(); return true; })()`);
    await wait(400);
    await focus();
    r.linkBm = ((await xml()).match(/<hp:bookmark [^>]*>/) || ['none'])[0];
    await key('ArrowUp'); await key('Home'); await key('Shift+ArrowRight'); await key('Shift+ArrowRight');
    await host(`window.__hwpStudio.commands.execute('insert:hyperlink', undefined, { allowDialog: true })`); await wait(400);
    r.linkDialog = await studio().executeJavaScript(`(() => { const s = document.querySelector('select[name="hyperlink-bookmark"]'); if (!s) return 'no select';
      s.value = '목적'; s.dispatchEvent(new Event('change')); const v = document.getElementById('hyperlink-uri').value;
      document.querySelector('.dialog-btn-primary').click(); return v; })()`);
    await wait(600); await focus();
    r.linkCommand = ((await xml()).match(/name="Command">(\?[^<]*)</) || [])[1] || 'none';
    // 링크 글자 위를 찾아(마우스를 올리면 주소가 title 로 뜬다) 한 번 누른다. Studio는 마우스 이동을 다음 화면 갱신 때 처리한다.
    r.linkClick = await studio().executeJavaScript(`(async () => { const page = document.querySelector('#scroll-content canvas').getBoundingClientRect();
      const c = document.getElementById('scroll-container');
      for (let y = page.top + 20; y < page.top + 320; y += 6) for (let x = page.left + 20; x < page.left + 360; x += 8) {
        c.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
        await new Promise(requestAnimationFrame);
        if (document.querySelector('[title="?목적"]')) {
          c.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, button: 0, bubbles: true }));
          document.dispatchEvent(new MouseEvent('mouseup', { clientX: x, clientY: y, button: 0, bubbles: true }));
          return 'clicked';
        }
      }
      return 'no link'; })()`);
    await wait(400); await focus();
    await type('Z');
    await key('Meta+q'); await key('b'); await type('Y');
    await key('Meta+q'); await key('r'); await type('W');
    r.linkTexts = (await paragraphs()).join('|');

    // 각주 뒤·책갈피 바로 앞 글자에 하이퍼링크: 커서 칸(각주 1칸)과 글자 위치를 맞추고, 링크 끝이 책갈피를 감싸지 않는다.
    await newDoc();
    await type('ab'); await key('Meta+n'); await key('n'); await wait(400); await type('x');
    await host(`window.__hwpStudio.commands.execute('insert:note-close')`); await wait(400); await focus();
    await type('링크');
    await host(`window.__hwpStudio.commands.execute('insert:bookmark', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('.bm-name-input').value = '끝';
      [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('넣기')).click(); return true; })()`);
    await wait(400); await focus();
    await key('Shift+ArrowLeft'); await key('Shift+ArrowLeft');
    await host(`window.__hwpStudio.commands.execute('insert:hyperlink', undefined, { allowDialog: true })`); await wait(400);
    r.objLinkDialog = await studio().executeJavaScript(`(() => { const u = document.getElementById('hyperlink-uri'); if (!u) return 'no dialog';
      const t = document.getElementById('hyperlink-text'); const v = t ? t.value : '?';
      u.value = 'https://example.com/a'; u.dispatchEvent(new Event('input')); document.querySelector('.dialog-btn-primary').click(); return v; })()`);
    await wait(600); await focus();
    await type('Z');
    {
      const x = await xml();
      const field = (x.match(/<hp:fieldBegin[^>]*type="HYPERLINK"[\s\S]*?<hp:fieldEnd[^>]*>/) || [''])[0];
      r.objLinkField = field.replace(/<hp:parameters>[\s\S]*?<\/hp:parameters>/, '').match(/<hp:t>([^<]*)<\/hp:t>/g)?.map((t) => t.slice(6, -7)).join('') ?? 'none';
      r.objLinkBmInside = /<hp:bookmark\b/.test(field);
      r.objLinkCommand = (field.match(/name="Command">([^<]*)</) || [])[1] || 'none';
      r.objLinkBody = (await sectionTexts({ skip: ['hp:footNote'] })).join('|');
      // 한/글은 각주를 닫으면 캐럿이 각주 뒤에 온다(extra-20261206 실측). 그래서 '링크'는 각주 뒤에 있다.
      r.objLinkAfterNote = x.search(/<hp:footNote[ >]/) >= 0 && x.search(/<hp:footNote[ >]/) < x.indexOf('>링크<');
    }

    // 찾아가기 구역(번호)·스타일(커서 다음, 다시 찾기 ⌘L은 처음으로 돎)·조판 부호(구역 정의, ⌘Q,L 거꾸로).
    await newDoc();
    await type('ab'); await key('Alt+Shift+Enter'); await type('cd'); await key('Enter'); await type('ef');
    await host(`window.__hwpStudio.commands.execute('format:outline-toggle')`); await wait(300); await focus();
    await key('Meta+PageUp');
    await host(`window.__hwpStudio.commands.execute('format:outline-toggle')`); await wait(300); await focus();
    const gotoTab = async (tab, js) => {
      await host(`window.__hwpStudio.commands.execute('edit:goto', undefined, { allowDialog: true })`); await wait(400);
      const v = await studio().executeJavaScript(`(() => { const b = document.querySelector('[data-goto-tab="${tab}"]'); if (!b) return 'no tab'; b.click(); ${js};
        document.querySelector('.dialog-btn-primary').click(); return 'ok'; })()`);
      await wait(500); await focus();
      return v;
    };
    r.gotoSection = await gotoTab('section', `document.querySelector('input[name="goto-section"]').value = '2'`);
    await type('S');
    await key('Meta+PageUp');
    r.gotoStyle = await gotoTab('style', `const s = document.querySelector('select[name="goto-style"]'); s.value = [...s.options].find((o) => o.text === '개요 1').value`);
    await type('T');
    await key('Meta+l'); await wait(300); await type('U');
    r.gotoCode = await gotoTab('code', `document.querySelector('select[name="goto-code"]').value = 'SectionDef'`);
    await type('V');
    await key('Meta+q'); await key('l'); await wait(300); await type('W');
    r.gotoTexts = [await sec(0), await sec(1)].join('|');

    // 날짜/시간 코드(Ctrl+K,C): 한컴 실물과 같은 DATE 필드(Command :1년 2월 3일)로 오늘 날짜, 커서는 날짜 뒤.
    await newDoc();
    await type('ab'); await key('ArrowLeft');
    await key('Meta+k'); await key('c'); await wait(500); await type('Z');
    {
      const x = await xml(); const d = new Date();
      const today = `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
      const field = (x.match(/<hp:fieldBegin[^>]*type="DATE"[\s\S]*?<hp:fieldEnd[^>]*>/) || [''])[0];
      r.dateCodeCommand = (field.match(/name="Command">([^<]*)</) || [])[1] || 'none';
      r.dateCodeText = (field.replace(/<hp:parameters>[\s\S]*?<\/hp:parameters>/, '').match(/<hp:t>([^<]*)<\/hp:t>/g) || []).map((t) => t.slice(6, -7)).join('') === today;
      r.dateCodeBody = (await bodyOf()) === `a${today}Zb`;
    }

    // 상호 참조(Ctrl+K,R): 책갈피 쪽 번호·위/아래를 한컴 실물과 같은 CROSSREF 필드로, 다시 넣으면 바뀐 쪽 번호로 다시 계산.
    await newDoc();
    await type('쪽 '); await key('Enter'); await type('목적지'); await key('ArrowLeft'); await key('ArrowLeft');
    await host(`window.__hwpStudio.commands.execute('insert:bookmark', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { const i = document.querySelector('.bm-name-input'); i.value = '참조';
      [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('넣기')).click(); return true; })()`);
    await wait(400); await focus();
    const crossRef = async (content) => {
      await key('Meta+k'); await key('r'); await wait(500);
      const v = await studio().executeJavaScript(`(() => { const k = document.querySelector('select[name="xref-kind"]'); if (!k) return 'no dialog';
        k.value = '6'; k.dispatchEvent(new Event('change')); document.querySelector('select[name="xref-content"]').value = '${content}';
        const t = document.querySelector('select[name="xref-target"]'); const v = [...t.options].map((o) => o.value).join(',');
        document.querySelector('.dialog-btn-primary').click(); return v; })()`);
      await wait(500); await focus();
      return v;
    };
    await key('ArrowUp'); await key('End');
    r.crossRefTargets = await crossRef(0);
    await crossRef(3); await type('Z');
    await host(`window.__hwpStudio.commands.execute('page:break')`); await wait(500); await focus();
    await key('Meta+PageUp'); await key('End');
    await crossRef(2);
    {
      const x = await xml();
      r.crossRefCommands = [...x.matchAll(/type="CROSSREF"[\s\S]*?name="Command">([^<]*)</g)].map((m) => m[1]).join('|');
      r.crossRefBody = await bodyOf();
    }

    // 제목 차례 표시(Ctrl+K,T)·차례 숨기기(Ctrl+K,S)·차례 만들기(차례 코드로 모으기, 필드로 넣기): 표시는 문단 맨 앞, 항목은 문단 전체,
    // 숨긴 문단은 빠짐. 한글 참조 파일 B4처럼 '<제목 차례>'에 차례 필드 시작, 항목 쪽 번호는 오른쪽 탭·점선 뒤, 빈 문단에 필드 끝.
    // 그 뒤 새 제목을 달고 [모든 차례 새로 고침]하면 항목이 늘어난다.
    await newDoc();
    await type('첫 제목'); await key('Meta+k'); await key('t'); await wait(400); await type(' 끝');
    await key('Enter'); await type('숨긴 제목'); await key('Meta+k'); await key('t'); await wait(300); await key('Meta+k'); await key('s'); await wait(300);
    await key('Meta+PageUp');
    await host(`window.__hwpStudio.commands.execute('tool:toc-make', undefined, { allowDialog: true })`); await wait(400);
    r.tocDialog = await studio().executeJavaScript(`(() => { const b = document.querySelector('input[name="toc-marks"]'); if (!b) return 'no dialog';
      document.querySelector('.dialog-btn-primary').click(); return 'ok'; })()`);
    await wait(500); await focus(); await type('Z');
    {
      const x = await xml();
      // 한글 2022: ignore 1=제목 차례 표시, 0=차례 숨김(2026-10-24 참조 파일 B4).
      r.tocMarks = [...x.matchAll(/<hp:titleMark ignore="(\d)"\/>/g)].map((m) => m[1]).join(',');
      const paras = x.match(/<hp:p\b[\s\S]*?<\/hp:p>/g);
      r.tocBody = (await paragraphs()).join('|');
      r.tocField = /type="TABLEOFCONTENTS"[^>]*fieldid="628387683"/.test(x) && /<hp:fieldEnd [^>]*fieldid="628387683"/.test(x);
      const tocPr = paras[1].match(/paraPrIDRef="(\d+)"/)[1];
      const header = execFileSync('unzip', ['-p', await hwpx(), 'Contents/header.xml']).toString();
      const tabPr = header.match(new RegExp(`<hh:paraPr id="${tocPr}"[^>]*tabPrIDRef="(\\d+)"`))?.[1];
      // 쪽 번호 탭은 본문 오른쪽 끝(HwpUnitChar case pos = 본문 폭, 한글 B4와 같음).
      const page = x.match(/<hp:pagePr [^>]*width="(\d+)"[\s\S]*?<hp:margin [^>]*gutter="(\d+)" left="(\d+)" right="(\d+)"/);
      const body = page ? page[1] - page[2] - page[3] - page[4] : -1;
      r.tocTab = new RegExp(`<hh:tabPr id="${tabPr}"[^>]*>[\\s\\S]*?<hh:tabItem pos="${body}" type="RIGHT" leader="DASH" unit="HWPUNIT"`).test(header);
    }
    await key('Meta+PageDown'); await key('End'); await key('Enter'); await type('셋째 제목'); await key('Meta+k'); await key('t'); await wait(300);
    await host(`window.__hwpStudio.commands.execute('tool:toc-refresh-all')`); await wait(500);
    r.tocRefreshBody = (await paragraphs()).join('|');

    // 색인 표시(Ctrl+K,I, 커서 앞 낱말로 채움)·색인 만들기(커서 자리, 한글처럼 빈 문단 둘 뒤 `낱말<기본 탭>쪽`).
    await newDoc();
    await type('사과'); await key('Meta+k'); await key('i'); await wait(400);
    r.indexPrefill = await studio().executeJavaScript(`(() => { const i = document.querySelector('input[name="index-first"]'); if (!i) return 'no dialog';
      const v = i.value; document.querySelector('.dialog-btn-primary').click(); return v; })()`);
    await wait(400); await focus(); await type('Z'); await key('Enter');
    await host(`window.__hwpStudio.commands.execute('tool:index-make')`); await wait(500);
    {
      const x = await xml();
      r.indexMark = /사과<\/hp:t>[\s\S]*?<hp:indexmark><hp:firstKey>사과<\/hp:firstKey><\/hp:indexmark>[\s\S]*?<hp:t>Z/.test(x);
      r.indexBody = (await paragraphs()).join('|');
    }

    // 감추기(Ctrl+N,S): 감출 내용 대화상자 → 문단 맨 앞 pageHiding, 다시 열면 지금 설정으로 채워지고 모두 끄면 지움.
    await newDoc();
    await type('표지'); await key('Meta+n'); await key('s'); await wait(400);
    const hideDlg = (pick) => studio().executeJavaScript(`(() => { const b = [...document.querySelectorAll('input[name^="page-hide-"]')]; if (b.length !== 6) return 'no dialog';
      const was = b.map((x) => x.checked ? 1 : 0).join(''); b.forEach((x, i) => { x.checked = ${JSON.stringify(pick)}[i] === '1'; });
      document.querySelector('.dialog-btn-primary').click(); return was; })()`);
    r.pageHideFirst = await hideDlg('110001');
    await wait(400); await focus(); await type('Z');
    r.pageHideXml = (await xml()).match(/<hp:pageHiding[^>]*\/>/)?.[0] ?? '';
    await key('Meta+n'); await key('s'); await wait(400);
    r.pageHideAgain = await hideDlg('000000');
    await wait(400);
    r.pageHideCleared = !/<hp:pageHiding/.test(await xml());

    // 파일 이름 넣기(파일 이름만): `%pat` `$F` 필드, 뒤에 친 글자는 필드 밖.
    await newDoc();
    await type('A');
    await host(`window.__hwpStudio.commands.execute('insert:file-name')`); await wait(400);
    await focus(); await type('Z');
    {
      const x = await xml();
      const m = x.match(/<hp:fieldBegin[^>]*type="PATH"[\s\S]*?name="Command">\$F<[\s\S]*?<hp:t>([^<]+)<\/hp:t>[\s\S]*?<hp:fieldEnd[\s\S]*?<hp:t>Z<\/hp:t>/);
      r.fileNameField = m?.[1] ?? x.slice(x.indexOf('<hp:p '), x.indexOf('<hp:p ') + 1500);
    }

    // 한자로 바꾸기(F9): 캐럿 앞 글자 → 한자 목록(國 먼저)·漢字, 같은 자리 F9로 되돌림, 漢字(한글) 형식, Alt+F9 블록 한글로.
    await newDoc();
    await type('국');
    const hanjaPick = (format) => studio().executeJavaScript(`(() => { const l = document.querySelector('select[name="hanja-list"]'); if (!l) return 'no dialog';
      const first = l.options[0].value; document.querySelector('input[name="hanja-format"][value="${format}"]').click();
      document.querySelector('.dialog-btn-primary').click(); return first; })()`);
    await key('F9'); await wait(400); r.hanjaFirst = await hanjaPick('hanja'); await wait(400); await focus();
    r.hanjaOne = await bodyText();
    await key('F9'); await wait(400); r.hanjaBack = await bodyText();
    await key('F9'); await wait(400); await hanjaPick('hanja-hangul'); await wait(400); await focus(); await type('Z');
    r.hanjaPair = await bodyText();
    await key('Shift+Home'); await key('Alt+F9'); await wait(400);
    r.hanjaToHangul = await bodyText();

    // 쪽 지우기: 가운데 쪽(내용과 쪽 나눔) → 앞뒤 쪽만 남음, 마지막 쪽 → 앞 쪽과의 나눔까지 지움.
    await newDoc();
    const pageBreak = () => host(`window.__hwpStudio.commands.execute('page:break')`);
    await type('A'); await pageBreak(); await wait(200); await type('B'); await pageBreak(); await wait(200); await type('C'); await wait(300);
    const paraTexts = async () => (await paragraphs()).join('|');
    await key('Meta+PageUp'); await key('Alt+PageDown'); await wait(300);
    await host(`window.__hwpStudio.commands.execute('page:delete-page')`); await wait(500);
    r.deletePageMid = await paraTexts();
    await focus(); await key('Alt+PageUp'); await wait(200); await type('Y');
    await key('Meta+PageDown'); await wait(200);
    await host(`window.__hwpStudio.commands.execute('page:delete-page')`); await wait(500);
    r.deletePageLast = await paraTexts();
    await key('Meta+z'); await wait(300);
    r.deletePageUndo = await paraTexts();

    // 쪽 복사하기·붙이기: 1쪽(A)을 복사해 2쪽 뒤에 붙이면 A·B·A·C 네 쪽, ⌘Z로 셋. 마지막 쪽 뒤 붙이기는 문서 끝 새 쪽.
    const pageBreaks = async () => ((await xml()).match(/pageBreak="1"/g) ?? []).length;
    await newDoc();
    await type('A'); await pageBreak(); await wait(200); await type('B'); await pageBreak(); await wait(200); await type('C'); await wait(300);
    await key('Meta+PageUp'); await wait(200);
    await host(`window.__hwpStudio.commands.execute('page:copy-page')`); await wait(300);
    await focus(); await key('Alt+PageDown'); await wait(300);
    await host(`window.__hwpStudio.commands.execute('page:paste-page')`); await wait(600);
    r.pastePage = `${await paraTexts()}:${await pageBreaks()}`;
    await focus(); await key('Meta+z'); await wait(400);
    r.pastePageUndo = `${await paraTexts()}:${await pageBreaks()}`;
    await key('Meta+PageDown'); await wait(200);
    await host(`window.__hwpStudio.commands.execute('page:paste-page')`); await wait(600);
    r.pastePageEnd = `${await paraTexts()}:${await pageBreaks()}`;

    // 개인 정보 찾아서 보호: 대화상자는 한/글 2022처럼 종류가 모두 꺼진 채 열린다(2026-12-05 실측). 전화·전자우편을 켜고
    // 찾기 1/2 → 보호하기(전화) → 모두 보호(남은 전자우편 1개) → ⌘Z는 모두 보호만 되돌림.
    await newDoc(); await type('연락 010-1234-5678 메일 hong@example.com');
    await host(`window.__hwpStudio.commands.execute('tool:personal-info-protect', undefined, { allowDialog: true })`); await wait(400);
    const pii = (action) => studio().executeJavaScript(`(async () => { document.querySelector('.personal-info-dialog [data-action="${action}"]').click();
      await new Promise((r) => setTimeout(r, 400)); return document.querySelector('.personal-info-dialog .find-dialog-status').textContent; })()`);
    r.piiDefault = await studio().executeJavaScript(`(() => { const boxes = [...document.querySelectorAll('.personal-info-dialog input[name="personal-info-kind"]')];
      const on = boxes.filter((c) => c.checked).map((c) => c.value).join(',');
      for (const c of boxes) if (['phone', 'email'].includes(c.value)) c.click();
      return \`\${boxes.length}:\${on}\`; })()`);
    r.piiFind = await pii('find');
    await pii('protect'); r.piiOne = await bodyText();
    r.piiAll = `${await pii('protect-all')}|${await bodyText()}`;
    await focus(); await key('Meta+z'); await wait(400);
    r.piiUndo = await bodyText();
    await studio().executeJavaScript(`document.querySelector('.personal-info-dialog .dialog-close').click(), true`);

    // 미리 보기: 2쪽 문서의 2쪽에서 열면 '2/2쪽 · A4 · 쪽 맞춤', PageUp → 1쪽, 여러 쪽은 두 쪽 모두, Esc로 닫힘.
    await newDoc(); await type('A'); await pageBreak(); await wait(200); await type('B'); await wait(300);
    await host(`window.__hwpStudio.commands.execute('file:preview', undefined, { allowDialog: true })`); await wait(800);
    const preview = () => studio().executeJavaScript(`(() => { const v = document.querySelector('.print-preview');
      return v ? v.querySelector('.print-preview-status').textContent + '#' + v.querySelectorAll('.print-preview-page svg').length : 'none'; })()`);
    r.previewOpen = await preview();
    await key('PageUp'); await wait(300); r.previewPrev = await preview();
    await studio().executeJavaScript(`document.querySelector('.print-preview [data-action="multi"]').click(), true`); await wait(300);
    r.previewMulti = await preview();
    await key('Escape'); await wait(300); r.previewClosed = await preview();

    // 한자 발음 표시: 國家 위에 국·가, 다시 고르면 사라짐(문서는 그대로).
    await newDoc(); await focus(); await type('國家'); await wait(300);
    const readings = () => studio().executeJavaScript(`[...document.querySelectorAll('.hanja-pronounce-layer span')].map((s) => s.textContent).join('|')`);
    await host(`window.__hwpStudio.commands.execute('view:hanja-pronounce')`); await wait(600);
    r.hanjaPronounce = `${await readings()}:${await bodyText()}`;
    await host(`window.__hwpStudio.commands.execute('view:hanja-pronounce')`); await wait(600);
    r.hanjaPronounceOff = await readings();

    // 맞춤법(F8)·맞춤법 도우미: 입력이 멈추면 틀린 말 3곳에 밑줄. 캐럿(문서 끝)에서 시작하므로 [처음부터]를 묻고,
    // 부억 모두 바꾸기(2곳) → 갈께 바꾸기 → 마침. ⌘Z는 마지막 바꾸기만 되돌린다.
    await newDoc(); await type('부억 갈께 부억'); await wait(1000);
    r.spellLine = await studio().executeJavaScript(`document.querySelectorAll('[data-rhwp-spell-page] div').length`);
    await focus(); await key('F8'); await wait(400);
    const spell = (action) => studio().executeJavaScript(`(async () => { document.querySelector('.spelling-dialog [data-action="${action}"]').click();
      await new Promise((r) => setTimeout(r, 400)); const d = document.querySelector('.spelling-dialog');
      return d.querySelector('.find-dialog-input').value + '|' + d.querySelector('.find-dialog-status').textContent; })()`);
    r.spellWrap = await spell('main');
    r.spellFirst = await spell('main');
    await spell('replace-all'); r.spellAll = await bodyText();
    r.spellDone = `${await spell('replace')}|${await bodyText()}`;
    await focus(); await key('Meta+z'); await wait(400); r.spellUndo = await bodyText();
    await studio().executeJavaScript(`document.querySelector('.spelling-dialog [data-action="close"]').click(), true`);

    // 그림 파일로 저장: 글상자를 골라 저장하면 PNG 파일이 생긴다.
    await newDoc(); await type('본문');
    await host(`window.__hwpStudio.commands.execute('insert:textbox')`); await wait(300);
    await studio().executeJavaScript(`(() => { const sc = document.querySelector('#scroll-content'); const b = sc.getBoundingClientRect();
      const x = b.left + b.width / 2 - 100, y = b.top + 250;
      sc.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, button: 0, bubbles: true }));
      sc.dispatchEvent(new MouseEvent('mousemove', { clientX: x + 150, clientY: y + 80, buttons: 1, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: x + 150, clientY: y + 80, button: 0, bubbles: true })); return true; })()`);
    await wait(800); await key('Escape'); // 그린 글상자는 안에 글을 쓰는 상태다. Esc로 개체를 고른다
    await host(`window.__hwpStudio.commands.execute('insert:save-object-image')`);
    for (let i = 0; i < 20 && !r.objectImage; i++) await wait(250);
    await key('Escape');

    // 공공누리 넣기: 영리 목적 허용하지 않음 → 출처표시-상업적이용금지 문장, ⌘Z.
    await newDoc(); await type('a');
    await host(`window.__hwpStudio.commands.execute('insert:kogl', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('input[name="kogl-commercial"][value="0"]').click();
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(500); r.kogl = await bodyText();
    await focus(); await key('Meta+z'); await wait(400); r.koglUndo = await bodyText();

    // 메일 머지: ⌘K,M 표시 달기 '이름' → {{이름}}. Alt+M은 자료 파일 선택(.csv…)을 연다. CSV 두 레코드로 만들면
    // 미저장 확인(저장 안 함) 뒤 쪽을 나눈 결과 문서가 열린다.
    await newDoc(); await type('귀하 ');
    await key('Meta+k'); await key('m'); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('#dlg-mail-merge-field').value = '이름';
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(500); await focus(); r.mailMergeMark = await bodyText();
    await studio().executeJavaScript(`(() => { window.__mmPick = new Promise((res) => { const orig = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () { HTMLInputElement.prototype.click = orig; res(this.type + ':' + this.accept); };
      setTimeout(() => { HTMLInputElement.prototype.click = orig; res('none'); }, 2000); }); return true; })()`);
    await key('Alt+m'); r.mailMergePicker = await studio().executeJavaScript('window.__mmPick');
    await host(`window.__hwpStudio.commands.execute('tool:mail-merge', { bytes: new TextEncoder().encode('이름,나이\\n홍길동,3\\n김철수,4\\n'), fileName: 'a.csv' })`);
    await wait(800);
    await studio().executeJavaScript(`(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '저장 안 함')?.click(); return true; })()`);
    await wait(1500);
    r.mailMergeResult = `${(await paragraphs()).filter(Boolean).join('|')}:${(await xml()).match(/pageBreak="1"/g)?.length ?? 0}`;

    // 표 세로쓰기 기호 대체(한글 2022 실측 규칙): 셀 글자 가.나,'다'3.5 → 세로쓰기 → 미리 보기 SVG에는 가︒나︑'다'3︒5
    // (마침표·쉼표는 영숫자 사이도 바꾸고 곧은 따옴표는 그대로), 문서 글자는 그대로.
    await newDoc(); await makeTable(1, 1); await type("가.나,'다'3.5");
    await host(`window.__hwpStudio.commands.execute('table:cell-props', undefined, { allowDialog: true })`); await wait(600);
    await studio().executeJavaScript(`(() => { [...document.querySelectorAll('.dialog-btn-group button')].find((b) => b.textContent === '세로쓰기').click();
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(600);
    await host(`window.__hwpStudio.commands.execute('file:preview', undefined, { allowDialog: true })`); await wait(1000);
    const svgText = await studio().executeJavaScript(`[...document.querySelectorAll('.print-preview-page svg text')].map((t) => t.textContent).join('')`);
    r.verticalPunct = `${svgText.includes("가︒나︑'다'3︒5")}|${(await tableCells()).join(',').replaceAll('&apos;', "'")}`;
    await key('Escape'); await wait(300);

    // 스타일마당: 개요 1(⌘3) 문단에 보고서 1 → 글자 크기 15pt, ⌘Z → 10pt, 프레젠테이션 1 → 28pt, 처음 값으로 → 10pt.
    const charHeight = async () => {
      const id = (await xml()).match(/<hp:run charPrIDRef="(\d+)"[^>]*><hp:t>제목/)?.[1];
      const header = execFileSync('unzip', ['-p', await hwpx(), 'Contents/header.xml']).toString();
      return header.match(new RegExp(`<hh:charPr id="${id}" height="(\\d+)"`))?.[1];
    };
    const styleGallery = async (value, button = '.dialog-btn-primary') => {
      await host(`window.__hwpStudio.commands.execute('format:style-gallery', undefined, { allowDialog: true })`); await wait(500);
      await studio().executeJavaScript(`(() => { const s = document.querySelector('select[aria-label="스타일마당 목록"]'); s.value = '${value}';
        s.dispatchEvent(new Event('change')); [...document.querySelectorAll('.dialog-btn')].find((b) => ${JSON.stringify(button)} === '.dialog-btn-primary'
          ? b.classList.contains('dialog-btn-primary') : b.textContent === ${JSON.stringify(button)}).click(); return true; })()`);
      await wait(800); await focus();
    };
    await newDoc(); await type('제목'); await key('Meta+3'); await wait(400);
    await styleGallery(1); r.styleSet = await charHeight();
    await key('Meta+z'); await wait(400); r.styleSetUndo = await charHeight();
    await styleGallery(5); const big = await charHeight();
    await styleGallery(5, '처음 값으로'); r.styleSetReset = `${big}|${await charHeight()}`;

    // 문서마당(⌘⌥N): 회의록 양식을 이름 없는 새 문서로 연다.
    await newDoc(); await key('Meta+Alt+n'); await wait(600);
    await studio().executeJavaScript(`(() => { document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(1800);
    r.docTemplate = `${(await paragraphs()).filter(Boolean)[0]}|${(await tableCells()).slice(0, 3).join(',')}`;

    // 줄 번호: 세 문단 → 줄 번호 표시(미리 보기 1,2,3·HWPX showLineNumber="1"), 둘째 문단 건너뜀(1,2),
    // 설정 번호 간격 2(2), ⌘Z(1,2).
    const lineNums = async () => {
      await host(`window.__hwpStudio.commands.execute('file:preview', undefined, { allowDialog: true })`); await wait(1000);
      const t = await studio().executeJavaScript(`[...document.querySelectorAll('.print-preview-page svg text')].map((t) => t.textContent).filter((s) => /^\\d+$/.test(s)).join(',')`);
      await key('Escape'); await wait(300); await focus();
      return t;
    };
    await newDoc(); await type('가'); await key('Enter'); await type('나'); await key('Enter'); await type('다');
    await host(`window.__hwpStudio.commands.execute('page:line-number-toggle')`); await wait(500);
    r.lineNumbers = `${await lineNums()}|${/showLineNumber="1"/.test(await xml())}`;
    await key('ArrowUp'); await host(`window.__hwpStudio.commands.execute('page:line-number-skip')`); await wait(500);
    r.lineNumberSkip = await lineNums();
    await host(`window.__hwpStudio.commands.execute('page:line-number-settings', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('#ln-count').value = '2'; document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(500); await focus(); r.lineNumberCount = await lineNums();
    await key('Meta+z'); await wait(400); r.lineNumberUndo = await lineNums();

    // 쪽 윤곽(⌘G,L): 끄면 쪽 캔버스 위/아래가 잘리고 전체 높이가 줄며, 끈 채로 입력되고, 다시 켜면 원래대로.
    await newDoc(); await type('A'); await pageBreak(); await wait(200); await type('B'); await wait(300);
    const outline = () => studio().executeJavaScript(`(() => { const c = document.querySelector('#scroll-content');
      return c.style.height + ':' + [...c.querySelectorAll('canvas')].map((x) => x.style.clipPath ? 'clip' : '-').join(''); })()`);
    const outlineBefore = await outline();
    await key('Meta+g'); await key('l'); await wait(800); const outlineOff = await outline();
    await type('Z'); await wait(300);
    await key('Meta+g'); await key('l'); await wait(800); const outlineOn = await outline();
    r.pageOutline = `${parseFloat(outlineOff) < parseFloat(outlineBefore)}|${outlineOff.includes('clip')}|${outlineOn === outlineBefore}|${(await paragraphs()).filter(Boolean).join('|')}`;

    // 문서 암호(보안 메뉴): 암호 없는 문서의 변경/해제는 안내만. 설정 → 저장(이름·암호·확인) → 저장본을 다시 열면
    // 암호를 묻고 맞으면 열림. 변경/해제에서 해제 → 저장본은 암호 없이 열림.
    await studio().executeJavaScript('window.__pw = []; true');
    ipcMain.handle('pick-save-file', (_e, name) => ({ id: 1, name }));
    ipcMain.handle('save-file', async (_e, _id, bytes) => {
      await studio().executeJavaScript(`window.__pw.push(${JSON.stringify(Buffer.from(bytes).toString('base64'))})`); return true; });
    // 저장 흐름의 대화상자(형식·이름·암호)를 차례로 확인하고 파일이 써질 때까지 기다린다.
    const passSave = async (n) => studio().executeJavaScript(`(async () => { for (let i = 0; i < 60 && window.__pw.length < ${n}; i++) {
      const a = document.getElementById('hwp-save-password-input'), c = document.getElementById('hwp-save-password-confirmation');
      if (a && c && !a.value) { a.value = 'abcde'; c.value = 'abcde'; }
      const o = document.querySelector('input[name="open"]'), oc = document.querySelector('input[name="openConfirm"]');
      if (o && oc && !o.value) { o.value = 'abcde'; oc.value = 'abcde'; } // HWPX로 저장하는 문서는 [열기/쓰기 암호 설정]을 연다
      document.querySelector('.dialog-btn-primary')?.click(); await new Promise((r) => setTimeout(r, 200)); }
      return window.__pw.length; })()`);
    const reopen = async (n) => { host(`(async () => { const s = atob(window.__hwpStudio.element.contentWindow.__pw[${n}]);
      const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); await window.__hwpStudio.loadFile(b, 'pw.hwp'); })()`).catch(() => {});
      await wait(1500);
      return studio().executeJavaScript(`(async () => { const a = document.getElementById('hwp-password-input');
        if (!a) return 'open'; a.value = 'abcde'; document.querySelector('.dialog-btn-primary').click(); await new Promise((r) => setTimeout(r, 1500)); return 'asked'; })()`); };
    await newDoc(); await type('secret');
    await host(`window.__hwpStudio.commands.execute('security:password-change', undefined, { allowDialog: true })`); await wait(400);
    const pwToast = await studio().executeJavaScript(`document.getElementById('rhwp-toast-container')?.textContent ?? ''`);
    host(`window.__hwpStudio.commands.execute('security:password-set', undefined, { allowDialog: true })`).catch(() => {});
    await wait(500); const pwSaved = await passSave(1);
    const pwAsked = await reopen(0); await wait(500); const pwText = await bodyText();
    host(`window.__hwpStudio.commands.execute('security:password-change', undefined, { allowDialog: true })`).catch(() => {});
    await wait(500);
    // [현재 암호]가 틀리면 안내하고 대화상자에 머문다. 맞으면 해제로 저장.
    const pwWrong = await studio().executeJavaScript(`(async () => { document.querySelector('input[name="pw-current"]').value = 'wrong';
      document.querySelector('.dialog-btn-primary').click(); await new Promise((r) => setTimeout(r, 200));
      return (document.querySelector('[data-role="error"]')?.textContent ?? '') + '/' + !!document.querySelector('input[name="pw-current"]'); })()`);
    await studio().executeJavaScript(`(() => { document.querySelector('input[name="pw-current"]').value = 'abcde';
      document.querySelector('input[name="pw-choice"][value="remove"]').click();
      document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    const pwSaved2 = await passSave(2);
    const pwPlain = await reopen(1); await wait(500);
    r.documentPassword = `${pwToast.includes('문서 암호가 없습니다')}|${pwSaved}|${pwAsked}|${pwText}|${pwWrong}|${pwSaved2}|${pwPlain}|${await bodyText()}`;

    // 바탕쪽(쪽 메뉴): 대화상자(양쪽·현재 구역부터) → 막대가 뜨고 본문 자리에서 바탕쪽을 입력 → ⇧Esc 닫기 →
    // masterpage0.xml에 바탕쪽 글, 본문은 그대로. ⌘Z는 고치는 상태로 돌아간다.
    const mpBar = () => studio().executeJavaScript(`document.getElementById('master-page-bar')?.textContent ?? ''`);
    await newDoc(); await type('본문');
    await host(`window.__hwpStudio.commands.execute('page:master-page', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(800); await focus();
    const mpOpen = await mpBar();
    await type('바탕'); await key('Shift+Escape'); await wait(800);
    const mpClosed = await mpBar();
    const mpXml = execFileSync('unzip', ['-p', await hwpx(), 'Contents/masterpage0.xml']).toString();
    const mpBody = (await paragraphs()).filter(Boolean).join('|');
    await focus(); await key('Meta+z'); await wait(800);
    r.masterPage = `${mpOpen.includes('바탕쪽')}|${mpClosed === ''}|${/<hp:t>바탕<\/hp:t>/.test(mpXml)}|${mpBody}|${(await mpBar()).includes('바탕쪽')}`;
    await key('Shift+Escape'); await wait(500);
    // 구역 마지막 쪽 바탕쪽(겹치게 하기 켬): 대화상자에서 종류·겹치기 → 입력 → 닫기 → LAST_PAGE pageDuplicate="1"에 글.
    await newDoc(); await type('본문');
    await host(`window.__hwpStudio.commands.execute('page:master-page', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('input[name="mp-kind"][value="3"]').click();
      document.querySelector('input[name="mp-overlap"]').click(); document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(800); await focus(); await type('끝'); await key('Shift+Escape'); await wait(800);
    const lastFile = await hwpx();
    const lastXml = execFileSync('unzip', ['-Z1', lastFile]).toString().split('\n').filter((n) => /masterpage\d+\.xml$/.test(n))
      .map((n) => execFileSync('unzip', ['-p', lastFile, n]).toString()).find((x) => x.includes('LAST_PAGE')) ?? '';
    r.lastMasterPage = `${/type="LAST_PAGE"[^>]*pageDuplicate="1"/.test(lastXml)}|${/<hp:t>끝<\/hp:t>/.test(lastXml)}|${(await paragraphs()).filter(Boolean).join('|')}`;

    // 점자로 바꾸기: 블록 → 기본 코드 ASCII 점자(한/글 2022 기본값, 약자 가·나·다 = $ci), ⌘Z 한 번에 원래 글. 점자 문서는 새 문서로 열리고 원본은 그대로.
    await newDoc(); await type('가나다'); await key('Shift+Home');
    await host(`window.__hwpStudio.commands.execute('file:braille-selection', undefined, { allowDialog: true })`); await wait(500);
    const brSel = await bodyText(); await focus(); await key('Meta+z'); await wait(500);
    const brUndo = await bodyText();
    host(`window.__hwpStudio.commands.execute('file:braille-document', undefined, { allowDialog: true })`).catch(() => {}); await wait(800);
    // 고친 원본이라 미저장 확인이 뜨면 '저장 안 함'을 누른다.
    await studio().executeJavaScript(`(() => { const d = [...document.querySelectorAll('.dialog-btn')].find((b) => /저장 안 함/.test(b.textContent)); d?.click(); return !!d; })()`);
    await wait(1500);
    r.braille = `${brSel}|${brUndo}|${await bodyText()}`;

    // 로마자로 바꾸기: 블록 한글 → 일반(비음화·유음화·구개음화, 사전 고유 명사만 대문자)·사람 이름, 실행 취소 한 번.
    const romanizeSel = async (mode) => {
      await key('Shift+Home');
      await host(`window.__hwpStudio.commands.execute('insert:romanize', undefined, { allowDialog: true })`); await wait(400);
      await studio().executeJavaScript(`(() => { document.querySelector('input[name="char-convert-mode"][value="${mode}"]').click();
        document.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(500); await focus();
    };
    await newDoc(); await type('종로 신라 해돋이'); await romanizeSel('general'); await type('Z');
    r.romanGeneral = await bodyText();
    await key('Meta+z'); await key('Meta+z'); await wait(400);
    r.romanUndo = await bodyText();
    await newDoc(); await type('홍길동'); await romanizeSel('name');
    r.romanName = await bodyText();
    // 낱말마다 제자리에서 바꿔 글자 모양 경계를 지킨다('신라'만 굵게).
    await newDoc(); await type('종로 신라');
    await key('Shift+ArrowLeft'); await key('Shift+ArrowLeft'); await key('Meta+b'); await key('End');
    const romanBefore = (await runs()).map((x) => x.split(':')[0]);
    await romanizeSel('general');
    const romanAfter = await runs();
    r.romanRuns = romanAfter.join('|');
    r.romanRunsKept = romanBefore.length === 2 && romanBefore[0] !== romanBefore[1]
      && romanAfter.join('|') === `${romanBefore[0]}:Jongno |${romanBefore[1]}:Silla`;
    // 블록에 표(문단 안 개체)가 섞이면 바꾸지 않는다(개체를 지우지 않음).
    // 블록에 글자처럼 취급한 수식이 섞이면 바꾸지 않는다(수식을 지우지 않음).
    await newDoc(); await type('서울');
    await host(`window.__hwpStudio.commands.execute('insert:equation', undefined, { allowDialog: true })`); await wait(600);
    await key('Escape'); await focus(); await key('End'); await type('부산'); await key('Shift+Home');
    await host(`window.__hwpStudio.commands.execute('insert:romanize', undefined, { allowDialog: true })`); await wait(400);
    await studio().executeJavaScript(`(() => { document.querySelector('.dialog-btn-primary').click(); return true; })()`);
    await wait(500);
    r.romanObjectToast = await studio().executeJavaScript(`document.getElementById('rhwp-toast-container')?.textContent ?? ''`);
    await focus();
    const romanObj = await xml();
    r.romanObject = `${(romanObj.match(/<hp:equation\b/g) || []).length}:${(await bodyText())}`;

    // 개체 배치(빠른 메뉴): 넣은 글상자(글 앞으로) → Esc로 선택 → ⇧End 글 뒤로 → ⇧Home 글 앞으로 → ⌘Z.
    // 빠른 메뉴 ⇧F10(캐럿 자리 메뉴), 문서 닫기 ⌘F4(빈 새 문서).
    const wraps = async () => ((await xml()).match(/textWrap="[A-Z_]*"/g) ?? []).join(',');
    await newDoc(); await type('본문');
    await host(`window.__hwpStudio.commands.execute('insert:textbox')`); await wait(300);
    await studio().executeJavaScript(`(() => { const sc = document.querySelector('#scroll-content'); const b = sc.getBoundingClientRect();
      const x = b.left + b.width / 2 - 100, y = b.top + 250;
      sc.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, button: 0, bubbles: true }));
      sc.dispatchEvent(new MouseEvent('mousemove', { clientX: x + 150, clientY: y + 80, buttons: 1, bubbles: true }));
      document.dispatchEvent(new MouseEvent('mouseup', { clientX: x + 150, clientY: y + 80, button: 0, bubbles: true })); return true; })()`);
    await wait(800); await key('Escape');
    await key('Shift+End'); await wait(300); r.wrapBehind = await wraps();
    await key('Shift+Home'); await wait(300); r.wrapFront = await wraps();
    await key('Meta+z'); await wait(300); r.wrapUndo = await wraps();
    await key('Escape'); await focus(); await key('Shift+F10'); await wait(400);
    r.quickMenu = await studio().executeJavaScript(`(() => { const m = [...document.querySelectorAll('.context-menu')]
      .find((e) => getComputedStyle(e).display !== 'none' && e.childElementCount); return m ? m.textContent.includes('복사하기') : false; })()`);
    await key('Escape'); await focus(); await key('Meta+F4'); await wait(800);
    // 고친 문서라 미저장 확인(저장|저장 안 함|취소)이 뜬다. 저장 안 함 → 빈 새 문서.
    r.closePrompt = await studio().executeJavaScript(`(() => { const b = [...document.activeElement.parentElement.querySelectorAll('button')];
      const t = b.map((x) => x.textContent.trim()).join('|'); b.find((x) => x.textContent.trim() === '저장 안 함')?.click(); return t; })()`);
    await wait(1200);
    r.closeDoc = (await paragraphs()).join('|');

    // 판정마다 이름을 붙여 실패한 것만 실제값과 함께 낸다. 한 판정이 예외를 던져도 나머지는 평가한다.
    const checks = [
      ['easyCalc', () => r.easyCalc],
      ['pageDialog', () => r.pageDialog === 'ok'],
      ['pageNum', () => /pos="BOTTOM_RIGHT"/.test(r.pageNum)],
      ['pageNum', () => /formatType="ROMAN_CAPITAL"/.test(r.pageNum)],
      ['pageText', () => r.pageText.join('') === '본문'],
      ['pageDialogPrefill', () => r.pageDialogPrefill === '6,2'],
      ['pageNumCount', () => r.pageNumCount === 1],
      ['pageNum2', () => /pos="TOP_CENTER"/.test(r.pageNum2)],
      ['pageNumUndo', () => /pos="BOTTOM_RIGHT"/.test(r.pageNumUndo)],
      ['quickMark', () => r.quickMark === 'Zabc'],
      ['moveUp', () => r.moveUp === 'a|c|b'],
      ['moveDown', () => r.moveDown === 'a|b|c'],
      ['moveUndo', () => r.moveUndo === 'a|b|c'],
      ['moveCaret', () => r.moveCaret === 'a|b|c!'],
      ['sectionBreak', () => r.sectionBreak === 'ab|Xcd'],
      ['sectionUndo', () => r.sectionUndo === 'abcd'],
      ['autofill', () => r.autofill === '1,2,3,4,5,6,7,8,9,10'],
      ['autofillUndo', () => r.autofillUndo === '1,2,,,,,,,,'],
      ['exitTable', () => r.exitTable],
      ['multicolumn', () => r.multicolumn === '1,2'],
      ['multicolumnText', () => r.multicolumnText === 'ab|cd'],
      ['dateDefault', () => r.dateDefault],
      ['dateDialog', () => r.dateDialog === 15],
      ['dateIso', () => r.dateIso],
      ['tableFirstCell', () => r.tableFirstCell === ',y'],
      ['docInfo', () => r.docInfo === '10,2,4,2,1,true,6,true'],
      ['fontReplace', () => r.fontReplace === 'true,true,true,true,true,true'],
      ['summaryOle', () => r.summaryOle === 'True'],
      ['china', () => r.china === '漢語 發展 한글 abc'],
      ['chinaUndo', () => r.chinaUndo === '汉语 发展 한글 abc'],
      ['columnMove', () => r.columnMove === 'aX|bY'],
      ['objectTab', () => r.objectTab === 'border'],
      ['objectPrev', () => r.objectPrev === ',q'],
      ['romanRunsKept', () => r.romanRunsKept],
      ['romanObject', () => r.romanObject === '1:서울부산'],
      ['romanObjectToast', () => r.romanObjectToast.includes('개체가 섞인')],
      ['tableFlip', () => r.tableFlip === '3x2:d,a,e,b,f,c'],
      ['tableFlipUndo', () => r.tableFlipUndo === '2x3:a,b,c,d,e,f'],
      ['tableStyle', () => r.tableStyle === 'true:true:a,,,,,,,,'],
      ['dropCap2', () => r.dropCap2 === 'DoubleLine:가:나다라'],
      ['dropCap3', () => r.dropCap3 === 'TripleLine:가:나다라'],
      ['dropCapNone', () => r.dropCapNone === '-::가나다'],
      ['dropCapUndo', () => r.dropCapUndo === 'TripleLine'],
      ['columnDirection', () => r.columnDirection === 'RIGHT'],
      ['columnDirectionKept', () => r.columnDirectionKept === 'RIGHT'],
      ['columnDirectionUndo', () => r.columnDirectionUndo === 'LEFT'],
      ['grayscale', () => r.grayscale === 'grayscale(1)|none'],
      ['memo', () => r.memo === 'true:첫 메모|첫 메모|가나 다라'],
      ['memoEdit', () => r.memoEdit === 'true:고친 메모|고친 메모|가나 다라'],
      ['memoDelete', () => r.memoDelete === 'none||가나 다라'],
      ['memoUndo', () => r.memoUndo === 'true:고친 메모|고친 메모|가나 다라'],
      ['memoNext', () => r.memoNext === '가나 Z다라'],
      ['insertFile', () => /^ab\|?XY$/.test(r.insertFile)],
      ['insertFileUndo', () => r.insertFileUndo === 'XY'],
      ['insertFileBroken', () => r.insertFileBroken === 'XY'],
      ['insertFileOver', () => r.insertFileOver === 'abZ'],
      ['quickCorrect', () => r.quickCorrect === '오늘 휴게실 '],
      ['quickCorrectUndo', () => r.quickCorrectUndo === '오늘 휴계실 '],
      ['quickCorrectEnter', () => r.quickCorrectEnter === '오늘 휴계실 됐다|'],
      ['columnBlockCopy', () => r.columnBlockCopy === 'b|e|h'],
      ['columnBlockDelete', () => r.columnBlockDelete === 'a>>c|d>>f|g>>i'],
      ['columnBlockUndo', () => r.columnBlockUndo === 'a>b>c|d>e>f|g>h>i'],
      ['caseWord', () => r.caseWord === 'Hello World'],
      ['caseRuns', () => r.caseRuns],
      ['caseUpper', () => r.caseUpper === 'HELLO WORLD'],
      ['widthFull', () => r.widthFull === 'ＨＥＬＬＯ\u3000ＷＯＲＬＤ'],
      ['widthUndo', () => r.widthUndo === 'HELLO WORLD'],
      ['kana', () => r.kana === 'HELLO WORLD|ヒラガナ'],
      ['sortText', () => r.sortText === '가 10|나 2|다 3'],
      ['sortNumber', () => r.sortNumber === '가 10|다 3|나 2'],
      ['sortUndo', () => r.sortUndo === '가 10|나 2|다 3'],
      ['sortTable', () => r.sortTable === '이름,값,가,1,나,2'],
      ['sortCell', () => r.sortCell === '가나다'],
      ['sortCellUndo', () => r.sortCellUndo === '다가나'],
      ['eraseKinds', () => r.eraseKinds === 'table'],
      ['eraseTables', () => r.eraseTables === 0],
      ['eraseUndo', () => r.eraseUndo === 1],
      ['captionLeft', () => r.captionLeft === 'LEFT'],
      ['captionBottom', () => r.captionBottom === 'BOTTOM'],
      ['captionNone', () => r.captionNone === 'none'],
      ['captionUndo', () => r.captionUndo === 'BOTTOM'],
      ['paraBand', () => r.paraBand === '10000:PARA:300'],
      ['paraBandUndo', () => r.paraBandUndo === 0],
      ['textToTable', () => r.textToTable === 'a,b,,c,d,e'],
      ['tableToText', () => r.tableToText === 'a-b-|c-d-e|'],
      ['tableToTextUndo', () => r.tableToTextUndo === 'a,b,,c,d,e'],
      ['noteBefore', () => r.noteBefore === '1/0'],
      ['noteModes', () => r.noteModes === 'toEndnote+,toFootnote-,swap-'],
      ['noteAfter', () => r.noteAfter === '0/1'],
      ['noteUndo', () => r.noteUndo === '1/0'],
      ['hiddenComment', () => r.hiddenComment === '숨은 메모'],
      ['hiddenBody', () => r.hiddenBody === 'abXcd'],
      ['hiddenModifyInitial', () => r.hiddenModifyInitial === '숨은 메모'],
      ['hiddenModified', () => r.hiddenModified === '고친 메모'],
      ['hiddenModifyUndo', () => r.hiddenModifyUndo === '숨은 메모'],
      ['hiddenUndo', () => r.hiddenUndo === 'none'],
      ['overlap', () => r.overlap === '<hp:compose circleType="SHAPE_CIRCLE" charSz="-4" composeType="OVERLAP" composeText="A1">'],
      ['overlapOrder', () => r.overlapOrder],
      ['overlapUndo', () => r.overlapUndo === false],
      ['rubyMainInitial', () => r.rubyMainInitial === '한글'],
      ['ruby', () => r.ruby === 'TOP:0:한글:덧'],
      ['rubyBody', () => r.rubyBody === 'ab'],
      ['rubyEditInitial', () => r.rubyEditInitial === '한글/덧'],
      ['rubyModified', () => r.rubyModified === 'BOTTOM:0:한글:덧'],
      ['rubyRemoved', () => r.rubyRemoved === 'none|a한글b'],
      ['rubyRemoveUndo', () => r.rubyRemoveUndo === 'BOTTOM:0:한글:덧'],
      ['outlineOn', () => r.outlineOn === '개요 1|개요 1'],
      ['outlineOff', () => r.outlineOff === '개요 1|바탕글'],
      ['outlineUndo', () => r.outlineUndo === '개요 1|개요 1'],
      ['outlineShapeDialog', () => r.outlineShapeDialog === '1. 1.1 1.1.1 1.1.1.1'],
      ['outlineShape', () => r.outlineShape === '^1. ^1.^2'],
      ['outlineShapeUndo', () => r.outlineShapeUndo === r.outlineShapeBefore],
      ['outlineShapeBefore', () => r.outlineShapeBefore !== r.outlineShape],
      ['linkDialog', () => r.linkDialog === '?목적'],
      ['linkCommand', () => r.linkCommand === '?목적;0;0;0;'],
      ['linkClick', () => r.linkClick === 'clicked'],
      ['linkTexts', () => /^(Y가기|가Y기|가기Y)\|목ZW적지$/.test(r.linkTexts)],
      ['objLinkDialog', () => r.objLinkDialog === '링크'],
      ['objLinkField', () => r.objLinkField === '링크'],
      ['objLinkBmInside', () => r.objLinkBmInside === false],
      ['objLinkCommand', () => /^https\\?:\/\/example\.com\/a;/.test(r.objLinkCommand)],
      ['objLinkBody', () => r.objLinkBody.startsWith('ab링크Z')],
      ['objLinkAfterNote', () => r.objLinkAfterNote],
      ['gotoSection', () => r.gotoSection === 'ok'],
      ['gotoStyle', () => r.gotoStyle === 'ok'],
      ['gotoCode', () => r.gotoCode === 'ok'],
      ['gotoTexts', () => r.gotoTexts === 'Uab|WVScdTef'],
      ['dateCodeCommand', () => r.dateCodeCommand === ':1년 2월 3일'],
      ['dateCodeText', () => r.dateCodeText],
      ['dateCodeBody', () => r.dateCodeBody],
      ['crossRefTargets', () => r.crossRefTargets === '?참조'],
      ['crossRefCommands', () => r.crossRefCommands === '?참조;6;0;0;0;|?참조;6;3;0;0;|?참조;6;2;0;0;'],
      ['crossRefBody', () => r.crossRefBody === '쪽 2아래Z참조목적지'],
      ['tocDialog', () => r.tocDialog === 'ok'],
      ['tocMarks', () => r.tocMarks === '1,1,0'],
      ['tocBody', () => r.tocBody === '<제목 차례>|첫 제목 끝\t1||Z첫 제목 끝|숨긴 제목'],
      ['tocField', () => r.tocField],
      ['tocTab', () => r.tocTab],
      ['tocRefreshBody', () => r.tocRefreshBody === '<제목 차례>|Z첫 제목 끝\t1|셋째 제목\t1||Z첫 제목 끝|숨긴 제목|셋째 제목'],
      ['indexPrefill', () => r.indexPrefill === '사과'],
      ['indexMark', () => r.indexMark],
      ['indexBody', () => r.indexBody === '사과Z|||(ㅅ)|사과\t1'],
      ['pageHideFirst', () => r.pageHideFirst === '000000'],
      ['pageHideXml', () => /hideHeader="1" hideFooter="1" hideMasterPage="0" hideBorder="0" hideFill="0" hidePageNum="1"/.test(r.pageHideXml)],
      ['pageHideAgain', () => r.pageHideAgain === '110001'],
      ['pageHideCleared', () => r.pageHideCleared],
      ['fileNameField', () => /\.hwpx?$/.test(r.fileNameField)],
      ['hanjaFirst', () => r.hanjaFirst === '國'],
      ['hanjaOne', () => r.hanjaOne === '國'],
      ['hanjaBack', () => r.hanjaBack === '국'],
      ['hanjaPair', () => r.hanjaPair === '國(국)Z'],
      ['hanjaToHangul', () => r.hanjaToHangul === '국(국)Z'],
      ['romanGeneral', () => r.romanGeneral === 'Jongno Silla haedojiZ'],
      ['romanUndo', () => r.romanUndo === '종로 신라 해돋이'],
      ['romanName', () => r.romanName === 'Hong Gildong'],
      ['wrapBehind', () => r.wrapBehind === 'textWrap="BEHIND_TEXT"'],
      ['wrapFront', () => r.wrapFront === 'textWrap="IN_FRONT_OF_TEXT"'],
      ['wrapUndo', () => r.wrapUndo === 'textWrap="BEHIND_TEXT"'],
      ['quickMenu', () => r.quickMenu],
      ['closePrompt', () => r.closePrompt === '저장|저장 안 함|취소'],
      ['closeDoc', () => r.closeDoc === ''],
      ['deletePageMid', () => r.deletePageMid === 'A|C'],
      ['deletePageLast', () => r.deletePageLast === 'YA'],
      ['deletePageUndo', () => r.deletePageUndo === 'YA|C'],
      ['pastePage', () => /^A\|B\|A\|?C:3$/.test(r.pastePage)],
      ['pastePageUndo', () => r.pastePageUndo === 'A|B|C:2'],
      ['pastePageEnd', () => /^A\|B\|C\|?A:3$/.test(r.pastePageEnd)],
      ['piiDefault', () => r.piiDefault === '8:'],
      ['piiFind', () => r.piiFind === '1/2'],
      ['piiOne', () => r.piiOne === '연락 ***-****-**** 메일 hong@example.com'],
      ['piiAll', () => r.piiAll === '1개를 보호했습니다.|연락 ***-****-**** 메일 ****@*******.***'],
      ['piiUndo', () => r.piiUndo === r.piiOne],
      ['previewOpen', () => r.previewOpen === '2/2쪽 · A4 · 쪽 맞춤#1'],
      ['previewPrev', () => r.previewPrev === '1/2쪽 · A4 · 쪽 맞춤#1'],
      ['previewMulti', () => r.previewMulti === '1/2쪽 · A4 · 2x2#2'],
      ['previewClosed', () => r.previewClosed === 'none'],
      ['hanjaPronounce', () => r.hanjaPronounce === '국|가:國家'],
      ['hanjaPronounceOff', () => r.hanjaPronounceOff === ''],
      ['spellLine', () => r.spellLine === 3],
      ['spellWrap', () => r.spellWrap === '|문서 끝까지 검사했습니다. 처음부터 계속하려면 [처음부터]를 누르세요.'],
      ['spellFirst', () => r.spellFirst === '부엌|'],
      ['spellAll', () => r.spellAll === '부엌 갈께 부엌'],
      ['spellDone', () => r.spellDone === '|맞춤법 검사를 마쳤습니다.|부엌 갈게 부엌'],
      ['spellUndo', () => r.spellUndo === '부엌 갈께 부엌'],
      ['objectImage', () => r.objectImage === '.png:PNG'],
      ['kogl', () => r.kogl === 'a이 저작물은 "공공누리" 출처표시-상업적이용금지 조건에 따라 이용할 수 있습니다.'],
      ['koglUndo', () => r.koglUndo === 'a'],
      ['mailMergeMark', () => r.mailMergeMark === '귀하 {{이름}}'],
      ['mailMergePicker', () => r.mailMergePicker === 'file:.csv,.tsv,.txt,.hwp,.hwpx'],
      ['mailMergeResult', () => r.mailMergeResult === '귀하 홍길동|귀하 김철수:1'],
      ['verticalPunct', () => r.verticalPunct === "true|가.나,'다'3.5"],
      ['styleSet', () => r.styleSet === '1500'],
      ['styleSetUndo', () => r.styleSetUndo === '1000'],
      ['styleSetReset', () => r.styleSetReset === '2800|1000'],
      ['docTemplate', () => r.docTemplate === '회 의 록|회의명,,일시'],
      ['lineNumbers', () => r.lineNumbers === '1,2,3|true'],
      ['lineNumberSkip', () => r.lineNumberSkip === '1,2'],
      ['lineNumberCount', () => r.lineNumberCount === '2'],
      ['lineNumberUndo', () => r.lineNumberUndo === '1,2'],
      ['pageOutline', () => r.pageOutline === 'true|true|true|A|BZ'],
      ['documentPassword', () => r.documentPassword === 'true|1|asked|secret|현재 암호가 맞지 않습니다./true|2|open|secret'],
      ['masterPage', () => r.masterPage === 'true|true|true|본문|true'],
      ['lastMasterPage', () => r.lastMasterPage === 'true|true|본문'],
      ['braille', () => r.braille === '$ci|가나다|$ci'],
    ];
    const failed = {};
    for (const [name, check] of checks) {
      let pass = false;
      try { pass = Boolean(check()); } catch { /* 예외도 실패로 센다 */ }
      if (!pass) failed[name] = r[name] ?? null; // undefined는 JSON에서 빠지므로 null로 남긴다
    }
    r.ok = Object.keys(failed).length === 0;
    if (!r.ok) r.failed = failed;
  } catch (e) {
    r.error = String(e.stack || e);
  }
  // 성공·판정 실패는 짧게, 예외는 어디까지 진행했는지 보려고 전체를 한 줄로 낸다.
  console.log(JSON.stringify(r.error ? r : r.ok ? { ok: true } : { ok: false, failed: r.failed }));
  server.close();
  app.exit(r.ok ? 0 : 1);
});
