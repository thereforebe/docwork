'use strict';
require('./fresh-build.cjs')('apps/macos/static');
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { listen } = require('../server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memo-check-'));
app.setPath('userData', dir);
app.on('window-all-closed', () => app.exit(1));

app.whenReady().then(async () => {
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47978);
  const win = new BrowserWindow({ enableLargerThanScreen: true,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegrationInSubFrames: true } });
  win.setContentSize(1500, 900);
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  let saved = null;
  ipcMain.handle('pick-save-file', (_e, name) => ({ id: 1, name }));
  ipcMain.handle('save-file', (_e, _id, bytes) => { saved = Buffer.from(bytes); return true; });
  const host = (code) => win.webContents.executeJavaScript(code);
  const studio = (code) => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/')).executeJavaScript(code);
  const command = async (id) => { await host(`void window.__hwpStudio.commands.execute(${JSON.stringify(id)}, undefined, { allowDialog: true })`); await wait(500); };
  const type = async (text) => { await win.webContents.insertText(text); await wait(300); };
  const key = async (keyCode) => { for (const t of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type: t, keyCode }); await wait(400); };
  const click = async (x, y) => {
    for (const t of ['mouseMove', 'mouseDown', 'mouseUp']) {
      win.webContents.sendInputEvent({ type: t, x: Math.round(x), y: Math.round(y), button: 'left', clickCount: 1 });
      await wait(80);
    }
    await wait(600);
  };
  const rect = (selector) => studio(`(() => { const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return b && { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; })()`);
  const clickOn = async (selector) => { const b = await rect(selector); assert.ok(b, `화면에 없음: ${selector}`); await click(b.left + 12, (b.top + b.bottom) / 2); };
  const page = () => rect('canvas.document-page-canvas');
  const blank = async () => { const b = await page(); await click(b.left + 300, b.top + 600); };
  const memos = () => studio(`[...document.querySelectorAll('.memo-card')].map((c) => [...c.querySelectorAll('.memo-card-text')].map((t) => t.textContent))`);
  const color = (selector) => studio(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`);
  const sectionTexts = (bytes) => {
    const file = path.join(dir, 'section.hwpx');
    fs.writeFileSync(file, bytes);
    return [...execFileSync('unzip', ['-p', file, 'Contents/section0.xml'], { encoding: 'utf8' }).matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((m) => m[1]);
  };
  const exported = async () => sectionTexts(Buffer.from(await host('window.__hwpStudio.exportHwpx().then((b) => Array.from(b))')));
  const fresh = async (text) => {
    await host('window.__hwpStudio.newDocument({ skipUnsavedGuard: true })');
    await wait(800);
    await studio(`document.querySelector('textarea').focus()`);
    await type(text);
  };
  const shot = async (name) => { if (process.env.MEMO_SHOTS) fs.writeFileSync(path.join(process.env.MEMO_SHOTS, `${name}.png`), (await win.webContents.capturePage()).toPNG()); };
  let result;
  try {
    await win.loadURL(`${origin}/index.html`);
    for (let i = 0; i < 120 && !await host('Boolean(window.__hwpStudio)').catch(() => false); i++) await wait(500);
    win.webContents.focus();

    await fresh('가나 다라 마바 사아자차');
    await command('insert:memo-here');
    assert.strictEqual(await studio(`document.activeElement.matches('.memo-card textarea') && !document.querySelector('.modal-overlay')`), true, '대화상자 없이 상자에 캐럿');
    await type('첫 메모');
    await shot('typing');
    assert.strictEqual(await host('innerWidth'), 1500, '창 폭');
    const [p, box] = [await page(), await rect('.memo-card')];
    assert.ok(box.left >= p.right && box.left - p.right < 8, `쪽 바로 오른쪽: ${box.left - p.right}px`);
    assert.ok(Math.abs(box.right - box.left - 55 / 25.4 * 96) < 1, `폭 55mm: ${box.right - box.left}px`);
    assert.strictEqual(await color('.memo-card'), 'rgb(207, 241, 199)');
    await click(p.left + 140, p.top + 145);
    assert.deepStrictEqual(await memos(), [['첫 메모']]);
    assert.strictEqual(await color('.memo-card'), 'rgb(240, 255, 233)');
    await type('X');
    const body = (await exported()).join('|');
    assert.strictEqual(body.replace('X', ''), '가나 다라 마바 |첫 메모|사아자차', '본문은 그대로이고 캐럿 낱말에만 붙는다');
    assert.ok(body.startsWith('가나X'), `누른 자리에 이어 쓴다: ${body}`);

    await clickOn('.memo-card-text');
    await type(' 고침');
    assert.ok((await exported()).includes('첫 메모 고침'), '쓰던 글도 내보내기에 들어간다');
    await type('?');
    await clickOn('.memo-card-add-reply');
    assert.strictEqual(await studio(`document.activeElement.matches('.memo-card-reply textarea')`), true, '고치던 중에도 댓글로 옮겨 간다');
    await type('댓글');
    await key('Escape');
    assert.deepStrictEqual(await memos(), [['첫 메모 고침?', '댓글']]);
    assert.strictEqual(await studio(`document.activeElement.closest('.memo-card') === null`), true, 'Esc 뒤 본문으로');
    await clickOn('.memo-card-reply .memo-card-text');
    await type('!');
    await blank();
    assert.deepStrictEqual(await memos(), [['첫 메모 고침?', '댓글!']]);
    await shot('thread');
    await command('insert:memo-delete-all');
    assert.deepStrictEqual(await memos(), []);
    await command('edit:undo');
    assert.deepStrictEqual(await memos(), [['첫 메모 고침?', '댓글!']]);
    await command('edit:undo');
    assert.deepStrictEqual(await memos(), [['첫 메모 고침?', '댓글']]);

    await fresh('가나 다라');
    await command('insert:memo-here');
    await blank();
    assert.deepStrictEqual(await memos(), []);
    await command('insert:memo-here');
    await type('저장할 메모');
    await command('file:save');
    await studio(`document.querySelector('.dialog-btn-primary')?.click()`);
    for (let i = 0; i < 50 && !saved; i++) await wait(100);
    assert.ok(sectionTexts(saved).includes('저장할 메모'));
    assert.strictEqual(await host('window.__hwpStudio.commands.context().then((c) => c.isDirty)'), false, '저장한 뒤 이어 쓰는 상자를 다시 열어도 저장됨 그대로');
    await type(' 계속');
    assert.deepStrictEqual(await exported(), ['가나 ', '저장할 메모 계속', '다라'], '저장한 뒤에도 상자에서 이어 쓴다');
    await type('지울 글');
    await command('edit:undo');
    await blank();
    const [left] = (await memos())[0];
    assert.ok(left.startsWith('저장할 메모') && !left.includes('지울 글'), `쓰던 글만 되돌림: ${left}`);
    assert.strictEqual((await exported()).filter((t) => !t.startsWith('저장할')).join(''), '가나 다라');

    await fresh('가나');
    await command('insert:memo-here');
    await type('하나');
    await key('Escape');
    await command('insert:memo-here');
    await type(' 더');
    await blank();
    assert.deepStrictEqual(await memos(), [['하나 더']]);

    await fresh('가나 다라 마바');
    await command('insert:memo-here');
    await type('셋째 낱말');
    await blank();
    await studio(`document.querySelector('textarea').focus()`);
    const top = await page();
    await click(top.left + 125, top.top + 145);
    await command('insert:memo-here');
    await type('첫 낱말');
    await clickOn('.memo-card:not(.memo-draft) .memo-card-text');
    await type('+');
    await blank();
    assert.deepStrictEqual((await memos()).flat().sort(), ['셋째 낱말+', '첫 낱말']);
    const boxes = await studio(`[...document.querySelectorAll('.memo-card')].map((c) => c.getBoundingClientRect()).map((b) => [b.top, b.bottom]).sort((a, b) => a[0] - b[0])`);
    assert.ok(boxes[1][0] >= boxes[0][1], `상자 겹침: ${JSON.stringify(boxes)}`);
    await shot('two');

    await fresh('');
    for (const [keyCode, modifiers] of [['n', ['meta']], ['t', []]]) {
      for (const t of ['keyDown', 'char', 'keyUp']) if (t !== 'char' || !modifiers.length) win.webContents.sendInputEvent({ type: t, keyCode, modifiers });
      await wait(400);
    }
    await studio(`(() => {
      const cell = document.querySelector('[data-row="0"][data-col="1"]'), b = cell.getBoundingClientRect();
      for (const type of ['mousemove', 'click']) cell.parentElement.dispatchEvent(new MouseEvent(type, { clientX: b.x + 3, clientY: b.y + 3, bubbles: true }));
    })()`);
    await wait(800);
    await studio(`document.querySelector('textarea').focus()`);
    await type('칸글자');
    await command('insert:memo-here');
    await type('칸 메모');
    await blank();
    assert.deepStrictEqual(await memos(), [['칸 메모']]);
    assert.deepStrictEqual((await exported()).filter(Boolean), ['칸 메모', '칸글자']);
    await shot('cell');
    const inTable = () => host('window.__hwpStudio.commands.context().then((c) => c.inTable)');
    assert.strictEqual(await inTable(), false);
    await command('insert:memo-prev');
    assert.strictEqual(await inTable(), true, '표 칸의 메모로 간다');
    const cellPage = await page();
    await click(cellPage.left + 150, cellPage.top + 145);
    await key('Escape');
    assert.strictEqual(await host('window.__hwpStudio.commands.context().then((c) => c.inTableObjectSelection)'), true, '표를 개체로 고름');
    await clickOn('.memo-card-text');
    await type('+');
    await key('Escape');
    assert.deepStrictEqual(await memos(), [['칸 메모+']]);
    await fresh('');
    for (let i = 0; i < 60; i++) { for (const t of ['keyDown', 'char', 'keyUp']) win.webContents.sendInputEvent({ type: t, keyCode: 'Return' }); await wait(15); }
    await type('끝');
    await command('insert:memo-here');
    await type(Array.from({ length: 30 }, (_, i) => `줄${i}`).join('\n'));
    await studio(`document.querySelector('#scroll-container').scrollTop = 1e9`);
    await wait(400);
    const [last, margin] = [await rect('.memo-card'), await rect('.memo-margin')];
    assert.ok(last.bottom <= margin.bottom, `문서 끝 상자가 잘림: ${JSON.stringify([last, margin])}`);
    assert.strictEqual(await studio(`document.querySelector('.memo-margin').scrollTop`), 0);
    await blank();

    await fresh('가나');
    await command('insert:memo-here');
    await type('짧은 메모');
    await blank();
    await command('view:memo-visibility');
    assert.strictEqual(await studio(`document.querySelector('.memo-margin').hidden`), true);
    await command('view:memo-visibility');
    win.setContentSize(820, 900);
    await wait(1200);
    const [narrow, view] = [await rect('.memo-card'), await rect('#scroll-container')];
    assert.ok(narrow.left >= view.left && narrow.right <= view.right, `좁은 창: ${JSON.stringify([narrow, view])}`);
    await shot('narrow');
    await clickOn('.memo-card-text');
    assert.strictEqual(await studio(`document.activeElement.matches('.memo-card textarea')`), true);

    await blank();
    await command('file:save');
    await wait(500);
    assert.strictEqual(await host('window.__hwpStudio.commands.context().then((c) => c.isDirty)'), false, '저장됨');
    let asked = false;
    win.webContents.removeAllListeners('will-prevent-unload');
    win.webContents.once('will-prevent-unload', () => { asked = true; });
    await clickOn('.memo-card-text');
    await type('!');
    win.close();
    for (let i = 0; i < 30 && !asked; i++) await wait(100);
    assert.ok(asked, '닫기 전에 묻는다');
    win.webContents.on('will-prevent-unload', (e) => e.preventDefault());

    const shaped = path.join(dir, 'shaped');
    fs.mkdirSync(shaped);
    fs.writeFileSync(path.join(dir, 'shaped.hwpx'), Buffer.from(await host('window.__hwpStudio.exportHwpx().then((b) => Array.from(b))')));
    execFileSync('unzip', ['-q', path.join(dir, 'shaped.hwpx'), '-d', shaped]);
    const edit = (name, from, to) => {
      const file = path.join(shaped, 'Contents', name), xml = fs.readFileSync(file, 'utf8');
      assert.ok(xml.includes(from), `${name}: ${from}`);
      fs.writeFileSync(file, xml.replace(from, to));
    };
    edit('section0.xml', 'memoShapeIDRef="0"', 'memoShapeIDRef="1"');
    edit('header.xml', '</hh:refList>', '<hh:memoProperties itemCnt="1"><hh:memoPr id="1" width="15591" lineWidth="1" lineType="SOLID" lineColor="#000000" fillColor="#CCFF99" activeColor="#FFFF99" memoType="NOMAL"/></hh:memoProperties></hh:refList>');
    execFileSync('zip', ['-q', '-r', '-X', path.join(dir, 'again.hwpx'), 'mimetype', '.'], { cwd: shaped });
    const bytes = JSON.stringify([...fs.readFileSync(path.join(dir, 'again.hwpx'))]);
    await host(`window.__hwpStudio.loadFile(new Uint8Array(${bytes}), '모양.hwpx', { skipUnsavedGuard: true })`);
    await wait(1500);
    assert.strictEqual(await color('.memo-card'), 'rgb(204, 255, 153)', '문서가 정한 메모 색');
    result = { ok: true };
  } catch (e) {
    await shot('error').catch(() => {});
    result = { ok: false, error: String(e && e.stack || e) };
  }
  console.log(JSON.stringify(result));
  fs.rmSync(dir, { recursive: true, force: true });
  server.close();
  app.exit(result.ok ? 0 : 1);
});
