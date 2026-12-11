// 한글 2022 Windows 검증용 픽스처 묶음(agent-memory projects/docwork/docs/hancom2022-windows-verification.md 2.1·3절)을 실제 앱 페이지로 만든다.
// 기능마다 가짜 문서를 편집기 명령 경로(hancom2022-check.cjs와 같은 조작)로 만들어 HWPX·HWP로 저장하고,
// 편집기가 센 쪽 수와 표식 글자를 manifest.json에 적은 뒤 zip으로 묶는다. 만들다 실패한 항목은 manifest의 errors에 남기고 넘어간다.
// 실행: npx electron scripts/hancom2022-fixtures.cjs  → ../../output/hancom2022-verify/fixtures-<날짜>.zip
'use strict';
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { listen } = require('../server.js');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const MOD = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
const VK = { F9: 120, ArrowLeft: 37, ArrowRight: 39, F4: 115, F5: 116, Tab: 9, Enter: 13, Escape: 27, Home: 36, End: 35, ArrowUp: 38, ArrowDown: 40, PageUp: 33, PageDown: 34, Insert: 45, Backspace: 8 };
const stamp = new Date().toLocaleDateString('sv-SE').replaceAll('-', '');
const root = path.resolve(__dirname, '../../../output/hancom2022-verify');
const outDir = path.join(root, `fixtures-${stamp}`);

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'hancom2022-fixtures-')));
app.whenReady().then(async () => {
  if (fs.existsSync(outDir)) { console.error(`이미 있음: ${outDir} — 휴지통으로 옮긴 뒤 다시 실행`); app.exit(2); return; }
  fs.mkdirSync(outDir, { recursive: true });
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47964);
  const win = new BrowserWindow({ show: false, width: 1400, height: 1000,
    webPreferences: { preload: path.join(__dirname, '..', 'preload.cjs') } });
  win.webContents.on('will-prevent-unload', (e) => e.preventDefault());
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  const key = async (spec) => {
    const parts = spec.split('+'), k = parts.pop();
    const code = /^\d$/.test(k) ? 'Digit' + k : k.length === 1 ? 'Key' + k.toUpperCase() : k;
    const base = { key: k, code, windowsVirtualKeyCode: VK[k] ?? k.toUpperCase().charCodeAt(0),
      modifiers: parts.reduce((m, p) => m | MOD[p], 0) };
    for (const type of ['rawKeyDown', 'keyUp']) await dbg.sendCommand('Input.dispatchKeyEvent', { type, ...base });
    await wait(300);
  };
  const type = async (text) => { await dbg.sendCommand('Input.insertText', { text }); await wait(300); };
  const studio = () => win.webContents.mainFrame.frames.find((f) => f.url.includes('/studio/'));
  const host = (js) => win.webContents.executeJavaScript(js);
  const run = (js) => studio().executeJavaScript(js);
  const focus = () => run(`document.querySelector('textarea, [aria-label="문서 편집 입력"]').focus(), true`);
  const cmd = async (id, dialog = false) => { await host(`window.__hwpStudio.commands.execute('${id}'${dialog ? ', undefined, { allowDialog: true }' : ''})`); await wait(dialog ? 400 : 500); };
  // 대화상자 조작이 실패하면 열린 대화상자 제목을 함께 알린다.
  const confirm = async (js = '') => {
    const err = await run(`(() => { try { ${js}; document.querySelector('.dialog-btn-primary').click(); return ''; }
      catch (e) { return e.message + ' @ ' + [...document.querySelectorAll('.dialog-title')].map((t) => t.textContent).join('/'); } })()`);
    if (err) throw new Error(err);
    await wait(600); await focus();
  };
  const pageBreak = async () => { await cmd('page:break'); await focus(); };
  const bytes = async (fn) => Buffer.from(await host(`(async () => { const b = await window.__hwpStudio.${fn}();
    let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); })()`), 'base64');
  const pages = () => host('window.__hwpStudio.pageCount()');
  // 저장 전 확인: 지금 문서를 HWPX로 내보내 한 부분(XML)을 읽는다. 기능이 남긴 구조가 없으면 항목을 실패로 둔다.
  const xmlOf = async (part = 'section0') => { const f = path.join(os.tmpdir(), `fx-${process.pid}.hwpx`); fs.writeFileSync(f, await bytes('exportHwpx'));
    return execFileSync('unzip', ['-p', f, `Contents/${part}.xml`]).toString(); };
  const need = async (re, what, part) => { const x = await xmlOf(part); if (!re.test(x)) throw new Error(`${what} 없음`); return x; };
  const paras = async () => [...(await xmlOf()).matchAll(/<hp:p\b[\s\S]*?<\/hp:p>/g)].map((m) => [...m[0].matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((t) => t[1]).join(''));
  const cells = async () => [...((await xmlOf()).match(/<hp:tbl[\s\S]*<\/hp:tbl>/)?.[0] ?? '').matchAll(/<hp:tc\b[\s\S]*?<\/hp:tc>/g)]
    .map((m) => [...m[0].matchAll(/<hp:t>([^<]*)<\/hp:t>/g)].map((t) => t[1]).join(''));

  const manifest = { created: new Date().toISOString(), source: 'apps/macos/scripts/hancom2022-fixtures.cjs', fixtures: [], errors: [] };
  // 새 문서 첫 문단에 표식을 넣는다. 본문 글자 대조는 이 표식과 항목별 글자로 한다.
  const begin = async (id) => {
    await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500));
      await window.__hwpStudio.newDocument({ skipUnsavedGuard: true }); })()`);
    await wait(1500); await focus();
    await type(`FX-${id}-BEGIN`); await key('Enter');
  };
  const save = async (id, name, opt = {}) => {
    const { formats = ['hwpx', 'hwp'], text = [], ctrlIds = [], pdfPageMarkers = {}, manual = [] } = opt;
    const n = await pages();
    for (const f of formats) {
      const file = `${id}-${name}.${f}`;
      fs.writeFileSync(path.join(outDir, file), await bytes(f === 'hwp' ? 'exportHwp' : 'exportHwpx'));
      manifest.fixtures.push({ id: `${id}-${f}`, file, password: null,
        expect: { open: true, pages: n, textIncludes: [`FX-${id}-BEGIN`, ...text], textExcludes: [], ctrlIds, pdfPageMarkers }, manual });
    }
  };
  const only = process.env.FX_ONLY; // 쉼표로 고른 ID 앞부분만 다시 만들 때(디버그)
  const fx = async (id, fn) => {
    if (only && !only.split(',').some((x) => id.startsWith(x))) return;
    try { await fn(); console.log('ok', id); } catch (e) { const m = String(e?.message || e).slice(0, 300); manifest.errors.push(`${id}: ${m}`); console.log('fail', id, m); }
  };
  const fourPages = async () => {
    for (const [i, t] of ['A', 'B', 'C', 'D'].entries()) { if (i) await pageBreak(); await type(`본문 ${t}`); }
  };
  // 구역에 바탕쪽이 없으면 대화상자, 있으면 명령이 바로 바탕쪽 막대를 연다 — 그때는 막대의 종류 단추로 만든다.
  const masterPage = async (kind, text, { page, overlap } = {}) => {
    await cmd('page:master-page', true);
    if (await run(`!!document.querySelector('input[name="mp-kind"]')`)) {
      await confirm(`document.querySelector('input[name="mp-kind"][value="${kind}"]').click();
        ${page ? `const p = document.querySelector('input[name="mp-page"]'); p.disabled = false; p.value = '${page}';` : ''}
        ${overlap ? `document.querySelector('input[name="mp-overlap"]').click();` : ''}`);
    } else {
      if (!(await run(`!!document.getElementById('master-page-bar')`))) throw new Error('바탕쪽 대화상자·막대 없음');
      await run(`document.querySelector('#master-page-bar [data-mp-kind="${kind}"]').click(), true`); await wait(500);
      if (page) await confirm(`document.querySelector('input[name="mp-page"]').value = '${page}'`);
      if (overlap) { await run(`(() => { const c = document.querySelector('#master-page-bar [data-mp="overlap"]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`); await wait(500); }
      await focus();
    }
    await wait(300); await type(text); await key('Shift+Escape'); await wait(800); await focus();
    if (await run(`!!document.getElementById('master-page-bar')`)) throw new Error('바탕쪽 막대가 닫히지 않음');
  };
  const bookmark = async (name) => {
    await cmd('insert:bookmark', true);
    await run(`(() => { document.querySelector('.bm-name-input').value = ${JSON.stringify(name)};
      [...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('넣기')).click(); return true; })()`);
    await wait(400); await focus();
  };

  try {
    await win.loadURL(`${origin}/index.html`);

    // P1-01 문서 암호: 저장 흐름의 파일 선택기를 대역으로 바꿔 저장 바이트를 받는다(HWP만).
    await fx('P1-01', async () => {
      await begin('P1-01'); await type('암호 문서 본문');
      // 새 문서는 HWPX라 [문서 암호 설정]이 HWPX 열기/쓰기 암호 대화상자(C2)로 간다. HWP 암호를 보려고 HWP로 다시 연다.
      const hwp = (await bytes('exportHwp')).toString('base64');
      await host(`(async () => { const s = atob(${JSON.stringify(hwp)}); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
        await window.__hwpStudio.loadFile(b, 'P1-01.hwp', { skipUnsavedGuard: true }); })()`); await wait(1500); await focus();
      // 같은 파일에 다시 저장하면 앱이 같은 핸들의 createWritable을 다시 부르므로 쓰기마다 새로 모은다.
      await run(`window.__pw = []; window.showSaveFilePicker = async (o) => {
        return { kind: 'file', name: (o && o.suggestedName) || 'saved.hwp', queryPermission: async () => 'granted',
          requestPermission: async () => 'granted', isSameEntry: async () => false,
          createWritable: async () => { const c = []; return { write: async (d) => { c.push(d instanceof Blob ? d : new Blob([d])); },
            close: async () => { const b = new Uint8Array(await new Blob(c).arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); window.__pw.push(btoa(s)); },
            abort: async () => {} }; } }; }; true`);
      const passSave = (n, pw) => run(`(async () => { for (let i = 0; i < 60 && window.__pw.length < ${n}; i++) {
        const a = document.getElementById('hwp-save-password-input'), c = document.getElementById('hwp-save-password-confirmation');
        if (a && c && !a.value) { a.value = '${pw}'; c.value = '${pw}'; }
        document.querySelector('.dialog-btn-primary')?.click(); await new Promise((r) => setTimeout(r, 200)); }
        return window.__pw.length; })()`);
      const change = async (current, choice) => {
        host(`window.__hwpStudio.commands.execute('security:password-change', undefined, { allowDialog: true })`).catch(() => {}); await wait(500);
        const err = await run(`(async () => { document.querySelector('input[name="pw-current"]').value = '${current}';
          document.querySelector('input[name="pw-choice"][value="${choice}"]').click(); document.querySelector('.dialog-btn-primary').click();
          await new Promise((r) => setTimeout(r, 300)); return document.querySelector('input[name="pw-current"]') ? (document.querySelector('[data-role="error"]')?.textContent || '대화상자 남음') : ''; })()`);
        if (err) throw new Error(`암호 ${choice} 실패: ${err}`);
      };
      // 저장한 바이트를 앱에서 다시 열어 암호를 묻는지·맞는 암호로 열리는지 본다.
      const reopen = async (b64, pw) => {
        host(`(async () => { const s = atob(${JSON.stringify(b64)}); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
          await window.__hwpStudio.loadFile(b, 'pw.hwp', { skipUnsavedGuard: true }); })()`).catch(() => {});
        await wait(1500);
        const asked = await run(`(async () => { const a = document.getElementById('hwp-password-input'); if (!a) return false;
          a.value = ${JSON.stringify(pw ?? '')}; document.querySelector('.dialog-btn-primary').click(); await new Promise((r) => setTimeout(r, 1500)); return true; })()`);
        const body = (await bytes('exportHwpx')).length > 0 ? execFileSync('unzip', ['-p', await (async () => { const f = path.join(os.tmpdir(), `fx-${process.pid}.hwpx`); fs.writeFileSync(f, await bytes('exportHwpx')); return f; })(), 'Contents/section0.xml']).toString() : '';
        return `${asked}:${body.includes('암호 문서 본문')}`;
      };
      host(`window.__hwpStudio.commands.execute('security:password-set', undefined, { allowDialog: true })`).catch(() => {}); await wait(500);
      if (await passSave(1, 'fxpassA1') < 1) throw new Error('설정 저장 안 됨');
      await change('fxpassA1', 'change');
      if (await passSave(2, 'fxpassB2') < 2) throw new Error('변경 저장 안 됨');
      await change('fxpassB2', 'remove');
      if (await passSave(3, '') < 3) throw new Error('해제 저장 안 됨');
      const saved = await run('window.__pw');
      const files = [['a-set', 'fxpassA1', false], ['b-changed', 'fxpassB2', false], ['c-removed', null, true]];
      files.forEach(([name, pw, open], i) => {
        const file = `P1-01${name}.hwp`;
        fs.writeFileSync(path.join(outDir, file), Buffer.from(saved[i], 'base64'));
        manifest.fixtures.push({ id: `P1-01${name[0]}`, file, password: pw,
          expect: { open, pages: 1, textIncludes: ['FX-P1-01-BEGIN', '암호 문서 본문'], textExcludes: [], ctrlIds: [], pdfPageMarkers: {} },
          manual: pw ? [`한글에서 열 때 암호 ${pw}로 열리고 다른 암호(${i === 0 ? 'fxpassB2' : 'fxpassA1'})는 거부된다`] : [] });
      });
      const checks = [await reopen(saved[0], 'fxpassA1'), await reopen(saved[1], 'fxpassB2'), await reopen(saved[2], null)];
      if (checks.join() !== 'true:true,true:true,false:true') throw new Error(`다시 열기 확인 실패(물음:본문): ${checks.join()}`);
    });

    // P1-02 바탕쪽 마지막 쪽·임의 쪽·겹치게 하기(4쪽).
    await fx('P1-02a', async () => {
      await begin('P1-02a'); await fourPages();
      await masterPage(0, 'MP-ALL'); await masterPage(3, 'MP-LAST');
      await save('P1-02a', 'master-last', { pdfPageMarkers: { 1: ['MP-ALL'], 2: ['MP-ALL'], 3: ['MP-ALL'], 4: ['MP-LAST'] },
        manual: ['[쪽-바탕쪽]에 양쪽·마지막 쪽 바탕쪽이 있다'] });
    });
    await fx('P1-02b', async () => {
      await begin('P1-02b'); await fourPages();
      await masterPage(0, 'MP-ALL'); await masterPage(4, 'MP-P3', { page: 3 });
      await save('P1-02b', 'master-optional', { pdfPageMarkers: { 3: ['MP-P3'] },
        manual: ['3쪽에만 MP-P3가 보인다'] });
    });
    await fx('P1-02c', async () => {
      await begin('P1-02c'); await fourPages();
      await masterPage(0, 'MP-ALL'); await masterPage(3, 'MP-OVER', { overlap: true });
      await save('P1-02c', 'master-overlap', { formats: ['hwpx'], pdfPageMarkers: { 4: ['MP-ALL', 'MP-OVER'] },
        manual: ['4쪽에 MP-ALL과 MP-OVER가 함께 보인다'] });
    });
    // P1-03 홀수·짝수 바탕쪽.
    await fx('P1-03', async () => {
      await begin('P1-03'); await fourPages();
      await masterPage(2, 'MP-ODD'); await masterPage(1, 'MP-EVEN');
      await save('P1-03', 'master-odd-even', { pdfPageMarkers: { 1: ['MP-ODD'], 2: ['MP-EVEN'], 3: ['MP-ODD'], 4: ['MP-EVEN'] } });
    });

    // P1-04 줄 번호(HWPX만). restartType은 한글 2022 실측으로 1=쪽마다·2=구역마다·3=이어서(2026-10-24).
    // a 쪽마다, c 이어서, d 이어서+건너뜀 문단(2쪽 각 2줄), e 구역마다(구역 나누기로 둘째 구역 2줄).
    // 줄 번호를 먼저 켜고 쓰므로 e의 새 구역도 같은 설정을 이어받는다.
    const lineManual = { 1: '2쪽 첫 줄 번호가 1이다(쪽마다)', 3: '2쪽 첫 줄 번호가 앞 쪽 다음 번호다(이어서)', 2: '둘째 구역 첫 줄 번호가 1이다(구역마다)' };
    const lineDoc = async (id, restart, skip, section = false) => {
      await begin(id);
      await cmd('page:line-number-toggle');
      await cmd('page:line-number-settings', true);
      await confirm(`document.querySelector('input[name="ln-restart"][value="${restart}"]').click()`);
      await type('줄 하나'); await key('Enter'); await type('줄 둘');
      if (section) { await key('Alt+Shift+Enter'); await wait(500); } else await pageBreak();
      await type('줄 셋'); await key('Enter'); await type('줄 넷');
      if (skip) { await key('ArrowUp'); await cmd('page:line-number-skip'); }
      await save(id, `line-number-${restart}${skip ? '-skip' : ''}${section ? '-section' : ''}`, { formats: ['hwpx'], text: ['줄 하나', '줄 넷'],
        manual: [lineManual[restart], ...(skip ? ["'줄 셋' 문단은 번호가 없고 다음 줄이 그 번호를 이어받지 않는다"] : []), '[쪽-줄 번호] 대화상자 방식·시작 번호가 같다'] });
    };
    await fx('P1-04a', () => lineDoc('P1-04a', 1, false));
    await fx('P1-04c', () => lineDoc('P1-04c', 3, false));
    await fx('P1-04d', () => lineDoc('P1-04d', 3, true));
    await fx('P1-04e', () => lineDoc('P1-04e', 2, false, true));

    // P1-05 책갈피와 그 책갈피로 가는 링크, 웹 주소 링크.
    await fx('P1-05', async () => {
      await begin('P1-05'); await type('가기'); await key('Enter'); await type('웹링크'); await key('Enter'); await type('목적지');
      await key('Home'); await bookmark('FXBM');
      await key('ArrowUp'); await key('ArrowUp'); await key('Home'); await key('Shift+End');
      await cmd('insert:hyperlink', true);
      await confirm(`const s = document.querySelector('select[name="hyperlink-bookmark"]'); s.value = 'FXBM'; s.dispatchEvent(new Event('change'))`);
      await key('ArrowDown'); await key('Home'); await key('Shift+End');
      await cmd('insert:hyperlink', true);
      await confirm(`const u = document.getElementById('hyperlink-uri'); u.value = 'https://example.com/fx'; u.dispatchEvent(new Event('input'))`);
      await save('P1-05', 'link-bookmark', { text: ['가기', '목적지'], ctrlIds: ['bokm', '%hlk'],
        manual: ["'가기' 링크가 책갈피 FXBM으로 이동", "'웹링크' 주소가 https://example.com/fx"] });
    });

    // P1-06 차례·상호 참조·찾아보기.
    await fx('P1-06a', async () => {
      await begin('P1-06a'); await type('첫 제목'); await key('Meta+k'); await key('t'); await wait(300);
      await key('Enter'); await type('둘째 제목'); await key('Meta+k'); await key('t'); await wait(300);
      await key('Meta+PageUp'); await key('End');
      await cmd('tool:toc-make', true); await confirm();
      await save('P1-06a', 'toc', { text: ['첫 제목', '둘째 제목'], manual: ['차례 글자가 편집기와 같고, [모든 차례 새로 고침] 뒤에도 같다', '쪽 번호가 본문 오른쪽 끝에 있다', '새로 고친 뒤 [차례 끝] 아래 간격이 그대로다'] });
    });
    await fx('P1-06b', async () => {
      await begin('P1-06b'); await type('쪽 '); await pageBreak(); await type('참조 대상'); await key('Home'); await bookmark('FXREF');
      await key('Meta+PageUp'); await key('ArrowDown'); await key('End');
      await key('Meta+k'); await key('r'); await wait(500);
      await confirm(`const k = document.querySelector('select[name="xref-kind"]'); k.value = '6'; k.dispatchEvent(new Event('change'));
        document.querySelector('select[name="xref-content"]').value = '0'`);
      await save('P1-06b', 'cross-ref', { text: ['참조 대상'], manual: ['상호 참조가 2(책갈피 쪽)로 보이고 새로 고친 뒤에도 같다'] });
    });
    await fx('P1-06c', async () => {
      await begin('P1-06c'); await type('사과'); await key('Meta+k'); await key('i'); await wait(400); await confirm();
      await type(' 배'); await key('Enter'); await cmd('tool:index-make'); await focus();
      await save('P1-06c', 'index', { text: ['사과'], ctrlIds: ['idxm'], manual: ['찾아보기에 사과가 쪽 번호와 함께 있고 [찾아보기 새로 만들기] 뒤에도 같다'] });
    });

    // P1-07 날짜 코드·쪽 번호·구역 나누기·다단 설정 나누기.
    await fx('P1-07', async () => {
      await begin('P1-07'); await type('날짜 '); await key('Meta+k'); await key('c'); await wait(500);
      await key('Enter'); await key('Meta+n'); await key('p'); await wait(400);
      await confirm(`document.querySelector('select[name="page-number-position"]').value = '5'`);
      await type('첫 구역'); await key('Alt+Shift+Enter'); await type('둘째 구역 앞'); await key('Enter'); await type('둘째 구역 뒤');
      await key('Home'); await key('Meta+Alt+Enter'); await cmd('page:col-2'); await focus();
      await save('P1-07', 'fields-sections', { text: ['첫 구역', '둘째 구역 앞', '둘째 구역 뒤'], ctrlIds: ['secd'],
        manual: ['날짜 코드가 만든 날짜로 보인다', '쪽 번호가 아래 가운데', '둘째 구역이 새 쪽에서 시작', "'둘째 구역 뒤' 구간이 2단"] });
    });

    // P1-08 각주→미주, 숨은 설명, 글자 겹치기.
    await fx('P1-08a', async () => {
      await begin('P1-08a'); await type('각주 하나');
      for (const t of ['주1', '주2']) { await cmd('insert:footnote'); await type(t); await cmd('insert:note-close'); await focus(); await type(' 다음'); }
      await key('Enter'); await type('미주 하나'); await cmd('insert:endnote'); await type('미1'); await cmd('insert:note-close'); await focus();
      await cmd('insert:note-convert', true);
      await confirm(`document.querySelector('input[name="note-convert-mode"][value="swap"]').click()`);
      await save('P1-08a', 'notes-swap', { text: ['각주 하나', '미주 하나'], ctrlIds: ['fn', 'en'], manual: ['미주 2개(주1·주2)와 각주 1개(미1)가 번호대로 있다'] });
    });
    // P1-08d 각주 없는 미주: 한글 2022는 각주가 있는 쪽에서만 미주를 다음 쪽으로 넘긴다는 편집기 규칙(2026-10-23) 확인.
    await fx('P1-08d', async () => {
      await begin('P1-08d'); await type('미주만 있음');
      await cmd('insert:endnote'); await type('FXEN1'); await cmd('insert:note-close'); await focus();
      await save('P1-08d', 'endnote-only', { text: ['미주만 있음'], ctrlIds: ['en'], pdfPageMarkers: { 1: ['FXEN1'] },
        manual: ['미주 FXEN1이 본문과 같은 1쪽에 있다'] });
    });
    await fx('P1-08b', async () => {
      await begin('P1-08b'); await type('숨은 설명 앞'); await cmd('insert:hidden-comment', true);
      await confirm(`document.querySelector('textarea[name="hidden-comment-text"]').value = '숨은 내용 FX'`);
      await type(' 뒤');
      await save('P1-08b', 'hidden-comment', { text: ['숨은 설명 앞'], ctrlIds: ['tcmt'], manual: ["화면·PDF에 '숨은 내용 FX'가 없고 [보기-조판 부호]로 숨은 설명이 보인다"] });
    });
    await fx('P1-08c', async () => {
      await begin('P1-08c'); await type('겹치기 ');
      for (const [chars, shape] of [['1', '1'], ['A', '3']]) {
        await cmd('insert:char-overlap', true);
        await confirm(`document.querySelector('input[name="char-overlap-chars"]').value = '${chars}';
          document.querySelector('select[name="char-overlap-shape"]').value = '${shape}'`);
        await type(' ');
      }
      await save('P1-08c', 'char-overlap', { ctrlIds: ['tcps'], manual: ['원 안 1, 사각형 안 A가 보인다'] });
    });

    // P1-09 덧말.
    await fx('P1-09', async () => {
      await begin('P1-09'); await type('가한글나'); await key('ArrowLeft'); await key('Shift+ArrowLeft'); await key('Shift+ArrowLeft');
      await cmd('insert:ruby', true);
      await confirm(`document.querySelector('input[name="ruby-text"]').value = '덧말'`);
      await save('P1-09', 'ruby', { text: ['한글'], ctrlIds: ['tdut'], manual: ["'한글' 위에 '덧말'"] });
    });

    // P1-10 첫 글자 장식 2줄·3줄.
    for (const [suffix, style] of [['a', 'DoubleLine'], ['b', 'TripleLine']]) {
      await fx(`P1-10${suffix}`, async () => {
        await begin(`P1-10${suffix}`); await type('가' + '나다라마바사아자차카 '.repeat(12)); await key('Home');
        await cmd('format:drop-cap', true);
        await confirm(`document.querySelector('input[name="drop-cap-style"][value="${style}"]').click()`);
        await save(`P1-10${suffix}`, `drop-cap-${style}`, { ctrlIds: ['gso'],
          manual: [`[서식-문단 첫 글자 장식]이 ${suffix === 'a' ? '2줄' : '3줄'}로 보인다`, '본문이 장식 글자를 피해 흐른다'] });
      });
    }

    // P1-11 메모.
    await fx('P1-11', async () => {
      await begin('P1-11'); await type('메모 자리');
      await cmd('insert:memo-here', true);
      await studio().executeJavaScript(`(() => { const a = document.querySelector('.memo-card textarea'); a.value = '메모 FX';
        a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return true; })()`);
      await wait(600);
      // 한글 GetTextFile은 메모 시작 자리에 줄바꿈을 넣는다(한글이 만든 B8도 같음, 검증 문서 5.5).
      await save('P1-11', 'memo', { text: ['메모 ', '자리'], manual: ["메모 창에 '메모 FX'", '본문 끝에 빈 문단이 없다(HWP)'] });
    });

    // P1-12 쪽 지우기·쪽 붙이기·문서 끼워 넣기·메일 머지 결과.
    await fx('P1-12a', async () => {
      await begin('P1-12a'); await type('쪽A'); await pageBreak(); await type('쪽B'); await pageBreak(); await type('쪽C');
      await key('Meta+PageUp'); await key('Alt+PageDown'); await wait(300); await cmd('page:delete-page'); await focus();
      await save('P1-12a', 'delete-page', { formats: ['hwpx'], text: ['쪽A', '쪽C'] });
    });
    await fx('P1-12b', async () => {
      await begin('P1-12b'); await type('쪽A'); await pageBreak(); await type('쪽B'); await pageBreak(); await type('쪽C');
      await key('Meta+PageUp'); await cmd('page:copy-page'); await focus(); await key('Alt+PageDown'); await wait(300);
      await cmd('page:paste-page'); await focus();
      await save('P1-12b', 'paste-page', { formats: ['hwpx'], text: ['쪽A', '쪽B', '쪽A', '쪽C'] });
    });
    await fx('P1-12c', async () => {
      await begin('P1-12c-in'); await type('끼울 글');
      await host(`(async () => { window.__insertBytes = await window.__hwpStudio.exportHwpx(); return true; })()`);
      await begin('P1-12c'); await type('원래 글'); await key('Home');
      await host(`window.__hwpStudio.commands.execute('insert:insert-file', { bytes: window.__insertBytes })`); await wait(800); await focus();
      await save('P1-12c', 'insert-file', { formats: ['hwpx'], text: ['끼울 글', '원래 글'] });
    });
    await fx('P1-12d', async () => {
      await begin('P1-12d'); await type('귀하 ');
      await key('Meta+k'); await key('m'); await wait(400);
      await confirm(`document.querySelector('#dlg-mail-merge-field').value = '이름'`);
      await host(`window.__hwpStudio.commands.execute('tool:mail-merge', { bytes: new TextEncoder().encode('이름\\n홍길동\\n김철수\\n'), fileName: 'a.csv' })`);
      await wait(800);
      await run(`(() => { [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '저장 안 함')?.click(); return true; })()`);
      await wait(1500);
      await save('P1-12d', 'mail-merge-result', { formats: ['hwpx'], text: ['귀하 홍길동', '귀하 김철수'] });
    });

    // P2-01 문서 요약, P2-02 글꼴 바꾸기.
    await fx('P2-01', async () => {
      await begin('P2-01'); await type('요약 본문');
      await key('Meta+q'); await key('i'); await wait(500);
      await run(`(() => { const d = [...document.querySelectorAll('.dialog-wrap')].pop();
        for (const [k, v] of [['title', 'FX 제목'], ['subject', 'FX 주제'], ['author', 'FX 지은이'], ['keywords', 'FX 키워드'], ['comments', 'FX 설명']]) {
          const f = d.querySelector('.document-info-summary-' + k); if (f) { f.value = v; f.dispatchEvent(new Event('input')); } }
        d.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(800); await focus();
      await save('P2-01', 'summary', { manual: ['[파일-문서 정보-문서 요약]: 제목 FX 제목·주제 FX 주제·지은이 FX 지은이·키워드 FX 키워드·설명 FX 설명'] });
    });
    await fx('P2-02', async () => {
      await begin('P2-02'); await type('글꼴 바꿀 글');
      await key('Meta+q'); await key('i'); await wait(500);
      const from = await run(`(() => { const d = [...document.querySelectorAll('.dialog-wrap')].pop(); const r = d.querySelector('[data-font]');
        r.click(); d.querySelector('.document-info-font-target').value = '맑은 고딕'; d.querySelector('.dialog-btn-primary').click(); return r.dataset.font; })()`);
      await wait(800); await focus();
      await save('P2-02', 'font-replace', { manual: [`글꼴 정보에 '${from}' 대신 '맑은 고딕', 본문 글꼴이 맑은 고딕`] });
    });

    // P2-03 표마당·표 뒤집기(표는 makeTable 대신 문자열을 표로 바꿔 만든다).
    const tableFrom = async (rows) => {
      for (const [i, r] of rows.entries()) { if (i) await key('Enter'); await type(r); }
      for (let i = 1; i < rows.length; i++) await key('Shift+ArrowUp');
      await key('Shift+Home');
      await cmd('table:text-to-table', true); await confirm(`document.querySelector('input[name="table-text-mode"][value="comma"]').click()`);
    };
    await fx('P2-03a', async () => {
      await begin('P2-03a'); await tableFrom(['가,나,다', '라,마,바', '사,아,자']);
      await key('Escape'); await cmd('table:style-gallery', true);
      await confirm(`const list = document.querySelector('.table-style-list');
        list.value = [...list.options].find(o => o.text === '수평 무늬 - 파랑').value; list.dispatchEvent(new Event('change'))`);
      await save('P2-03a', 'table-style', { ctrlIds: ['tbl'], manual: ['제목 줄 배경이 파랑 계열(#B8CCE4)'] });
    });
    await fx('P2-03b', async () => {
      await begin('P2-03b'); await tableFrom(['a,b,c', 'd,e,f']);
      await key('Escape'); await wait(300); await key('t'); await wait(400);
      await confirm(`document.querySelector('input[name="char-convert-mode"][value="5"]').click()`);
      await save('P2-03b', 'table-flip', { ctrlIds: ['tbl'], manual: ['3×2 표: d,a / e,b / f,c'] });
    });

    // P2-04 문단 번호 새 번호로 시작(Alt+Shift+Insert)·개요 번호 모양(Ctrl+K,O '1. 1.1 1.1.1', 문서 전체).
    await fx('P2-04a', async () => {
      await begin('P2-04a'); await cmd('format:toggle-numbering'); await focus();
      for (const [i, s] of ['번호 하나', '번호 둘', '번호 셋', '번호 넷'].entries()) { if (i) await key('Enter'); await type(s); }
      await key('ArrowUp'); await key('Alt+Shift+Insert'); await wait(400);
      await save('P2-04a', 'numbering-restart', { text: ['번호 하나', '번호 넷'], manual: ['편집기 화면은 1·2·1·2(셋째 문단에서 새 번호로 시작)이나 저장에 재시작이 빠지는 결함이 있어 한글은 1·2·3·4로 보일 것(검증 문서 5.13). 한글 표시 번호를 기록'] });
    });
    await fx('P2-04b', async () => {
      await begin('P2-04b');
      for (const [i, [s, k]] of [['개요 가', '3'], ['개요 나', '4'], ['개요 다', '3']].entries()) { if (i) await key('Enter'); await type(s); await key(`Meta+${k}`); }
      await key('Meta+k'); await key('o'); await wait(400);
      await confirm(`const s = document.querySelector('select[name="outline-preset"]'); s.value = String(s.options.length - 1);
        document.querySelector('select[name="outline-scope"]').value = 'all'`);
      await save('P2-04b', 'outline-shape', { text: ['개요 가', '개요 다'], manual: ["개요 번호가 '1. 개요 가 / 1.1. 개요 나 / 2. 개요 다'(편집기 화면과 같은 모양), [서식-개요 번호 모양]이 '1. 1.1 1.1.1'"] });
    });

    // P2-05 스타일마당(개요 1 문단에 프레젠테이션 1)·문서마당(회의록 양식, 이름 없는 새 문서).
    await fx('P2-05a', async () => {
      await begin('P2-05a'); await type('스타일 제목'); await key('Meta+3'); await wait(400);
      await cmd('format:style-gallery', true);
      await confirm(`const s = document.querySelector('select[aria-label="스타일마당 목록"]'); s.value = '5'; s.dispatchEvent(new Event('change'))`);
      await save('P2-05a', 'style-gallery', { text: ['스타일 제목'], manual: ["[서식-스타일]에서 '개요 1' 글자 크기 28pt, '스타일 제목' 문단이 그 크기로 보인다"] });
    });
    await fx('P2-05b', async () => {
      // 문서마당은 새 문서로 열리므로 표지 글자는 양식을 연 뒤 맨 앞에 넣는다(begin은 표지를 먼저 쳐서 쓰지 않음).
      await host(`(async () => { for (let i = 0; i < 120 && !window.__hwpStudio; i++) await new Promise((r) => setTimeout(r, 500));
        await window.__hwpStudio.newDocument({ skipUnsavedGuard: true }); })()`); await wait(1500); await focus();
      await key('Meta+Alt+n'); await wait(600);
      await run(`document.querySelector('.dialog-btn-primary').click(), true`); await wait(1800); await focus();
      await key('Meta+ArrowUp'); await type('FX-P2-05b-BEGIN'); await key('Enter');
      await save('P2-05b', 'doc-template', { text: ['회 의 록', '회의명'], ctrlIds: ['tbl'], manual: ['회의록 양식 표(회의명·일시 칸)가 깨지지 않고 편집기 화면과 같다'] });
    });

    // P2-06 단 방향: 2단, 두 쪽에 단 나누기로 '단1'~'단4'.
    for (const [id, dir, name, order] of [['P2-06a', '0', 'left', '1쪽 단1 왼쪽·단2 오른쪽, 2쪽도 같음'],
      ['P2-06b', '1', 'right', '1쪽 단1 오른쪽·단2 왼쪽, 2쪽도 같음'], ['P2-06c', '2', 'mirror', '맞쪽: 1쪽과 2쪽의 단 순서가 서로 반대']]) {
      await fx(id, async () => {
        await begin(id); await cmd('page:col-2'); await focus();
        await cmd('page:col-settings', true);
        await confirm(`document.querySelector('select.column-direction').value = '${dir}'`);
        await key('End'); await key('Enter');
        for (const [i, s] of ['단1', '단2', '단3', '단4'].entries()) { if (i === 2) await pageBreak(); else if (i) { await cmd('page:column-break'); await focus(); } await type(s); }
        await save(id, `column-direction-${name}`, { text: ['단1', '단4'], manual: [`단 순서: ${order}. [쪽-단-다단 설정] 단 방향이 같은 값`] });
      });
    }

    // P2-07 공공누리 문장.
    await fx('P2-07', async () => {
      await begin('P2-07'); await cmd('insert:kogl', true);
      await confirm(`document.querySelector('input[name="kogl-commercial"][value="0"]').click()`);
      await save('P2-07', 'kogl', { formats: ['hwpx'], text: ['출처표시-상업적이용금지'] });
    });

    // P1-13 문단 띠(Ctrl+N,L): 문단 폭 100%·높이 300 사각형.
    await fx('P1-13', async () => {
      await begin('P1-13'); await type('띠 위 문단'); await key('Meta+n'); await key('l'); await wait(500);
      await need(/<hp:rect\b[\s\S]*?<hp:sz width="10000" widthRelTo="PARA"[^>]*height="300"/, '문단 띠 사각형');
      await save('P1-13', 'para-band', { text: ['띠 위 문단'], ctrlIds: ['gso'],
        manual: ['문단 띠 사각형이 편집기 화면과 같은 자리에 있고 [개체 속성] 너비가 문단 기준 100%, 높이 약 1.06mm'] });
    });
    // P1-14 차례 숨기기(Ctrl+K,S): 숨긴 제목은 차례 항목에서 빠진다(check.cjs 차례 단계와 같은 조작).
    await fx('P1-14', async () => {
      await begin('P1-14'); await type('보일 제목'); await key('Meta+k'); await key('t'); await wait(300);
      await key('Enter'); await type('숨긴 제목'); await key('Meta+k'); await key('t'); await wait(300); await key('Meta+k'); await key('s'); await wait(300);
      await key('Meta+PageUp'); await key('End');
      await cmd('tool:toc-make', true); await confirm();
      const x = await need(/<hp:titleMark ignore="0"\/>/, '차례 숨김 표시');
      if ((x.match(/보일 제목/g) || []).length !== 2 || (x.match(/숨긴 제목/g) || []).length !== 1) throw new Error('차례 항목이 다름');
      await save('P1-14', 'toc-hide', { text: ['보일 제목', '숨긴 제목'],
        manual: ["차례에 '보일 제목'만 있고 '숨긴 제목'은 없다([모든 차례 새로 고침] 뒤에도 같다)", "[보기-조판 부호]에서 '숨긴 제목' 문단에 차례 숨김 표시"] });
    });
    // P1-15 파일 이름 넣기: `%pat` 필드, 명령 $F(파일 이름만).
    await fx('P1-15', async () => {
      await begin('P1-15'); await type('파일 이름: ');
      await cmd('insert:file-name'); await focus(); await type(' 끝 표식');
      await need(/<hp:fieldBegin[^>]*type="PATH"[\s\S]*?name="Command">\$F<[\s\S]*?<hp:fieldEnd[\s\S]*?끝 표식/, '파일 이름 필드');
      await save('P1-15', 'file-name', { text: ['파일 이름:', '끝 표식'], ctrlIds: ['%pat'],
        manual: ['필드가 연 파일 이름(P1-15-file-name.hwpx 또는 .hwp)으로 보이거나 [필드 고치기]·새로 고침 뒤 그렇게 바뀐다', "'끝 표식'은 필드 밖"] });
    });
    // P1-16 감추기(Ctrl+N,S): 1쪽에서 머리말·꼬리말·쪽 번호 감추기, 쪽 번호는 아래 가운데.
    await fx('P1-16', async () => {
      await begin('P1-16'); await type('감춘 쪽');
      await key('Meta+n'); await key('p'); await wait(400);
      await confirm(`document.querySelector('select[name="page-number-position"]').value = '5'`);
      await key('Meta+n'); await key('s'); await wait(400);
      await confirm(`const b = [...document.querySelectorAll('input[name^="page-hide-"]')]; if (b.length !== 6) throw new Error('감추기 대화상자 없음');
        b.forEach((x, i) => { x.checked = '110001'[i] === '1'; })`);
      await pageBreak(); await type('보이는 쪽');
      await need(/<hp:pageHiding hideHeader="1" hideFooter="1" hideMasterPage="0" hideBorder="0" hideFill="0" hidePageNum="1"/, '감추기');
      await save('P1-16', 'page-hiding', { text: ['감춘 쪽', '보이는 쪽'],
        manual: ['1쪽에 쪽 번호가 없고 2쪽 아래 가운데에 2', '[쪽-감추기]가 머리말·꼬리말·쪽 번호만 표시'] });
    });
    // P1-17 조판 부호 지우기(블록 없음 = 문서 전체): 표만 골라 지운 결과. 책갈피는 남는다.
    await fx('P1-17', async () => {
      await begin('P1-17'); await type('남는 글'); await key('Home'); await bookmark('FXKEEP'); await key('End'); await key('Enter');
      await tableFrom(['가,나', '다,라']); await key('Escape'); await key('Escape'); await key('Meta+PageUp');
      if (!/<hp:tbl\b/.test(await xmlOf())) throw new Error('표 없음');
      await cmd('edit:erase-code', true);
      const kinds = await run(`(() => { const b = [...document.querySelectorAll('input[name="erase-code-kind"]')];
        b.forEach((x) => { x.checked = x.value === 'table'; }); return b.map((x) => x.value).join(); })()`);
      if (!kinds) throw new Error(`조판 부호 지우기 대화상자 없음: ${await run(`document.getElementById('rhwp-toast-container')?.textContent ?? ''`)}`);
      await confirm();
      const x = await xmlOf();
      if (/<hp:tbl\b/.test(x) || !/남는 글/.test(x) || !/FXKEEP/.test(x)) throw new Error(`지우기 결과 다름(종류 ${kinds})`);
      await save('P1-17', 'erase-code', { text: ['남는 글'], ctrlIds: ['bokm'],
        manual: [`편집기 [조판 부호 지우기]에서 종류 ${kinds} 중 표만 지운 결과: 표가 없고 '남는 글'과 책갈피 FXKEEP가 남는다`,
          "한글에서 같은 원본(남는 글+책갈피, 2×2 표)에 표만 지우면 같은 결과"] });
    });
    // P1-19 상용구: 블록을 본문 상용구 'fxat'로 등록하고, 준말 뒤 상용구 넣기로 펼친다.
    await fx('P1-19', async () => {
      await begin('P1-19'); await type('상용구 본말 FX'); await key('Shift+Home');
      await cmd('insert:autotext');
      await confirm(`const d = [...document.querySelectorAll('.dialog-wrap')].pop(); d.querySelector('input:not([type])').value = 'fxat';
        d.querySelector('input[name="autotext-kind"][value="body"]').click()`);
      await key('End'); await key('Enter'); await type('fxat'); await cmd('insert:autotext'); await focus();
      const x = await xmlOf();
      if ((x.match(/상용구 본말 FX/g) || []).length !== 2 || /fxat/.test(x)) throw new Error('상용구 펼침 없음');
      await save('P1-19', 'autotext', { text: ['상용구 본말 FX'], manual: ["'상용구 본말 FX' 문단이 두 개(둘째는 본문 상용구로 넣은 것)이고 준말 fxat가 남지 않았다"] });
    });
    // P1-20 골라 붙이기: OS 클립보드 대신 navigator.clipboard.read를 대역으로 바꿔 HTML(서식 유지)·텍스트만을 붙인다.
    await fx('P1-20', async () => {
      await begin('P1-20');
      const paste = async (html, text, pick) => {
        await run(`(() => { const items = [{ types: ['text/html', 'text/plain'],
          getType: async (t) => new Blob([t === 'text/html' ? ${JSON.stringify(html)} : ${JSON.stringify(text)}], { type: t }) }];
          Object.defineProperty(navigator.clipboard, 'read', { configurable: true, value: async () => items }); return true; })()`);
        await cmd('edit:paste-special'); await wait(300);
        await confirm(`document.querySelector('input[name="paste-special-format"][value="${pick}"]').click()`);
      };
      await paste('<b>서식붙임</b> 보통', '서식붙임 보통', 'html'); await key('End'); await key('Enter');
      await paste('<b>글자만붙임</b>', '글자만붙임', 'text');
      const x = await xmlOf(), h = await xmlOf('header');
      const bold = (t) => { const id = x.match(new RegExp(`<hp:run charPrIDRef="(\\d+)"[^>]*>(?:<[^>]*>)*${t}`))?.[1];
        return id === undefined ? 'none' : /<hh:bold\b/.test(h.match(new RegExp(`<hh:charPr id="${id}"[\\s\\S]*?</hh:charPr>`))?.[0] ?? ''); };
      const b = `${bold('서식붙임')}:${bold('글자만붙임')}`;
      if (b !== 'true:false') throw new Error(`굵게(HTML:텍스트만) ${b}`);
      await save('P1-20', 'paste-special', { text: ['서식붙임 보통', '글자만붙임'],
        manual: ["'서식붙임'만 굵게(HTML 형식), '글자만붙임'은 보통 글자(텍스트만)", '한글 [편집-골라 붙이기]에서 같은 HTML을 텍스트만으로 붙이면 굵게가 없다'] });
    });
    // P1-21 개체 배치(⇧End 글 뒤로·⇧Home 글 앞으로): 글상자 둘을 그려 하나는 글 뒤로, 하나는 글 뒤로 뒤 다시 글 앞으로.
    await fx('P1-21', async () => {
      await begin('P1-21'); await type('본문 글 '.repeat(60));
      const box = async (dy) => {
        await cmd('insert:textbox'); await wait(300);
        await run(`(() => { const sc = document.querySelector('#scroll-content'); const b = sc.getBoundingClientRect();
          const x = b.left + b.width / 2 - 100, y = b.top + ${dy};
          sc.dispatchEvent(new MouseEvent('mousedown', { clientX: x, clientY: y, button: 0, bubbles: true }));
          sc.dispatchEvent(new MouseEvent('mousemove', { clientX: x + 150, clientY: y + 80, buttons: 1, bubbles: true }));
          document.dispatchEvent(new MouseEvent('mouseup', { clientX: x + 150, clientY: y + 80, button: 0, bubbles: true })); return true; })()`);
        await wait(800);
      };
      await box(150); await key('Shift+End'); await wait(300); await key('Escape'); await focus();
      await box(400); await key('Shift+End'); await wait(300); await key('Shift+Home'); await wait(300); await key('Escape'); await focus();
      // 위(먼저 그린) 글상자부터: 글자 위치 순서는 그린 순서와 다를 수 있어 세로 위치로 맞춘다.
      const w = [...(await xmlOf()).matchAll(/textWrap="([A-Z_]*)"[\s\S]*?vertOffset="(\d+)"/g)].sort((p, q) => p[2] - q[2]).map((m) => `${m[1]}@${m[2]}`).join();
      if (!/^BEHIND_TEXT@\d+,IN_FRONT_OF_TEXT@\d+$/.test(w)) throw new Error(`배치(위→아래) ${w}`);
      await save('P1-21', 'object-wrap', { text: ['본문 글'], ctrlIds: ['gso'],
        manual: ['위 글상자는 [개체 속성-본문과의 배치] 글 뒤로, 아래 글상자는 글 앞으로', '본문 글이 두 글상자 자리를 피하지 않고 흐른다'] });
    });
    // P1-22 글자처럼 취급한 개체 Backspace 삭제: 수식 둘 중 뒤 수식을 지운다.
    await fx('P1-22', async () => {
      await begin('P1-22'); await type('수식 하나 ');
      const eq = async () => { await cmd('insert:equation', true); await wait(200); await key('Escape'); await focus(); await key('End'); };
      await eq(); await type(' 사이 '); await eq(); await type(' 끝');
      await key('ArrowLeft'); await key('ArrowLeft'); await key('Backspace'); await wait(300);
      const x = await xmlOf();
      if ((x.match(/<hp:equation\b/g) || []).length !== 1 || !/사이/.test(x) || !/ 끝/.test(x)) throw new Error('수식 삭제 결과 다름');
      await save('P1-22', 'inline-object-delete', { text: ['수식 하나', '사이'],
        manual: ["수식이 하나('수식 하나'와 '사이' 사이)만 있고 '사이' 뒤 수식은 지워졌다"] });
    });

    // P2-08 무늬 없음(-1): 글자 모양 음영 면색·쪽 배경 면색을 무늬 없음으로 넣는다.
    await fx('P2-08', async () => {
      await begin('P2-08'); await type('면색 글자'); await key('Shift+Home');
      await cmd('format:char-shape', true);
      await run(`(() => { const d = [...document.querySelectorAll('.cs-dialog')].pop();
        const f = [...d.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'solid'));
        f.value = 'solid'; f.dispatchEvent(new Event('change', { bubbles: true })); f.nextElementSibling.value = '#ffd700';
        d.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(600); await focus(); await key('End');
      await cmd('page:page-border', true);
      await run(`(() => { const d = [...document.querySelectorAll('.dialog-wrap')].pop(); d.querySelector('input[name="page-border-bg"][value="solid"]').click();
        const s = [...d.querySelectorAll('select')].find((x) => [...x.options].some((o) => o.text === '무늬 없음'));
        s.parentElement.querySelector('input[type=color]').value = '#e0f0ff'; d.querySelector('.dialog-btn-primary').click(); return true; })()`);
      await wait(600); await focus();
      const h = await xmlOf('header');
      for (const c of ['FFD700', 'E0F0FF']) {
        const fill = h.match(new RegExp(`<hc:winBrush faceColor="#${c}"[^>]*>`, 'i'))?.[0];
        if (!fill || /hatchStyle/.test(fill)) throw new Error(`${c} 면색 ${fill ?? '없음'}`);
      }
      await save('P2-08', 'pattern-none', { text: ['면색 글자'],
        manual: ["'면색 글자' 음영이 노랑(#FFD700) 단색이고 [글자 모양-테두리/배경] 무늬 모양이 없음", '쪽 배경이 하늘색(#E0F0FF) 단색이고 [쪽 테두리/배경-배경] 무늬가 없음'] });
    });

    // P3 동작 대조 원본: 한글 2022에서 같은 조작을 하고 편집기 결과와 비교한다(수동).
    const p3 = async (id, name, lines, manual) => fx(id, async () => {
      await begin(id); for (const [i, l] of lines.entries()) { if (i) await key('Enter'); await type(l); }
      await save(id, name, { formats: ['hwpx'], manual });
    });
    await p3('P3-01', 'spelling', ['부억에서 할께요. 됬다고 했읍니다.', '깨끗히 씻을수 있다. 몇가지 일이 있을꺼야.', '경쟁율이 높고 할인률은 낮다.. 그래서,, 설겆이를 했다.',
      '먹을려고 왔는데 웃어른께 인사하는것이 먼저다.', '두개의 사과 를 샀다. 안되서 되요.'],
      ['한글 [도구-맞춤법]과 편집기 F8의 지적 낱말·대치어를 표로 비교(차이 각 5개 이하 합격)']);
    await p3('P3-02', 'romanize', ['종로 신라 독립문', '홍길동'], ['[입력-로마자로 바꾸기] 일반(1줄)·이름(2줄) 결과를 편집기와 비교']);
    await p3('P3-03', 'hanja', ['국가 대한'], ['F9 첫 후보·Alt+F9 결과를 편집기와 비교']);
    await p3('P3-04', 'chinese', ['汉语 发展 한글 abc'], ['Alt+Shift+F9 번체 결과를 편집기와 비교']);
    await p3('P3-05', 'char-convert', ['hello world ひらがな'], ['[편집-글자 바꾸기] 대문자·전각·가타카나 결과를 편집기와 비교']);
    await p3('P3-08', 'vertical-punct', ['3.5 1,000 don\'t 가.나,\'다\''], ['이 글을 표 셀에 넣어 세로쓰기로 바꾸고 영숫자 사이 기호가 바뀌는지 기록']);
    await p3('P3-09', 'braille', ['가나다 1,000원'], ['[파일-점자로 바꾸기] 결과를 편집기 점자와 비교']);

    // P3-06 쉬운 계산식·표 자동 채우기·정렬: 편집기 결과 문서. 한글에서 같은 원본·조작을 되풀이해 비교한다(입력은 check.cjs와 같음).
    const makeTable = async (rows, cols) => {
      await key('Meta+n'); await key('t');
      await run(`(() => { const cell = [...document.querySelectorAll('[data-row="${rows - 1}"][data-col="${cols - 1}"]')].pop();
        const b = cell.getBoundingClientRect(), grid = cell.parentElement;
        grid.dispatchEvent(new MouseEvent('mousemove', { clientX: b.x + 3, clientY: b.y + 3, bubbles: true }));
        grid.dispatchEvent(new MouseEvent('click', { clientX: b.x + 3, clientY: b.y + 3, bubbles: true })); return true; })()`);
      await wait(800); await focus();
    };
    await fx('P3-06a', async () => {
      await begin('P3-06a'); await makeTable(3, 3);
      await type('2'); await key('Tab'); await type('3'); await key('Tab'); await key('Meta+Shift+h'); await key('Tab');
      await type('4'); await key('Tab'); await type('6'); await key('Tab'); await key('Meta+Shift+k'); await key('Tab');
      await key('Meta+Shift+v'); await key('Tab'); await key('Meta+Shift+b'); await key('Tab'); await key('Meta+Shift+n'); await wait(500);
      const c = await cells();
      if (JSON.stringify(c.map((t) => Number.parseFloat(t.replace(/,/g, '')))) !== '[2,3,5,4,6,24,6,4.5,120]') throw new Error(`계산 ${c.join()}`);
      await save('P3-06a', 'easy-calc', { text: c, ctrlIds: ['tbl'],
        manual: [`편집기 결과 3×3 표: ${c.join(',')}`, '한글: 빈 3×3 표에 2,3 / 4,6을 넣고 1행 3열 가로 합(Ctrl+Shift+H), 2행 3열 가로 곱(Ctrl+Shift+K), 3행 1열 세로 합(Ctrl+Shift+V), 3행 2열 세로 평균(Ctrl+Shift+B), 3행 3열 세로 곱(Ctrl+Shift+N) 결과·표시 형식을 비교'] });
    });
    await fx('P3-06b', async () => {
      await begin('P3-06b'); await makeTable(2, 5);
      await type('1'); await key('Tab'); await type('2'); await key('Shift+Tab');
      await key('Shift+F5'); for (let i = 0; i < 4; i++) await key('ArrowRight');
      await key('ArrowDown'); await key('a'); await wait(500); await key('Escape'); await focus();
      const c = await cells();
      if (c.join() !== '1,2,3,4,5,6,7,8,9,10') throw new Error(`채우기 ${c.join()}`);
      await save('P3-06b', 'table-autofill', { text: c, ctrlIds: ['tbl'],
        manual: [`편집기 결과 2×5 표: ${c.join(',')}`, '한글: 빈 2×5 표 첫 두 칸에 1, 2를 넣고 표 전체를 셀 블록으로 잡아 [표-채우기-표 자동 채우기](A) 결과를 비교'] });
    });
    await fx('P3-06c', async () => {
      await begin('P3-06c'); await type('다 3'); await key('Enter'); await type('가 10'); await key('Enter'); await type('나 2');
      await key('Shift+ArrowUp'); await key('Shift+ArrowUp'); await key('Shift+Home');
      await cmd('tool:sort', true); await confirm(); await key('End');
      const p = (await paras()).slice(1).join('|');
      if (p !== '가 10|나 2|다 3') throw new Error(`정렬 ${p}`);
      await save('P3-06c', 'sort', { text: ['가 10', '나 2', '다 3'],
        manual: [`편집기 결과 문단 순서: ${p}(정렬 기본값, 오름차순)`, "한글: '다 3 / 가 10 / 나 2' 세 문단을 블록으로 잡아 [도구-정렬] 기본값 결과 순서를 비교"] });
    });

    // P3-07 개인 정보 찾아서 보호: 가짜 개인 정보가 든 원본(보호하지 않음)과 편집기가 찾은 개수.
    await fx('P3-07', async () => {
      const lines = ['연락 010-1234-5678', '메일 hong@example.com', '번호 900101-1234567'];
      await begin('P3-07'); for (const [i, l] of lines.entries()) { if (i) await key('Enter'); await type(l); }
      await cmd('tool:personal-info-protect', true);
      // 대화상자는 종류가 모두 꺼진 채 열린다(한/글 2022와 같음). 원본에 든 세 종류를 켜고 찾는다.
      const status = await run(`(async () => { for (const c of document.querySelectorAll('.personal-info-dialog input[name="personal-info-kind"]'))
          if (['phone', 'email', 'ssn'].includes(c.value) && !c.checked) c.click();
        document.querySelector('.personal-info-dialog [data-action="find"]').click();
        await new Promise((r) => setTimeout(r, 400)); return document.querySelector('.personal-info-dialog .find-dialog-status').textContent; })()`);
      await run(`document.querySelector('.personal-info-dialog .dialog-close').click(), true`); await wait(300); await focus();
      const total = status.match(/^\d+\/(\d+)$/)?.[1];
      if (!total) throw new Error(`찾기 상태 ${status}`);
      await save('P3-07', 'personal-info', { text: lines,
        manual: [`편집기 [개인 정보 찾아서 보호] 찾기: ${total}개(상태 ${status})`, '한글 [도구-개인 정보 보호-개인 정보 찾아서 보호]에서 전화번호·전자우편·주민등록번호를 켜고 찾은 개수·종류를 기록'] });
    });

    // P3-10 빠른 교정, P3-11 문단 이동: 편집기 결과 문서.
    await fx('P3-10', async () => {
      await begin('P3-10'); await type('오늘 휴계실'); await type(' '); await type('됬다'); await key('Enter'); await wait(300);
      const p = (await paras())[1];
      if (p !== '오늘 휴게실 됐다') throw new Error(`교정 ${p}`);
      await save('P3-10', 'quick-correct', { text: [p],
        manual: [`편집기 결과: '${p}'`, "한글 빠른 교정을 켜고 '오늘 휴계실'+빈칸, '됬다'+Enter를 입력한 결과를 비교"] });
    });
    await fx('P3-11', async () => {
      await begin('P3-11'); await type('문단 가'); await key('Enter'); await type('문단 나'); await key('Enter'); await type('문단 다');
      await key('Alt+Shift+ArrowUp'); await wait(300);
      const p = (await paras()).slice(1).join('|');
      if (p !== '문단 가|문단 다|문단 나') throw new Error(`이동 ${p}`);
      await save('P3-11', 'move-paragraph', { text: ['문단 가', '문단 나', '문단 다'],
        manual: [`편집기 결과 순서: ${p}`, "한글: '문단 가/나/다' 셋째 문단에서 Alt+Shift+↑ 결과 순서를 비교"] });
    });
  } catch (e) {
    manifest.errors.push(`run: ${String(e.stack || e).slice(0, 300)}`);
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 1));
  const zip = path.join(root, `hancom2022-fixtures-${stamp}.zip`);
  execFileSync('zip', ['-qrj', zip, outDir]);
  console.log(JSON.stringify({ fixtures: manifest.fixtures.length, errors: manifest.errors, zip }, null, 1));
  server.close();
  app.exit(manifest.errors.length ? 1 : 0);
});
