// host-adapter.js·studio-hooks.js 점검(가짜 window로 실행). 실행: node --test apps/ipad/Checks/scripts.test.mjs
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import vm from 'node:vm';

const read = (name) => fs.readFileSync(new URL(`../HwpEditor/${name}`, import.meta.url), 'utf8');

function adapterWindow({ noNativeBase64 = false } = {}) {
  const posted = [];
  const U8 = class extends Uint8Array {};
  if (noNativeBase64) {
    U8.fromBase64 = undefined;
    U8.prototype.toBase64 = undefined;
  }
  const win = { posted, webkit: { messageHandlers: { hwp: { postMessage: (m) => posted.push(m) } } }, addEventListener() {} };
  win.top = win;
  const ctx = vm.createContext({ window: win, Uint8Array: U8, atob, btoa, String, Boolean, Error });
  vm.runInContext(read('host-adapter.js'), ctx);
  return win;
}

for (const noNativeBase64 of [false, true]) {
  test(`문서는 콜백 등록 전에 와도 대기했다가 전달된다(base64 대체 경로: ${noNativeBase64})`, async () => {
    const win = adapterWindow({ noNativeBase64 });
    const bytes = Uint8Array.from({ length: 70000 }, (_, i) => i % 251);
    const ack = win.hwpHost.__deliver('a.hwp', Buffer.from(bytes).toString('base64'));
    const got = [];
    win.hwpHost.onLoadFile((name, b) => { got.push([name, Buffer.from(b)]); });
    assert.strictEqual(JSON.stringify(await ack), '{"ok":true}');
    assert.deepStrictEqual(got.map((g) => g[0]), ['a.hwp']);
    assert.ok(got[0][1].equals(Buffer.from(bytes)));
    assert.strictEqual(win.posted.length, 0, '엔진을 받기 전에 준비됐다고 알림(이때 앱을 벗어나면 멈춘 화면에 남음)');
    win.hwpHost.studioReady();
    win.hwpHost.studioFailed(new Error('엔진 없음'));
    assert.strictEqual(JSON.stringify(win.posted), JSON.stringify([{ type: 'ready' }, { type: 'failed', message: '엔진 없음' }])); // vm 컨텍스트 객체라 JSON으로 비교

    win.__hwpStudio = { exportHwpx: async () => bytes, exportHwp: async () => new Uint8Array() };
    assert.strictEqual(await win.hwpHost.__exportRaw('hwpx'), Buffer.from(bytes).toString('base64'));
    await assert.rejects(win.hwpHost.__exportRaw('hwp'), /비어 있음/); // 0바이트는 저장하지 않는다
  });
}

test('열기 ACK는 실제 열기가 끝난 뒤에 오고, 취소·실패를 구별해 돌려준다', async () => {
  const win = adapterWindow();
  const pending = [];
  win.hwpHost.onLoadFile((name) => new Promise((resolve, reject) => pending.push({ name, resolve, reject })));
  const b64 = Buffer.from('x').toString('base64');
  let done = false;
  const ok = win.hwpHost.__deliver('a.hwp', b64).then((r) => { done = true; return r; });
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(done, false); // Studio가 아직 여는 중
  pending[0].resolve();
  assert.strictEqual(JSON.stringify(await ok), '{"ok":true}');

  const cancel = win.hwpHost.__deliver('b.hwp', b64);
  const broken = win.hwpHost.__deliver('c.hwp', b64);
  await new Promise((r) => setTimeout(r, 10));
  pending[1].reject(new Error('문서 열기가 취소되었습니다.'));
  pending[2].reject(new Error('HWP 파일 손상'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(await cancel)), { ok: false, cancelled: true, message: '문서 열기가 취소되었습니다.' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(await broken)), { ok: false, cancelled: false, message: 'HWP 파일 손상' });
});

