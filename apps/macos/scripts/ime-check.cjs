// macOS 실제 한글 입력기 점검(Electron): 보이는 창에 앱 페이지를 열고 입력 소스를 두벌식으로 바꾼 뒤, System Events로
// 가상 키 코드를 빠르게 보내 실사용 시나리오를 치고 문단 내용을 본다. 끝나면 입력 소스를 되돌린다.
// 이 시험 프로세스(PID)가 맨 앞이 아니면 키를 보내지 않는다(다른 앱에 키가 들어가지 않게).
// 실행: npx electron scripts/ime-check.cjs <tis 실행 파일> <끝나고 되돌릴 입력 소스 ID> [표 시험 문서.hwpx]
//   표 시험 문서: 첫 문단은 글, 그 아래 표(표가 첫 문단이면 연 직후 커서가 편집할 수 없는 곳에 있어 입력이 무시된다).
//   tis: 입력 소스 조회·선택 도구(--get | <ID>). 필요: 실행하는 앱에 손쉬운 사용 권한. 실행 중에는 키보드·마우스를 쓰지 않는다.
'use strict';
const { checkWindow } = require('./check-env.cjs')('apps/macos/static');
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');
const { promisify } = require('node:util');
const { listen } = require('../server.js');
const { hwpxTexts } = require('./hwpx-text.cjs');

const [TIS, RESTORE, TABLE_DOC] = process.argv.slice(2);
const KOREAN = 'com.apple.inputmethod.Korean.2SetKorean';
const ABC = 'com.apple.keylayout.ABC';
const SAMPLE = path.join(__dirname, '..', 'static', 'studio', 'samples', 'kps-ai.hwp');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);

// US 자판 가상 키 코드. keystroke는 글자를 직접 보내 입력기를 거치지 않으므로 key code로 보낸다.
const KEY_CODES = { a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15,
  y: 16, t: 17, 1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, 9: 25, 7: 26, 8: 28, 0: 29, o: 31, u: 32, i: 34, p: 35,
  l: 37, j: 38, k: 40, ',': 43, n: 45, m: 46, '.': 47, ' ': 49 };
const NAMED = { return: 'key code 36', bs: 'key code 51', left: 'key code 123', down: 'key code 125', tab: 'key code 48', end: 'key code 119', 'opt-i': 'key code 34 using option down', pause: 'delay 0.3', toggle: 'key code 49 using control down', home: 'key code 115', esc: 'key code 53', up: 'key code 126', right: 'key code 124',
  'shift-left': 'key code 123 using shift down', 'cmd-z': 'key code 6 using command down' };

