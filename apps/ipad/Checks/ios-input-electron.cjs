// iOS 입력 경로 점검(Chromium/Electron, iPad 사용자 에이전트). Studio의 iOS 폴백은 textarea 값 전체를 입력 묶음
// 기준점부터 다시 쓴다. 새 문서마다 시나리오(Enter·Backspace·방향키·Home·공백)를 치고 문단 내용을 본다(고치기 전 "abc"→Enter→"def"는 "abcdef"·"").
// 실행: npx --prefix ../macos electron Checks/ios-input-electron.cjs   (apps/ipad 폴더에서, HWP_STATIC=<정적 폴더>로 바꿀 수 있음)
// 한계: WebKit·iOS 키보드가 아니라 Chromium 키 이벤트다. 한글 조합은 실기기에서 따로 확인한다.
'use strict';
const { checkWindow, staticDir } = require('../../macos/scripts/check-env.cjs')('apps/macos/static');
const { app } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { resolveRequest } = require('../../macos/server.js');
const { hwpxTexts } = require('../../macos/scripts/hwpx-text.cjs');

const EXTRA = {
  '/harness.html': path.join(__dirname, 'harness.html'),
  '/host-adapter.js': path.join(__dirname, '../HwpEditor/host-adapter.js'),
};
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.woff2': 'font/woff2', '.css': 'text/css' };
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const server = http.createServer((req, res) => {
  const file = EXTRA[req.url.split('?')[0]] || resolveRequest(staticDir, req.url);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(() => server.listen(0, '127.0.0.1', async () => {
  const origin = `http://127.0.0.1:${server.address().port}`;
  const win = checkWindow({ show: false, width: 1376, height: 1032 });
  win.webContents.setUserAgent(IPAD_UA);
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault()); // 시험 문서는 저장하지 않고 떠난다
  try {
    const studio = async () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
    // 시나리오마다 페이지를 새로 연다(편집한 문서에서 새 문서를 만들면 저장 확인 창이 막는다).
    const openBlank = async () => {
      await win.loadURL(`${origin}/harness.html`);
      await win.webContents.executeJavaScript(`(async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < 120 && !window.__hwpStudio; i++) await wait(500);
        await window.__hwpStudio.newDocument();
      })()`);
      await wait(1500);
    };
    const key = async (keyCode, char) => {
      if (keyCode === 'AltI') {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'i', modifiers: ['alt'] });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'i', modifiers: ['alt'] });
        await wait(150);
        return;
      }
      if (keyCode === 'ShiftLeft' || keyCode === 'MetaC' || keyCode === 'MetaX' || keyCode === 'MetaZ') {
        const [code, modifiers] = { ShiftLeft: ['Left', ['shift']], MetaC: ['c', ['meta']], MetaX: ['x', ['meta']], MetaZ: ['z', ['meta']] }[keyCode];
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: code, modifiers });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: code, modifiers });
        await wait(300);
        return;
      }
      if (keyCode === 'HostUndo') {
        // EditorViewController.hwpUndo와 같은 스크립트(실기기 ⌘Z는 EditorWindow가 받아 이 합성 keydown을 보낸다).
        await win.webContents.executeJavaScript(`(() => { const d = window.__hwpStudio?.element.contentDocument; const el = d?.activeElement;
          if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) d.execCommand('undo');
          else el?.dispatchEvent(new KeyboardEvent('keydown', {key:'z', code:'KeyZ', metaKey:true, shiftKey:false, bubbles:true, cancelable:true})); })()`);
        await wait(150);
        return;
      }
      if (keyCode === 'SelectAll') {
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'a', modifiers: ['meta'] });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'a', modifiers: ['meta'] });
        await wait(150);
        return;
      }
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      if (char) win.webContents.sendInputEvent({ type: 'char', keyCode: char });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
      await wait(150);
    };
    // 시나리오: 글자는 그대로, {키}는 이름 있는 키. 기대값은 문단 목록.
    const SCENARIOS = [
      ['abc{Return}def', ['abc', 'def']],
      ['abc{Backspace}{Backspace}x', ['ax']],
      ['abc{Left}x', ['abxc']],
      ['abc{Home}x', ['xabc']],
      ['abc{Left}{Return}x', ['ab', 'xc']],
      ['ab cd{Return}e f', ['ab cd', 'e f']],
      ['abc{Return}{Return}{Return}x', ['abc', '', '', 'x']],
      ['abc{Return}{HardwareReturn}{HardwareReturn}x', ['abc', '', '', 'x']],
      ['abc{SelectAll}{Backspace}x', ['x']],
      // 스페이스바 길게 누르기(트랙패드): 입력 요소 안 캐럿 이동을 문서 캐럿으로 옮긴다. {PadLeft2}는 그 이동을 흉내 낸다.
      ['abc{PadLeft2}{Wait}x', ['axbc']],
      ['abc{PadLeft1}x', ['abxc']],
      ['abc{PadLeft1}{Backspace}', ['ac']],
      ['ab cd{PadLeft2}{Wait}x', ['ab xcd']],
      ['ab cd{PadLeft3}{Wait}x', ['abx cd']], // 입력 묶음 밖으로 나가는 이동(고치기 전에는 문서 캐럿이 그대로)
      ['ab cd{PadLeft3}x', ['abx cd']], // 되돌리기 전에 바로 입력해도 묶음이 겹쳐 들어가지 않는다
      ['abc{Return}{PadLeft1}{Wait}x', ['abcx']], // 뒤 빈 문단은 결과 목록에서 빠진다
      ['abc{PadLeft2}{Wait}{PadRight1}{Wait}x', ['abxc']],
      ['ab{Return}cd{PadUp1}{Wait}x', ['abx', 'cd']],
      ['ab{Return}cd{PadLeft2}{Wait}{PadDown1}{Wait}x', ['ab', 'cdx']],
      // 상용구(준말 ab → X, Option+I) 치환 뒤 입력이 치환 전 묶음에 이어 붙지 않는다(고치기 전 iPad: 세 → 치환 → ㅂ = 셉).
      ['ab{AltI}{Wait}c', ['Xc']],
      // [값]은 iPad 자판이 입력 요소에 쓴 값을 흉내 낸다. 실기기 자판은 치환 뒤에도 '세'를 쥐고 다음 자모를 붙인다(고치기 전 ▴셉).
      ['[세]{AltI}{Wait}[셉]', ['▴ㅂ']],
      ['[세]{AltI}{Wait}[세바]', ['▴바']],
      // 실기기 기록: 치환 → Enter 뒤에도 자판이 '세'를 쥐어 ㅅ ㅔ 가 셋 → 세세 로 온다(고치기 전 세세).
      ['[세]{AltI}{Wait}{Return}[셋][세세]', ['▴', '세']],
      // 받침이 다음 음절로 옮겨 간다: 갑 치환 뒤 ㅏ → 가바(고치기 전 ▴바).
      ['[갑]{AltI}{Wait}[가바]', ['▴ㅏ']],
      // 블록을 잡고 글자를 치면 블록이 입력으로 바뀐다(시뮬레이터 하드웨어 키 기록: 고치기 전 가라나다d).
      ['abcd{ShiftLeft}{ShiftLeft}X', ['abX']],
      ['abcd{ShiftLeft}{ShiftLeft}X{Return}가나다{ShiftLeft}{ShiftLeft}라', ['abX', '가라']],
      // 실사용 블록 패턴: 전체 선택 뒤 바로 입력, 문단을 넘는 블록, 블록 뒤 Enter·Backspace·빈칸, 자판 조합(값 흉내).
      ['abc{SelectAll}x', ['x']],
      ['ab{Return}cd{ShiftLeft}{ShiftLeft}{ShiftLeft}X', ['abX']],
      ['abcd{ShiftLeft}{ShiftLeft}{Return}x', ['ab', 'x']],
      ['abcd{ShiftLeft}{Backspace}x', ['abcx']],
      ['abcd{ShiftLeft}{ShiftLeft} x', ['ab x']],
      ['abcd{ShiftLeft}{ShiftLeft}[가][간]', ['ab간']],
      ['가나다{ShiftLeft}{ShiftLeft}[라][람]{Wait}x', ['가람x']],
      // ⌘Z: 마지막 음절만 되돌리고 앞 음절과 문단 나누기는 남긴다(음절 단위, 2026-12-22 사용자 결정). 묶음이 되돌리기 기록에
      // 없으면 문단 나누기가 되돌려진다(고치기 전 이 점검 가나다라ㅁ, iPadOS 27.2 실기기 가나다람).
      // Studio는 0.3초 안에 이어 친 음절을 한 번에 되돌린다. 기계 속도에 따라 갈리지 않게 음절 사이를 쉬거나 한 음절만 친다.
      ['[가나다]{Return}[라][라마]{Wait}[라ㅁ]{MetaZ}{Wait}[x]', ['가나다', '라x']],
      ['[가나다]{Return}[라][라마]{Wait}[라ㅁ]{HostUndo}{Wait}[x]', ['가나다', '라x']],
      ['[가나다]{Return}[마]{MetaZ}{Wait}[x]', ['가나다', 'x']],
      ['[가나다]{Return}[마]{HostUndo}{Wait}[x]', ['가나다', 'x']],
      // 자판은 ⌘Z 뒤에도 조합 중이던 '마'를 쥐고 다음 자모를 붙인 값(막)을 보낸다(iPadOS 27.2 실기기: 마가 되살아남).
      ['[가나다]{Return}[마]{HostUndo}{Wait}[막]', ['가나다', 'ㄱ']],
      ['[가나다]{Return}[마]{MetaZ}{Wait}[막]', ['가나다', 'ㄱ']],
      // 두 번 되돌려도(두 번째는 묶음 없음) 기억한 음절을 잃지 않는다.
      ['[가나다]{Return}[마]{HostUndo}{Wait}{HostUndo}{Wait}[막]', ['가나다ㄱ']],
      // 자판이 이미 확정했으면(첫 값이 그 음절로 시작하지 않음) 기억을 버린다.
      ['[가나다]{Return}[마]{HostUndo}{Wait}[x]{Wait}[x마]', ['가나다', 'x마']],
    ];
    // 입력 요소 안 캐럿을 직접 옮겨 트랙패드 이동을 흉내 낸다(selectionchange가 Studio로 이어진다). 줄 간격은 채움 두 칸 폭 + 줄바꿈이다.
    const pad = (dir, n) => studio().then((frame) => frame.executeJavaScript(`(() => {
      const div = document.querySelector('[aria-label="문서 편집 입력"]');
      const sel = getSelection();
      const r = document.createRange();
      r.selectNodeContents(div);
      r.setEnd(sel.anchorNode, sel.anchorOffset);
      const row = div.textContent.indexOf('\\n') + 1;
      const step = { Left: -1, Right: 1, Up: -row, Down: row }['${dir}'] * ${n};
      const next = document.createRange();
      next.setStart(div.firstChild, r.toString().length + step);
      next.collapse(true);
      sel.removeAllRanges();
      sel.addRange(next);
      return true;
    })()`)).then(() => wait(80));
    const paragraphsOf = async () => {
      const b64 = await win.webContents.executeJavaScript(`window.hwpHost.__exportRaw('hwpx')`);
      const file = path.join(os.tmpdir(), `ios-input-${process.pid}.hwpx`);
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));
      const xml = execFileSync('unzip', ['-p', file, 'Contents/section0.xml']).toString();
      return (await hwpxTexts(win.webContents, xml))
        .filter((t, i, all) => t || i < all.length - 1);
    };
    const results = [];
    let isIOS = false;
    for (const [input, expected] of SCENARIOS) {
      await openBlank();
      const frame = await studio();
      isIOS = await frame.executeJavaScript(`/iPad|iPhone|iPod/.test(navigator.userAgent)`);
      // iOS에서 Studio 입력 요소는 textarea가 아니라 contentEditable div다.
      await frame.executeJavaScript(`localStorage.setItem('rhwp-autotext-v1', JSON.stringify({ format: 'rhwp-autotext', version: 1,
        entries: [{ abbr: 'ab', kind: 'text', text: 'X' }, { abbr: '세', kind: 'text', text: '▴' }, { abbr: '갑', kind: 'text', text: '▴' }] })), document.querySelector('[aria-label="문서 편집 입력"]').focus(), true`);
      for (const [, name, ime, ch] of input.matchAll(/\{(\w+)\}|\[([^\]]*)\]|(.)/g)) {
        if (ime !== undefined) {
          await frame.executeJavaScript(`(() => { const div = document.querySelector('[aria-label="문서 편집 입력"]');
            div.value = ${JSON.stringify(ime)}; div.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); return true; })()`);
          await wait(150);
          continue;
        }
        const padMove = name?.match(/^Pad(Left|Right|Up|Down)(\d+)$/);
        if (padMove) await pad(padMove[1], Number(padMove[2]));
        else if (name === 'Wait') await wait(500);
        // Return은 char('\r')까지 보내야 브라우저가 insertParagraph를 낸다(iOS 키보드와 같은 경로).
        else if (name) await key(name === 'HardwareReturn' ? 'Return' : name, name === 'Return' ? '\r' : undefined);
        else await key(ch === ' ' ? 'Space' : ch, ch);
      }
      await wait(800);
      const got = await paragraphsOf();
      const ok = JSON.stringify(got) === JSON.stringify(expected);
      results.push({ input, ok, got, codes: got.map((t) => [...t].map((c) => c.codePointAt(0).toString(16)).join(' ')),
        ...(!ok && { trackpad: await (await studio()).executeJavaScript('window.__hwpTrackpadLog') }) });
    }
    // iPad 복사·잘라내기: WKWebView는 copy·cut 이벤트를 보내지 않아 ⌘C·⌘X keydown에서 비동기 클립보드 API로 쓴다.
    // 숨김 창은 문서 포커스가 없어 실제 쓰기가 거부되므로 Studio가 넘기는 ClipboardItem을 가로채 본다(실제 쓰기는 실기기 확인).
    {
      await openBlank();
      const frame = await studio();
      await frame.executeJavaScript(`window.__clip = []; navigator.clipboard.write = async (items) => {
        for (const it of items) window.__clip.push({ types: [...it.types], text: await (await it.getType('text/plain')).text(),
          html: await (await it.getType('text/html')).text() });
      }; document.querySelector('[aria-label="문서 편집 입력"]').focus(), true`);
      for (const c of 'abc') await key(c, c);
      await wait(400);
      await key('ShiftLeft'); await key('ShiftLeft');
      await key('MetaC');
      await key('MetaX');
      const clip = await frame.executeJavaScript('window.__clip');
      const rest = await paragraphsOf();
      results.push({ input: 'ios-copy-cut', ok: clip.length === 2 && clip.every((c) => c.text === 'bc' && c.types.join() === 'text/plain,text/html')
        && JSON.stringify(rest) === '["a"]', clip, rest });
    }
    // 붙여넣기: WebKit은 clipboard.write의 HTML에서 주석을 지운다(WebKit Async Clipboard API). 내부 복사 표식(주석)이 사라진
    // HTML로 붙여넣어도 Studio가 쓴 내용이면 내부 클립보드로 붙여 빈 문단이 남아야 한다(고치기 전 빈 문단이 사라짐).
    {
      await openBlank();
      const frame = await studio();
      await frame.executeJavaScript(`window.__clip = []; navigator.clipboard.write = async (items) => {
        for (const it of items) window.__clip.push({ text: await (await it.getType('text/plain')).text(), html: await (await it.getType('text/html')).text() });
      }; document.querySelector('[aria-label="문서 편집 입력"]').focus(), true`);
      await key('a', 'a'); await key('Return', '\r'); await key('Return', '\r'); await key('b', 'b');
      await wait(400);
      await key('SelectAll');
      await key('MetaC');
      const before = await paragraphsOf();
      await frame.executeJavaScript(`(() => {
        const { text, html } = window.__clip[0];
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        dt.setData('text/html', html.replace(/<!--[\\s\\S]*?-->/g, ''));
        document.querySelector('[aria-label="문서 편집 입력"]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        return true;
      })()`);
      await wait(800);
      const got = await paragraphsOf();
      const clip = await frame.executeJavaScript('window.__clip');
      results.push({ input: 'ios-paste-sanitized-html', ok: JSON.stringify(before) === '["a","","b"]' && JSON.stringify(got) === JSON.stringify(before), before, got, clip });
    }
    // 메뉴 붙이기·골라 붙이기: 스크립트 paste 실행이 막히면 비동기 클립보드 읽기로 붙인다(W3C Clipboard API §8).
    // 숨김 창은 실제 읽기를 거부하므로 navigator.clipboard.read를 같은 형식의 ClipboardItem으로 바꿔 본다.
    {
      await openBlank();
      const frame = await studio();
      await frame.executeJavaScript(`navigator.clipboard.read = async () => [new ClipboardItem({
        'text/plain': new Blob(['q'], { type: 'text/plain' }),
        'text/html': new Blob(['<p><b>q</b></p>'], { type: 'text/html' }) })];
        document.querySelector('[aria-label="문서 편집 입력"]').focus(), true`);
      await key('x', 'x');
      await wait(300);
      await win.webContents.executeJavaScript(`window.__hwpStudio.commands.execute('edit:paste', undefined, { allowDialog: true })`);
      await wait(800);
      const afterPaste = await paragraphsOf();
      await win.webContents.executeJavaScript(`window.__hwpStudio.commands.execute('edit:paste-special', undefined, { allowDialog: true })`);
      await wait(800);
      const labels = await frame.executeJavaScript(`[...document.querySelectorAll('input[name="paste-special-format"]')].map((i) => i.value)`);
      await frame.executeJavaScript(`(() => { document.querySelector('input[name="paste-special-format"][value="text"]').click();
        document.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(800);
      const afterSpecial = await paragraphsOf();
      results.push({ input: 'menu-paste-and-paste-special', ok: JSON.stringify(afterPaste) === '["xq"]'
        && labels.join() === 'html,text' && JSON.stringify(afterSpecial) === '["xqq"]', afterPaste, labels, afterSpecial });
    }
    // 합성 터치로 실제 Studio의 줄 경계·선택 삭제·배율 연결을 확인한다(WebKit 실기기는 별도).
    await openBlank();
    const frame = await studio();
    await frame.executeJavaScript(`document.querySelector('[aria-label="문서 편집 입력"]').focus(), true`);
    const wrappedText = 'line selection '.repeat(35);
    await win.webContents.insertText(wrappedText);
    await key('Home');
    const caret = await frame.executeJavaScript(`(() => {
      const r = document.querySelector('.caret').getBoundingClientRect();
      return { x: r.x + 5, y: r.y + r.height / 2 };
    })()`);
    await frame.executeJavaScript(`(async () => {
      const { x, y } = ${JSON.stringify(caret)};
      const target = document.elementFromPoint(x, y);
      const point = new Touch({ identifier: 1, target, clientX: x, clientY: y });
      for (let tap = 0; tap < 2; tap++) {
        target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [point], changedTouches: [point] }));
        target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [point] }));
        await new Promise(r => setTimeout(r, 60));
      }
      return true;
    })()`);
    const selection = await win.webContents.executeJavaScript('window.__hwpStudio.getSelectionContext()');
    const lineRects = await frame.executeJavaScript(`Array.from(document.querySelectorAll('.selection-highlight'))
      .filter(e => e.style.display !== 'none').map(e => { const r = e.getBoundingClientRect(); return { y: r.y, height: r.height }; })`);
    await key('Backspace');
    const remaining = await paragraphsOf();
    const rest = remaining.join('');
    const selectedHash = createHash('sha256').update(wrappedText.slice(rest.length)).digest('hex');
    const lineOK = !selection.collapsed && lineRects.length > 0
      && lineRects.every(r => caret.y >= r.y && caret.y <= r.y + r.height);
    results.push({ input: 'double-tap-wrapped-line', ok: lineOK && rest.length > 0 && rest.length < wrappedText.length
      && wrappedText.startsWith(rest) && selection.selectedTextSha256 === selectedHash, remainingLength: rest.length, lineRects });
    const zoom = () => frame.executeJavaScript(`Number.parseFloat(document.querySelector('.stb-zoom-display').textContent)`);
    const zoomBefore = await zoom();
    const pinch = async (ratio) => frame.executeJavaScript(`(() => {
      const target = document.querySelector('#scroll-content');
      const r = document.querySelector('#scroll-container').getBoundingClientRect();
      const points = span => [-1, 1].map((side, i) => new Touch({ identifier: i + 1, target,
        clientX: r.x + r.width / 2 + side * span / 2, clientY: r.y + r.height / 3 }));
      for (const [type, span] of [['touchstart', 100], ['touchmove', 100 * ${ratio}], ['touchend', 0]]) {
        target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true,
          touches: type === 'touchend' ? [] : points(span), changedTouches: points(span) }));
      }
      return true;
    })()`);
    await pinch(1.5); await wait(600);
    const zoomIn = await zoom();
    await pinch(1 / 1.5); await wait(600);
    const zoomOut = await zoom();
    results.push({ input: 'pinch-document-zoom', ok: Math.abs(zoomIn / zoomBefore - 1.5) < .03 && Math.abs(zoomOut - zoomBefore) < 2,
      zoomBefore, zoomIn, zoomOut });
    let timing;
    if (process.env.HWP_IOS_TIMING) {
      // 입력 처리 시간: 캡처 단계 시작~버블 단계 끝(Studio의 input 처리기가 그 사이에 돈다)
      const frame = await studio();
      await frame.executeJavaScript(`window.__inputMs = [];
        addEventListener('input', () => { window.__t0 = performance.now(); }, true);
        document.addEventListener('input', () => { window.__inputMs.push(performance.now() - window.__t0); });`);
      await key('Return');
      for (const c of 'hangul '.repeat(30)) await key(c === ' ' ? 'Space' : c, c);
      const ms = await frame.executeJavaScript('window.__inputMs');
      const mean = (a) => +(a.reduce((s, v) => s + v, 0) / a.length).toFixed(2);
      timing = { inputs: ms.length, first20: mean(ms.slice(0, 20)), last20: mean(ms.slice(-20)) };
    }
    const ok = isIOS && results.every((r) => r.ok);
    console.log(JSON.stringify({ ok, isIOS, results, timing }));
    app.exit(ok ? 0 : 1);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, error: String(e) }));
    app.exit(1);
  }
}));
