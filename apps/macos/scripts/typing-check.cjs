// 한글 입력 점검(Electron, 실제 앱 페이지): CDP로 macOS 한글 IME처럼 조합(ㅎ→하→한)·확정을 보내
// 입력 순서와 글자당 처리 시간을 잰다. 실행: npx electron scripts/typing-check.cjs [문서] [글자 수]
// 환경변수 TYPING_GAP_MS(기본 0: 처리 완료를 기다리지 않고 연달아 보냄), TYPING_RENDERER(canvaskit|canvas2d).
'use strict';
const { checkWindow } = require('./check-env.cjs')('apps/macos/static');
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');

const STATIC = path.join(__dirname, '..', 'static');
const doc = process.argv[2];
const count = Number(process.argv[3] || 60);
const gap = Number(process.env.TYPING_GAP_MS || 0);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// "한글입력시험" 반복: 음절마다 [초성, 초+중, 초+중+종] 조합 단계
const SYLLABLES = [['ㅎ', '하', '한'], ['ㄱ', '그', '글'], ['ㅇ', '이', '입'], ['ㄹ', '려', '력'], ['ㅅ', '시', '시'], ['ㅎ', '허', '험']];

app.whenReady().then(async () => {
  const { server, origin } = await listen(STATIC, 47900);
  const win = checkWindow({ show: false, width: 1400, height: 1000,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  try {
    await win.loadURL(`${origin}/index.html`);
    const studioReady = `(async () => { const w = (ms) => new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500); return !!window.__hwpStudio; })()`;
    if (!(await win.webContents.executeJavaScript(studioReady))) throw new Error('Studio 준비 안 됨');
    if (doc) {
      const b64 = fs.readFileSync(doc).toString('base64');
      await win.webContents.executeJavaScript(`(async () => { const b = Uint8Array.from(atob(${JSON.stringify(b64)}), (c) => c.charCodeAt(0));
        await window.__hwpStudio.loadFile(b, ${JSON.stringify(path.basename(doc))}); })()`);
    } else {
      await win.webContents.executeJavaScript('window.__hwpStudio.newDocument()');
    }
    await wait(2000);
    const studio = win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
    await studio.executeJavaScript(`(() => { const t = document.querySelector('textarea'); t.focus();
      window.__lat = []; let s = 0;
      addEventListener('input', (e) => { s = e.timeStamp; }, true);
      addEventListener('compositionend', (e) => { s = e.timeStamp; }, true);
      const done = () => { const st = s; requestAnimationFrame(() => requestAnimationFrame(() => window.__lat.push(performance.now() - st))); };
      addEventListener('input', done);
      // 이벤트 종류별 처리기 시간(캡처 시작~버블 끝)
      window.__steps = []; let b = 0;
      for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'input']) {
        addEventListener(type, () => { b = performance.now(); }, true);
        addEventListener(type, (e) => window.__steps.push([type + (e.inputType ? ':' + e.inputType : ''), performance.now() - b]));
      }
      return true; })()`);
    const dbg = win.webContents.debugger;
    dbg.attach('1.3');
    let typed = '';
    if (process.env.TYPING_PROFILE) {
      await dbg.sendCommand('Profiler.enable');
      await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 500 });
      await dbg.sendCommand('Profiler.start');
    }
    const t0 = Date.now();
    for (let i = 0; i < count; i++) {
      const steps = SYLLABLES[i % SYLLABLES.length];
      for (const text of steps) {
        await dbg.sendCommand('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        if (gap) await wait(gap);
      }
      await dbg.sendCommand('Input.insertText', { text: steps[2] });
      typed += steps[2];
      if (gap) await wait(gap);
    }
    const sendMs = Date.now() - t0;
    await wait(3000);
    if (process.env.TYPING_PROFILE) {
      // 함수별 자체 시간 상위(샘플 수 × 간격)
      const { profile } = await dbg.sendCommand('Profiler.stop');
      if (process.env.TYPING_PROFILE_OUT) fs.writeFileSync(process.env.TYPING_PROFILE_OUT, JSON.stringify(profile));
      const self = new Map();
      const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      const dt = profile.timeDeltas;
      profile.samples.forEach((id, i) => {
        const f = byId.get(id).callFrame;
        const key = `${f.functionName || '(anon)'} ${path.basename(f.url || '')}:${f.lineNumber}`;
        self.set(key, (self.get(key) || 0) + (dt[i] || 0) / 1000);
      });
      const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, ms]) => `${Math.round(ms)}ms ${k}`);
      console.log(top.join('\n'));
      // 영역별 합계: rhwp 엔진(WASM), CanvasKit(WASM), Studio JS, 브라우저 내장(WebGL 호출 등), 유휴
      const area = (k) => /rhwp_bg/.test(k) ? 'rhwp 엔진 WASM' : /canvaskit.*\.wasm/.test(k) ? 'CanvasKit WASM'
        : /\.js:/.test(k) ? 'Studio·CanvasKit JS' : /^\(idle\)/.test(k) ? '유휴' : /^\((program|garbage collector)\)/.test(k) ? '브라우저(program·GC)' : '브라우저 내장 함수(WebGL 등)';
      const byArea = {};
      for (const [k, ms] of self) byArea[area(k)] = (byArea[area(k)] || 0) + ms;
      console.log('AREA ' + JSON.stringify(Object.fromEntries(Object.entries(byArea).map(([k, v]) => [k, Math.round(v)]))));
    }
    const lat = await studio.executeJavaScript('window.__lat');
    const steps = await studio.executeJavaScript('window.__steps');
    const byType = {};
    for (const [t, ms] of steps) (byType[t] ??= []).push(ms);
    const stepMs = Object.fromEntries(Object.entries(byType).map(([t, a]) => [t, { n: a.length,
      mean: Math.round(a.reduce((x, y) => x + y, 0) / a.length), max: Math.round(Math.max(...a)) }]));
    const b64 = await win.webContents.executeJavaScript(`(async () => { const b = await window.__hwpStudio.exportHwpx();
      let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`);
    const file = path.join(os.tmpdir(), `typing-${process.pid}.hwpx`);
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml'], { maxBuffer: 1 << 28 }).toString();
    const text = [...xml.matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((m) => m[1]).join('');
    const sorted = [...lat].sort((a, b) => a - b);
    const q = (p) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0);
    const inOrder = text.includes(typed);
    console.log(JSON.stringify({ doc: doc ? path.basename(doc) : 'new', count, gap, sendMs, inOrder,
      found: inOrder ? typed.length : text.slice(0, 80), latencyMs: { n: lat.length, median: q(0.5), p90: q(0.9), max: q(1) }, stepMs }));
    server.close();
    app.exit(inOrder ? 0 : 1);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e) }));
    app.exit(1);
  }
});