test('준비 전에 연속으로 온 문서는 도착 순서대로 각각 결과를 돌려준다', async () => {
  const win = adapterWindow();
  const b64 = Buffer.from('x').toString('base64');
  const acks = ['a.hwp', 'b.hwp'].map((n) => win.hwpHost.__deliver(n, b64));
  const order = [];
  win.hwpHost.onLoadFile(async (name) => { order.push(name); if (name === 'a.hwp') throw new Error('손상'); });
  const results = await Promise.all(acks);
  assert.strictEqual(order.join(), 'a.hwp,b.hwp');
  assert.strictEqual(JSON.stringify(results.map((r) => r.ok)), '[false,true]');
});

test('최상위 프레임이 아니면(하위 프레임) 어댑터를 만들지 않는다', () => {
  const win = { webkit: { messageHandlers: { hwp: { postMessage() {} } } }, addEventListener() {}, top: {} };
  vm.runInContext(read('host-adapter.js'), vm.createContext({ window: win }));
  assert.strictEqual(win.hwpHost, undefined);
});

function hooksWindow(pathname, { diagText = false } = {}) {
  const posted = [];
  const listeners = [];
  class HTMLInputElement { constructor(type) { this.type = type; this.clicked = 0; } click() { this.clicked++; } }
  const win = {
    webkit: { messageHandlers: { hwp: { postMessage: (m) => posted.push(m) } } },
    addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture }),
    print: () => 'native-print',
  };
  if (diagText) win.__hwpDiagText = true; // 네이티브가 -HWPDiagText 실행에서만 먼저 주입한다
  const document = { title: '보고서', documentElement: { outerHTML: '<html><body><div class="page"><svg></svg></div></body></html>' } };
  const ctx = { window: win, document, location: { pathname }, HTMLInputElement, requestAnimationFrame: () => 0, performance: { now: () => 0 } };
  vm.runInContext(read('studio-hooks.js'), vm.createContext(ctx));
  // 실제 브라우저처럼 캡처 단계 처리기 다음에 버블 단계 처리기를 부른다.
  const dispatch = (e) => {
    for (const capture of [true, undefined]) {
      for (const l of listeners) if (l.type === e.type && l.capture === capture) l.fn(e);
    }
  };
  return { win, posted, listeners, HTMLInputElement, dispatch };
}

const typing = (i) => ({ type: ['keydown', 'beforeinput', 'input', 'keyup'][i % 4], key: '가', data: `비밀${i}`, inputType: 'insertText',
  target: { textContent: `문서 본문 ${i}` }, defaultPrevented: i % 3 === 0, metaKey: false, altKey: false, ctrlKey: false,
  timeStamp: 0, preventDefault() {}, stopImmediatePropagation() {} });

test('평소에는 입력 원문(key·data·입력 요소 글자)을 기록하지 않는다', () => {
  const { win, dispatch } = hooksWindow('/studio/index.html');
  for (let i = 0; i < 1000; i++) dispatch(typing(i));
  assert.strictEqual(win.__hwpInputEvents, undefined);
  assert.ok(!JSON.stringify(win.__hwpInputLatency).includes('비밀')); // 수치 지연 계측은 남는다
});

test('진단 시험(-HWPDiagText)에서도 캡처·버블 단계를 합쳐 최근 120건만 순서대로 둔다', () => {
  const { win, dispatch } = hooksWindow('/studio/index.html', { diagText: true });
  for (let i = 0; i < 10000; i++) dispatch(typing(i));
  const events = win.__hwpInputEvents;
  assert.ok(events.length <= 120, `${events.length}건`);
  assert.strictEqual(events.slice(-2).map((e) => e[0]).join(), 'keyup,keyup:prevented'); // 마지막 9999번(막힌 keyup)
  assert.strictEqual(events.at(-2)[3], '비밀9999');
  const kept = [...events].filter((e) => !e[0].endsWith(':prevented')).map((e) => Number(e[3].slice(2)));
  assert.deepStrictEqual(kept, [...kept].sort((a, b) => a - b)); // 최근 순서 유지
});