// 키 문자열: 영문 소문자·숫자·문장부호는 그 키, 대문자는 Shift+키(쌍자음·ㅒㅖ), {이름}은 NAMED, {abc}·{ko}는 입력 소스 전환.
// 두벌식 예: gksrmf=한글, T=ㅆ, R=ㄲ, E=ㄸ, Q=ㅃ, W=ㅉ
const SENTENCE = '안녕하세요 반갑습니다. 오늘 날씨는 많이 춥습니다.';
const FAST = 'dkssudgktpdy qksrkqtmqslek. dhsmf skfTlsms aksgdl cnqtmqslek. ';
const CASES = [
  // 새 창의 첫 입력은 macOS가 입력 소스를 창 기본값으로 되돌려 영문으로 들어갈 때가 있어 한 번 쳐서 적용시킨다.
  { name: '준비(입력 소스 적용)', keys: 'rk', info: true },
  { name: '숫자·문장부호', keys: '2026sus 10dnjf 16dlf ghldmlfhrdlqslek.', expect: ['2026년 10월 16일 회의록입니다.'] },
  { name: '쌍자음·Shift', keys: 'goTtmqslek, Rkcl Ekfk Qkfms Wkwkd', expect: ['했습니다, 까치 따라 빠른 짜장'] },
  { name: '조합 중 지우기', keys: 'gksrmf{bs}f dlqfur', expect: ['한글 입력'] },
  { name: '문단 중간 Enter', keys: 'rkskekfkak{left}{left}{return}qk', expect: ['가나다', '바라마'] },
  { name: '선택 후 덮어쓰기', keys: 'rkskekfk{shift-left}{shift-left}ak', expect: ['가나마'] },
  { name: '되돌리기 뒤 이어 치기', keys: 'rkskek{cmd-z}fk', info: true },
  // macOS는 조합 중 누른 탐색 키를 확정 뒤 다시 보낸다. 한 번 누르면 한 번만 움직여야 한다.
  { name: '조합 중 ←', keys: 'rkskekfkak{left}qk', expect: ['가나다라바마'] },
  { name: '조합 중 ↑', keys: 'rk{return}gks{up}rmf', expect: ['가글', '한'] },
  { name: '조합 중 Tab', keys: 'gks{tab}rmf', expect: ['한\t글'] },
  // 입력 소스 전환은 시험 도구(TIS)·합성 Ctrl+Space 모두 실행 중인 창에 들쑥날쑥 적용돼(2026-10-16) 결과만 기록한다.
  { name: '한영 전환', keys: 'gksrmf {abc}Hello world{ko} dlqfur', expect: ['한글 Hello world 입력'], info: true },
  { name: '표 칸 입력', doc: TABLE_DOC, keys: '{down}tpf dlqfur{tab}ekdma tpf', contains: ['셀 입력', '다음 셀'] },
  // 빠른 입력: 사람보다 빠르게(키 사이 대기 없음) 같은 문장을 세 번. 글자 누락·순서 꼬임을 본다.
  { name: '빠른 입력(새 문서)', keys: FAST.repeat(3).trim(), expect: [(SENTENCE + ' ').repeat(3).trim()] },
  { name: '빠른 입력(77쪽 중간)', doc: SAMPLE, focus: [415, 71], keys: '{end} ' + FAST.repeat(3), contains: [(SENTENCE + ' ').repeat(3).trim()] },
  // 상용구: 준말 끝 글자를 조합하는 중에 Option+I(한/글 Alt+I). autotext는 시험 전에 넣을 상용구 목록.
  // macOS 입력기는 Option+I를 글자로도 넣는다(한글 조합 중 'i', 영문 자판 데드 키 'ˆ'). 그 글자 없이 바뀌어야 한다.
  { name: '상용구 Option+I', autotext: [{ abbr: '헤드', kind: 'text', text: '헤드라인' }], keys: 'rkskek gpem{opt-i}', expect: ['가나다 헤드라인'] },
  { name: '상용구 Option+I(확정 뒤)', autotext: [{ abbr: '세2', kind: 'text', text: '▴' }], keys: 'tp2{opt-i}', expect: ['▴'] },
  { name: '상용구 Option+I(영문 자판)', autotext: [{ abbr: 'ab', kind: 'text', text: '에이비' }], keys: '{abc}ab{opt-i}{ko}', expect: ['에이비'] },
  { name: '상용구 뒤 되돌리기', autotext: [{ abbr: '헤드', kind: 'text', text: '헤드라인' }], keys: 'gpem{opt-i}{pause}{cmd-z}', expect: ['헤드'] },
  // 큰 문서: 클릭 대신 본문 415번 문단(71자)을 고르고 End로 줄 끝에 놓는다(edit-check.cjs와 같은 위치).
  { name: '큰 문서 중간 입력', doc: SAMPLE, focus: [415, 71], keys: '{end} tlgja dlqfur', contains: ['시험 입력'] },
];

// 입력 소스 전환은 비동기로 적용된다(특히 입력기인 한글). 조회 값이 바뀐 뒤에도 잠깐 기다린다.
async function select(id) {
  execFileSync(TIS, [id]);
  for (let i = 0; i < 20 && execFileSync(TIS, ['--get']).toString().trim() !== id; i++) await wait(100);
  await wait(700);
}

async function type(keys) {
  // {abc}·{ko}에서 끊어 입력 소스를 바꾸고, 나머지는 한 osascript로 빠르게 보낸다.
  for (const chunk of keys.split(/(\{abc\}|\{ko\})/).filter(Boolean)) {
    if (chunk === '{abc}' || chunk === '{ko}') { await select(chunk === '{abc}' ? ABC : KOREAN); continue; }
    const lines = [...chunk.matchAll(/\{([\w-]+)\}|(.)/g)].map(([, name, ch]) => {
      if (name) return NAMED[name];
      const lower = ch.toLowerCase();
      if (!(lower in KEY_CODES)) throw new Error(`키 코드 없음: ${ch}`);
      return ch !== lower ? `key code ${KEY_CODES[lower]} using shift down` : `key code ${KEY_CODES[ch]}`;
    });
    const script = ['tell application "System Events"',
      'set frontPid to unix id of first process whose frontmost is true',
      `if frontPid is not ${process.pid} then error "맨 앞 앱이 시험 창이 아님: " & (name of first process whose frontmost is true) & " " & frontPid`,
      ...lines, 'end tell'].join('\n');
    await run('osascript', ['-e', script]);
  }
}

