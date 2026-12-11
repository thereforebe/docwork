// 편집 시나리오 점검(Electron, 실제 앱 페이지): CDP로 한글 조합·확정과 Enter·Backspace·방향키를 섞어 보내고 문단 내용을 본다.
// 실행: npx electron scripts/edit-check.cjs [표 시험 문서.hwpx]
// 한계: 조합 이벤트는 CDP가 만든 것이다. macOS 한글 IME의 실제 순서·속도는 사람이 확인한다.
'use strict';
const { checkWindow } = require('./check-env.cjs')('apps/macos/static');
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');
const { hwpxTexts } = require('./hwpx-text.cjs');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TABLE_DOC = process.argv[2];
const SAMPLE = path.join(__dirname, '..', 'static', 'studio', 'samples', 'kps-ai.hwp');
const KEYS = { Enter: 13, Backspace: 8, Tab: 9, ArrowLeft: 37, ArrowDown: 40, Home: 36, End: 35 };
const MODIFIERS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
// 'ime:하,한' = 조합 단계 뒤 마지막 값으로 확정, 'key:Enter'·'key:Shift+ArrowLeft' = 키, 'text:ab' = 조합 없는 입력
// 세 번째 값: { doc: 열 문서, focus: 클릭 대신 커서를 놓을 본문 문단 [번호, 글자 수], contains: 문단 중 하나에 있어야 할 글자들, info: 결과만 기록 }
// 표가 첫 문단인 문서는 연 직후 커서가 편집할 수 없는 곳에 있어(입력 무시) 표 시험 문서는 표 위에 글 문단을 둔다.
const SCENARIOS = [
  [['ime:ㅎ,하,한', 'key:Enter', 'ime:ㄱ,그,글'], ['한', '글']],
  [['ime:ㅎ,하,한', 'ime:ㄱ,그,글', 'key:Backspace'], ['한']],
  [['text:ab', 'key:ArrowLeft', 'ime:ㄱ,가'], ['a가b']],
  [['ime:ㅎ,하,한', 'key:Enter', 'key:Backspace', 'ime:ㄱ,그,글'], ['한글']],
  [['ime:ㅎ,하,한', 'text: ', 'ime:ㄱ,그,글', 'key:Home', 'ime:ㅅ,새'], ['새한 글']],
  // 실사용: 숫자·문장부호, 선택 뒤 덮어쓰기, 문단 중간 Enter, 되돌리기 뒤 이어 치기, 표 칸, 큰 문서 중간
  [['text:2026', 'ime:ㄴ,녀,년', 'text: 10', 'ime:ㅇ,워,월', 'text: 16', 'ime:ㅇ,이,일', 'text:.'], ['2026년 10월 16일.']],
  [['ime:ㄱ,가', 'ime:ㄴ,나', 'ime:ㄷ,다', 'ime:ㄹ,라', 'key:Shift+ArrowLeft', 'key:Shift+ArrowLeft', 'ime:ㅁ,마'], ['가나마']],
  [['ime:ㄱ,가', 'ime:ㄴ,나', 'ime:ㄷ,다', 'ime:ㄹ,라', 'ime:ㅁ,마', 'key:ArrowLeft', 'key:ArrowLeft', 'key:Enter', 'ime:ㅂ,바'], ['가나다', '바라마']],
  [['ime:ㄱ,가', 'ime:ㄴ,나', 'key:Meta+z', 'ime:ㄷ,다'], [], { info: true }],
  [['key:ArrowDown', 'ime:ㅅ,세,셀', 'text: ', 'ime:ㅇ,이,입', 'ime:ㄹ,려,력', 'key:Tab', 'ime:ㄷ,다', 'ime:ㅇ,으,음', 'text: ', 'ime:ㅅ,세,셀'], [],
    { doc: TABLE_DOC, contains: ['셀 입력', '다음 셀'] }],
  [['key:End', 'text: ', 'ime:ㅅ,시', 'ime:ㅎ,허,험', 'text: ', 'ime:ㅇ,이,입', 'ime:ㄹ,려,력'], [],
    { doc: SAMPLE, focus: [415, 71], contains: ['시험 입력'] }],
];

app.whenReady().then(async () => {
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47950);
  const win = checkWindow({ show: false, width: 1400, height: 1000,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault()); // 시험 문서는 저장하지 않는다
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  const results = [];
  try {
    for (const [steps, expected, opt = {}] of SCENARIOS) {
      if ('doc' in opt && !opt.doc) { results.push({ steps: steps.join(' '), ok: true, skipped: '문서 인자 없음' }); continue; }
      await win.loadURL(`${origin}/index.html`);
      const load = opt.doc
        ? `const b = Uint8Array.from(atob(${JSON.stringify(opt.doc && fs.readFileSync(opt.doc).toString('base64'))}), (x) => x.charCodeAt(0));
           await window.__hwpStudio.loadFile(b, ${JSON.stringify(opt.doc && path.basename(opt.doc))});`
        : 'await window.__hwpStudio.newDocument();';
      await win.webContents.executeJavaScript(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500); ${load} })()`);
      await wait(opt.doc ? 3000 : 1500);
      if (opt.focus) await win.webContents.executeJavaScript(`window.__hwpStudio.focusTarget(
        { kind: 'body_paragraph', section: 0, paragraph: ${opt.focus[0]}, charOffset: 0, length: ${opt.focus[1]} })`);
      const studio = win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
      await studio.executeJavaScript(`document.querySelector('textarea').focus(), true`);
      for (const step of steps) {
        const [kind, value] = [step.slice(0, step.indexOf(':')), step.slice(step.indexOf(':') + 1)];
        if (kind === 'ime') {
          const parts = value.split(',');
          for (const text of parts) await dbg.sendCommand('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
          await dbg.sendCommand('Input.insertText', { text: parts.at(-1) });
        } else if (kind === 'text') {
          await dbg.sendCommand('Input.insertText', { text: value });
        } else {
          const parts = value.split('+'), key = parts.pop();
          const base = { key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key,
            windowsVirtualKeyCode: KEYS[key] ?? key.toUpperCase().charCodeAt(0),
            modifiers: parts.reduce((m, k) => m | MODIFIERS[k], 0) };
          await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
          await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
        }
        await wait(100);
      }
      await wait(800);
      const b64 = await win.webContents.executeJavaScript(`(async () => { const b = await window.__hwpStudio.exportHwpx();
        let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
      const file = path.join(os.tmpdir(), `edit-${process.pid}.hwpx`);
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));
      const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml'], { maxBuffer: 1 << 28 }).toString();
      // 표 칸 문단도 따로 보이도록 다른 문단을 품지 않은 문단만 센다.
      const got = (await hwpxTexts(win.webContents, xml, { leaf: true }))
        .filter((t, i, all) => t || i < all.length - 1);
      const ok = opt.info ? true
        : opt.contains ? opt.contains.every((t) => got.some((p) => p.includes(t)))
          : JSON.stringify(got) === JSON.stringify(expected);
      const shown = opt.contains ? got.filter((p) => opt.contains.some((t) => p.includes(t.slice(0, 2)))).map((p) => p.slice(0, 60)) : got;
      results.push({ steps: steps.join(' '), ok, got: shown, info: opt.info || undefined });
    }
    const ok = results.every((r) => r.ok);
    console.log(JSON.stringify({ ok, results }));
    server.close();
    app.exit(ok ? 0 : 1);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e), results }));
    app.exit(1);
  }
});