test('Studio 프레임: 파일 입력·단축키(물리 키 기준)·인쇄를 네이티브로 보낸다', () => {
  const { win, posted, listeners, HTMLInputElement } = hooksWindow('/studio/index.html');
  const file = new HTMLInputElement('file');
  file.id = 'file-input'; // Studio의 문서 열기 입력만 네이티브 선택기로 간다
  const otherFile = new HTMLInputElement('file'); // 상용구 가져오기 등은 기본 선택기
  const text = new HTMLInputElement('text');
  file.click();
  otherFile.click();
  text.click();
  assert.strictEqual(file.clicked, 0);
  assert.strictEqual(otherFile.clicked, 1);
  assert.strictEqual(text.clicked, 1);
  win.print();

  const keydown = listeners.find((l) => l.type === 'keydown');
  assert.ok(keydown && keydown.capture === true);
  const press = (code, extra = {}) => {
    const e = { code, metaKey: true, altKey: false, ctrlKey: false, shiftKey: false, prevented: 0, ...extra,
      preventDefault() { this.prevented++; }, stopImmediatePropagation() {} };
    keydown.fn(e);
    return e;
  };
  assert.strictEqual(press('KeyS', { key: 'ㄴ' }).prevented, 1); // 한글 자판에서도 물리 키로 판별
  assert.strictEqual(press('KeyS', { shiftKey: true }).prevented, 0); // ⌘⇧S는 셀 블록 합계
  assert.strictEqual(press('KeyO').prevented, 0); // ⌘O는 문서 끼워 넣기
  press('KeyV', { metaKey: false, altKey: true });
  press('KeyO', { metaKey: false, altKey: true });
  assert.strictEqual(press('KeyZ').prevented, 0); // 실행 취소는 Studio에 맡긴다
  assert.strictEqual(press('KeyS', { metaKey: false }).prevented, 0);
  assert.deepStrictEqual(posted.map((m) => m.action ?? m.type),
    ['request-open', 'request-print', 'save', 'save-as', 'open']);
});

test('호스트 페이지에는 아무것도 바꾸지 않고, print.html은 인쇄만 바꾼다', () => {
  const host = hooksWindow('/index.html');
  assert.strictEqual(host.win.print(), 'native-print');
  assert.strictEqual(host.listeners.length, 0);
  const print = hooksWindow('/studio/print.html');
  print.win.print();
  // 인쇄 화면은 네이티브 PDF용으로 문서 HTML과 제목을 함께 보낸다.
  assert.strictEqual(JSON.stringify(print.posted),
    JSON.stringify([{ type: 'request-print', html: '<html><body><div class="page"><svg></svg></div></body></html>', title: '보고서' }]));
  assert.deepStrictEqual(print.listeners.map((l) => l.type), ['securitypolicyviolation']); // CSP 위반 기록만
});

test('Studio·인쇄 화면의 CSP 위반은 문서마다 20건까지 네이티브 오류로 보낸다', () => {
  const { posted, dispatch } = hooksWindow('/studio/print.html');
  for (let i = 0; i < 50; i++) dispatch({ type: 'securitypolicyviolation', effectiveDirective: 'script-src', blockedURI: 'inline' });
  const logs = posted.filter((m) => m.type === 'log');
  assert.strictEqual(logs.length, 20);
  assert.strictEqual(logs[0].message, 'CSP script-src inline');
});