async function paragraphsOf(webContents, b64) {
  const file = path.join(os.tmpdir(), `ime-${process.pid}.hwpx`);
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml'], { maxBuffer: 1 << 28 }).toString();
  // 표 칸 문단도 따로 보이도록 다른 문단을 품지 않은 문단만 센다.
  return (await hwpxTexts(webContents, xml, { leaf: true }))
    .filter((t, i, all) => t || i < all.length - 1);
}

app.whenReady().then(async () => {
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47960);
  const win = checkWindow({ width: 1200, height: 900, webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const results = [];
  try {
    // 진단: IME_ONLY=<이름 정규식>으로 고르고, IME_CASES='[{"name","keys"}]'로 결과만 기록하는 임시 시나리오를 준다. IME_EVENTS=1은 이벤트 순서를 기록한다.
    const cases = process.env.IME_CASES ? JSON.parse(process.env.IME_CASES).map((c) => ({ ...c, info: true })) : CASES;
    for (const c of cases.filter((x) => !process.env.IME_ONLY || new RegExp(process.env.IME_ONLY).test(x.name))) {
      if ('doc' in c && !c.doc) { results.push({ name: c.name, ok: true, skipped: '문서 인자 없음' }); continue; }
      await win.loadURL(`${origin}/index.html`);
      const load = c.doc
        ? `const b = Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(c.doc).toString('base64'))}), (x) => x.charCodeAt(0));
           await window.__hwpStudio.loadFile(b, ${JSON.stringify(path.basename(c.doc))});`
        : 'await window.__hwpStudio.newDocument();';
      await win.webContents.executeJavaScript(`(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500); ${load} })()`);
      await wait(2500);
      if (c.focus) await win.webContents.executeJavaScript(`window.__hwpStudio.focusTarget(
        { kind: 'body_paragraph', section: 0, paragraph: ${c.focus[0]}, charOffset: 0, length: ${c.focus[1]} })`);
      app.focus({ steal: true });
      win.focus();
      await run('osascript', ['-e', `tell application "System Events" to set frontmost of (first process whose unix id is ${process.pid}) to true`]);
      await wait(800);
      const studio = win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
      await studio.executeJavaScript(`document.querySelector('textarea').focus(), true`);
      await select(KOREAN);
      if (c.autotext) await studio.executeJavaScript(`localStorage.setItem('rhwp-autotext-v1', ${JSON.stringify(JSON.stringify({ format: 'rhwp-autotext', version: 1, entries: c.autotext }))}); true`);
      if (process.env.IME_EVENTS) await studio.executeJavaScript(`window.__ev = [];
        for (const t of ['keydown', 'keyup', 'compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input'])
          addEventListener(t, (e) => __ev.push([t, e.key ?? '', e.keyCode ?? '', e.isComposing ? 'C' : '', e.data ?? '', e.inputType ?? '']), true); true`);
      const t0 = Date.now();
      await type(c.keys);
      const typingMs = Date.now() - t0;
      await wait(2500);
      const b64 = await win.webContents.executeJavaScript(`(async () => { const b = await window.__hwpStudio.exportHwpx();
        let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
      const got = await paragraphsOf(win.webContents, b64);
      const ok = c.info ? true
        : c.contains ? c.contains.every((t) => got.some((p) => p.includes(t)))
          : JSON.stringify(got) === JSON.stringify(c.expect);
      // 기대 글자가 든 문단, 없으면 기대 글자 앞부분이 든 문단의 끝부분(실패 원인 확인용).
      const shown = c.contains ? got.filter((p) => c.contains.some((t) => p.includes(t.slice(0, 2)))).map((p) => (p.length > 120 ? '…' + p.slice(-120) : p)) : got;
      const events = process.env.IME_EVENTS ? await studio.executeJavaScript('__ev.map((e) => e.join(" ")).join(" | ")') : undefined;
      results.push({ name: c.name, ok, got: shown, typingMs, info: c.info || undefined, events });
    }
  } catch (e) {
    results.push({ error: String(e) });
  } finally {
    execFileSync(TIS, [RESTORE]);
  }
  const ok = results.every((r) => r.ok);
  console.log(JSON.stringify({ ok, inputSourceRestored: RESTORE, results }));
  server.close();
  app.exit(ok ? 0 : 1);
});