test('TEST-IPAD-RECENT: 기억한 파일만 네이티브 재열기로 넘기고 이름 목록 갱신을 반영한다', () => {
  const win = adapterWindow();
  assert.strictEqual(win.hwpHost.reopenRecent('missing.hwpx'), false);
  assert.deepStrictEqual(win.posted, []);
  win.hwpHost.__setRecentNames(['가상.hwpx', 'other.hwp']);
  assert.strictEqual(win.hwpHost.reopenRecent('가상.hwpx'), true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(win.posted)), [{ type: 'reopen-recent', name: '가상.hwpx' }]);
  win.hwpHost.__setRecentNames(['other.hwp']);
  assert.strictEqual(win.hwpHost.reopenRecent('가상.hwpx'), false);
  assert.strictEqual(win.hwpHost.reopenRecent('other.hwp'), true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(win.posted.at(-1))), { type: 'reopen-recent', name: 'other.hwp' });
  win.hwpHost.__setRecentNames([]);
  const count = win.posted.length;
  assert.strictEqual(win.hwpHost.reopenRecent('other.hwp'), false);
  assert.strictEqual(win.posted.length, count);
});

// ── 공유 host.js와 두 앱·Studio 패치 사이의 계약 ──
// host.js는 DOM 없이 실행할 수 없어 소스 글자로 확인한다. 한쪽만 바뀌면 여기서 걸린다.
const repoFile = (path) => fs.readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const hostJs = repoFile('packages/native-host/host.js');

test('host.js가 쓰는 window.hwpHost 멤버를 macOS preload와 iPad 어댑터가 제공한다', () => {
  const used = new Set([...hostJs.matchAll(/\bhost\.(\w+)/g)].map((m) => m[1]));
  // typeof 확인이나 ?. 뒤에서만 부르는 멤버는 한쪽 앱에만 있어도 된다.
  const optional = new Set([...hostJs.matchAll(/typeof host\.(\w+) === 'function'|\bhost\.(\w+)\?\./g)].map((m) => m[1] || m[2]));
  const preload = repoFile('apps/macos/preload.cjs');
  const mac = new Set([...preload.slice(preload.indexOf("exposeInMainWorld('hwpHost'"), preload.indexOf('// 인쇄·PDF 화면')).matchAll(/^ {4}(\w+): /gm)].map((m) => m[1]));
  const ipad = new Set(Object.keys(adapterWindow().hwpHost));
  assert.deepStrictEqual([...used].filter((n) => !optional.has(n)).sort(), ['onCommand', 'onLoadFile', 'setTitle']);
  for (const name of used) {
    if (optional.has(name)) assert.ok(mac.has(name) || ipad.has(name), `어느 앱도 제공하지 않음: ${name}. apps/macos/preload.cjs나 apps/ipad/HwpEditor/host-adapter.js에 넣는다`);
    else assert.ok(mac.has(name) && ipad.has(name), `두 앱이 모두 제공해야 함: ${name}. apps/macos/preload.cjs와 apps/ipad/HwpEditor/host-adapter.js를 함께 맞춘다`);
  }
  // 앱이 내놓았는데 host.js가 쓰지 않는 멤버는 네이티브 전용(__ 접두사)이어야 한다.
  for (const name of [...mac, ...ipad]) assert.ok(used.has(name) || name.startsWith('__'), `host.js가 쓰지 않음: ${name}`);
});

test('열기 취소 문구가 host.js와 iPad 어댑터에서 같고, 새 문서 취소 문구는 SDK 패치에 있다', () => {
  const literal = (source, name) => source.match(new RegExp(`const ${name} = '([^']+)'`))[1];
  assert.strictEqual(literal(read('host-adapter.js'), 'OPEN_CANCELLED'), literal(hostJs, 'OPEN_CANCELLED'));
  assert.ok(repoFile('editor/patches/sdk/rhwp-docwork-sdk.patch').includes(literal(hostJs, 'NEW_CANCELLED')));
});

test('host.js가 부르는 docwork 전용 Studio API는 Studio 패치가 추가한 것이다', () => {
  const lock = JSON.parse(repoFile('editor/upstream.lock.json'));
  const added = lock.studioPatches.map((name) => repoFile(`editor/patches/${name}`)).join('\n').split('\n').filter((line) => line.startsWith('+')).join('\n');
  const calls = [...hostJs.matchAll(/rhwpStudio\??\.(?:\w+\??\.)?(\w+)\(|\bapi\.(\w+)\(/g)].map((m) => m[1] || m[2]);
  // setProvider(글꼴 공급자)는 rhwp 원본 API라 패치에 없다.
  assert.deepStrictEqual([...new Set(calls)].sort(), ['getHandle', 'notifySaved', 'setDiagnostics', 'setDropHandler', 'setHandler', 'setNextHandle', 'setPicker', 'setProvider', 'setReopener']);
  for (const name of calls) if (name !== 'setProvider') assert.match(added, new RegExp(`\\b${name}\\b`), name);
});

test('내보내기 선택기로 저장한 파일은 번호가 있으면 다음 ⌘S의 원본으로 Studio에 붙는다(18·21·23차: 선택기를 다시 띄움)', () => {
  // 앱이 번호를 주면 host.js가 그 파일 핸들을 notifySaved에 넘기고(macOS는 번호 없이 불러 그대로), iPad 앱은 저장한 파일의 북마크로 번호를 만든다.
  assert.match(hostJs, /__hwpNotifySaved = async \(name, size, sha256, id = null\)[\s\S]*?api\.notifySaved\(name, \{ size, sha256 \}, id == null \? null : fileHandle\(\{ id, name \}\)\)/);
  assert.match(read('host-adapter.js'), /__notifySaved\(name, size, sha256, id\) \{\s*return window\.__hwpNotifySaved\(name, size, sha256, id\);/);
  const mark = read('EditorViewController+Save.swift').match(/func markSaved\([\s\S]*?\n    }\n/)?.[0];
  assert.ok(mark, 'markSaved 본문');
  assert.match(mark, /__notifySaved\(name, size, sha256, id\)/);
  assert.match(mark, /lastLoaded = Doc\(name: name, b64: b64, target: target\)/);
  // 저장한 파일의 번호가 열기 번호와 같으면, 앞 파일을 연 창에서 ⌘S가 그 앞 파일에 쓴다(saveInPlace는 번호만 맞춰 봄).
  assert.match(mark, /InPlaceTarget\(id: -seq,/);
  // 재실행하면 lastLoaded가 사라지므로 최근 문서로 다시 열 수 있어야 그 파일에 ⌘S로 쓴다.
  assert.match(mark, /if let bookmark \{ rememberRecent\(name: name, bookmark: bookmark\) \}/);
});

test('문서 선택기를 닫으면(고름·취소) 웹 화면 초점을 되돌린다(24차: 닫은 뒤 입력이 안 들어감)', () => {
  const nav = read('EditorViewController+Navigation.swift');
  for (const name of ['didPickDocumentsAt urls: \\[URL\\]\\) \\{', 'documentPickerWasCancelled\\(_ controller: UIDocumentPickerViewController\\) \\{']) {
    assert.match(nav, new RegExp(name + '\\s*defer \\{ restoreWebFocus\\(\\) \\}'), name);
  }
  assert.match(nav, /func restoreWebFocus\(\)[\s\S]*?webView\.becomeFirstResponder\(\)/);
  // 첫 응답자만으로는 키가 오지 않았다(시뮬레이터 인쇄 시트). Studio 편집 입력에도 초점을 준다.
  assert.match(nav, /func restoreWebFocus\(\)[\s\S]*?aria-label=\\"문서 편집 입력\\"\]'\)\?\.focus\(\)/);
  assert.match(read('EditorViewController+Print.swift'), /completionWithItemsHandler = \{[\s\S]*?restoreWebFocus\(\)/);
});

test('진단 파일의 웹 오류 문구는 지금 문서뿐 아니라 열다 실패한 문서·앞서 연 문서의 이름도 가린다', () => {
  // currentName은 웹의 제목 메시지로만 바뀌어, 열다 실패한 문서는 들어가지 않는다. 웹에 넘기기 전에 이름을 적어야 한다.
  assert.match(read('EditorViewController+WebMessages.swift'), /var namesToHide: \[String\] \{ shownNames \+ \[currentName\] \}/);
  const deliver = read('EditorViewController+Open.swift').match(/func deliverPending\(\)[\s\S]*?\n    }\n/)?.[0];
  assert.ok(deliver, 'deliverPending() 본문');
  const remembered = deliver.indexOf('rememberName(doc.name)');
  assert.ok(remembered >= 0, '웹에 넘기는 문서 이름을 적지 않음(열기 실패 문서의 이름이 진단 파일에 남음)');
  assert.ok(remembered < deliver.indexOf('__deliver'), '이름을 웹에 넘긴 뒤에 적음(그사이 온 오류 문구가 가려지지 않음)');
  assert.match(read('EditorViewController+WebMessages.swift'), /case "title" where isMain:[\s\S]*?rememberName\(name\)[\s\S]*?case "shortcut"/);
  assert.match(read('EditorViewController+Save.swift'), /func markSaved\(name: String[\s\S]*?rememberName\(name\)/);
  // 앞서 연 문서의 오류는 다른 문서를 연 뒤에도 남으므로 currentName 하나로 가리는 곳이 없어야 한다.
  for (const file of ['EditorViewController+WebMessages.swift', 'EditorViewController+Diagnostics.swift']) {
    assert.doesNotMatch(read(file), /hidingName\(currentName/, file);
  }
});

test('진단 파일에는 문서 이름 대신 이름의 해시를 적는다(알림에는 이름이 보임)', () => {
  // Swift는 CI(Linux)에서 컴파일하지 않으므로 기록하는 사전의 소스를 본다. 해시 함수 자체는 SaveRules 점검의 SHA-256 벡터가 지킨다.
  const swift = read('EditorViewController+Diagnostics.swift');
  const info = swift.match(/func nativeInfo\(\)[\s\S]*?\n    }\n/)?.[0];
  assert.ok(info, 'nativeInfo() 본문');
  assert.doesNotMatch(info, /:\s*currentName\b/, '진단 파일(nativeInfo)에 문서 이름을 그대로 적음');
  assert.match(info, /"documentHash":\s*Self\.documentHash\(currentName\)/);
  assert.match(info, /"webErrors":\s*webErrors\.map \{ SaveRules\.hidingNames\(namesToHide, in: \$0\) \}/, '웹 오류 문구의 문서 이름을 가리지 않음');
  assert.match(read('EditorViewController+WebMessages.swift'), /SaveRules\.hidingNames\(namesToHide, in: body\["message"\]/);
  assert.match(swift, /static func documentHash\(_ name: String\) -> String \{\s*String\(SaveRules\.fingerprint\(of: Data\(name\.precomposedStringWithCanonicalMapping\.utf8\)\)\.sha256\.prefix\(16\)\)/);
});

test('원본 저장 시험 창구(save-host.py): 위치 파일 읽기·쓰기·수정 시각, 샘플, 이름 밖 경로 거부', async () => {
  const { spawn } = await import('node:child_process');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'save-host-'));
  const samples = fs.mkdtempSync(path.join(os.tmpdir(), 'save-host-samples-'));
  fs.writeFileSync(path.join(samples, 'a.hwp'), 'sample');
  const port = 20000 + Math.floor(Math.random() * 20000);
  const script = new URL('../scripts/save-host.py', import.meta.url).pathname;
  const server = spawn('python3', [script, dir, samples, '127.0.0.1', String(port)], { stdio: 'ignore' });
  const url = (p) => `http://127.0.0.1:${port}/${p}`;
  try {
    for (let i = 0; i < 50; i++) {
      try { if ((await fetch(url('ping'))).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.strictEqual((await fetch(url('file/x.hwp'))).status, 404);
    assert.strictEqual(await (await fetch(url('sample/a.hwp'))).text(), 'sample');
    assert.strictEqual((await fetch(url('file/x.hwp?future=60'), { method: 'PUT', body: 'out' })).status, 200);
    assert.strictEqual(await (await fetch(url('file/x.hwp'))).text(), 'out');
    const moved = fs.statSync(path.join(dir, 'x.hwp')).mtimeMs - Date.now();
    assert.ok(moved > 50_000 && moved < 70_000, String(moved));
    for (const bad of ['file/..%2Fy.hwp', 'file/y.txt', 'sample/../a.hwp', 'other/x.hwp']) {
      assert.strictEqual((await fetch(url(bad), { method: 'PUT', body: 'z' })).status, 400, bad);
    }
    assert.deepStrictEqual(fs.readdirSync(dir), ['x.hwp']);
  } finally {
    server.kill();
    fs.rmSync(dir, { recursive: true });
    fs.rmSync(samples, { recursive: true });
  }
});

// 실기기 XCUITest의 typeKey는 앱 창(sendEvent)을 거치지 않고 웹 화면에 가는데, 이 키들은 편집기에 닿지 않았다(2026-12-19 25~27차).
function unreachableKeys(source) {
  return source.split('\n').map((line, i) => [i + 1, line]).filter(([, line]) =>
    /typeKey\(XCUIKeyboardKey\.(pageUp|pageDown|home|escape)\b/.test(line)
    || /typeKey\((XCUIKeyboardKey\.(end|enter|return)\.rawValue|"\\r")\s*,\s*modifierFlags:\s*[^)]*\.command/.test(line))
    .map(([n, line]) => `checks/ipad-ui/EditorUITests.swift:${n}: ${line.trim()}`);
}

test('실기기 UI 시험은 편집기에 닿지 않는 키(⌘PageDown·⌘PageUp·Home·Escape·⌘End·⌘Enter)를 보내지 않는다', () => {
  const past = '        app.typeKey(XCUIKeyboardKey.pageDown.rawValue, modifierFlags: .command)';
  assert.equal(unreachableKeys(past).length, 1);
  assert.equal(unreachableKeys('app.typeKey(XCUIKeyboardKey.end.rawValue, modifierFlags: [])').length, 0);
  const tests = fs.readFileSync(new URL('../../../checks/ipad-ui/EditorUITests.swift', import.meta.url), 'utf8');
  assert.deepEqual(unreachableKeys(tests), [], 'refocusToEnd·tapToolbarButton(app, "닫기")·⌘J를 쓴다');
});

test('실기기 시험이 잠금 때문에 시작하지 못하면 test-ui.sh가 잠금 해제·재실행을 알린다', () => {
  const script = fs.readFileSync(new URL('../scripts/test-ui.sh', import.meta.url), 'utf8');
  const pattern = new RegExp(script.match(/grep -qE '([^']+)' "\$result_dir\/xcodebuild\.log"/)[1]);
  for (const line of [
    'EditorUITests-Runner (72294) encountered an error (The test runner failed to initialize for UI testing. (Underlying Error: Timed out while enabling automation mode.))',
    '{ platform:iOS, arch:arm64, error:패드 may need to be unlocked to recover from previously reported preparation errors }',
  ]) assert.match(line, pattern);
  assert.match(script, /iPad 잠금을 풀고/);
});

test('iPad 앱 이름은 영문이고 표시 이름을 따로 두지 않는다', () => {
  const settings = repoFile('apps/ipad/Info.plist') + repoFile('apps/ipad/HwpEditor.xcodeproj/project.pbxproj');
  assert.doesNotMatch(settings, /CFBundleDisplayName|(?:PRODUCT_NAME|TARGET_NAME) = [^;]*[^\x00-\x7F]/, '사이드로딩 도구가 앱 이름을 App ID 이름으로 보내는데 Apple이 한글을 거부한다: 영문 CFBundleName만 쓴다');
  assert.match(settings, /<key>CFBundleName<\/key>\s*<string>\$\(PRODUCT_NAME\)<\/string>/);
});
