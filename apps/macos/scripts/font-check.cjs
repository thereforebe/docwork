// 글꼴 표시 점검(Electron): 같은 문서를 앱 글꼴 공급을 켠 창과 끈 창(manifest.json 404)에 열고, 쪽마다 화면을 찍어
// 줄별로 픽셀을 비교한다. 줄이 끈 창과 같으면 그 줄은 공급 글꼴이 아닌 대체 글꼴로 그려진 것이다.
// Studio 글꼴 결정 추적은 굵게·기울임 face가 여럿인 글꼴을 스타일 없이 찾아 대체로 잘못 보고하므로 화면으로 판정한다.
// 실행: npx electron scripts/font-check.cjs <문서> <출력 폴더> [쪽별 이름 목록.json]
//   문서는 쪽마다 맨 위에 시험 줄(1줄=한글, 2줄=영문 등)을 둔다. 다른 줄은 PNG(쪽-번호-on/off.png)로 남긴다.
'use strict';
const { checkWindow } = require('./check-env.cjs')('apps/macos/static');
const { app, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { listen } = require('../server.js');

const [DOC, OUT, NAMES] = process.argv.slice(2);
const names = NAMES ? JSON.parse(fs.readFileSync(NAMES, 'utf8')) : [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(origin, partition) {
  const win = checkWindow({ width: 1000, height: 800,
    webPreferences: { partition, preload: path.join(__dirname, '..', 'preload.cjs'), backgroundThrottling: false } });
  await win.loadURL(`${origin}/index.html`);
  await win.webContents.executeJavaScript(`(async () => {
    const w = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 120 && !window.__hwpStudio; i++) await w(500);
    const b = Uint8Array.from(atob(${JSON.stringify(fs.readFileSync(DOC).toString('base64'))}), (x) => x.charCodeAt(0));
    await window.__hwpStudio.loadFile(b, ${JSON.stringify(path.basename(DOC))});
  })()`);
  return win;
}

// 쪽 p를 맨 위로 올리고 화면이 두 번 연속 같아질 때까지(글꼴 읽기·그리기 끝) 찍는다.
async function shoot(win, p, pages) {
  const rect = await win.webContents.executeJavaScript(`(() => {
    const f = document.querySelector('#studio iframe') || document.querySelector('iframe');
    const sc = f.contentDocument.getElementById('scroll-container');
    sc.scrollTop = Math.round(${p} * sc.scrollHeight / ${pages});
    const a = f.getBoundingClientRect(), b = sc.getBoundingClientRect();
    return { x: Math.round(a.x + b.x), y: Math.round(a.y + b.y), width: Math.round(b.width) - 20, height: Math.round(b.height) - 20 };
  })()`);
  let last = null;
  for (let i = 0; i < 25; i++) {
    await wait(i ? 400 : 600);
    const img = await win.webContents.capturePage(rect);
    if (last && img.toBitmap().equals(last.toBitmap())) return img;
    last = img;
  }
  return last;
}

// 어두운 픽셀이 있는 행을 줄(band)로 묶고, 줄마다 두 화면이 다른 픽셀 수를 센다.
function compare(on, off) {
  const { width, height } = on.getSize();
  const a = on.toBitmap(), b = off.toBitmap();
  const bands = [];
  let cur = null;
  for (let y = 0; y < height; y++) {
    let ink = false, diff = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (a[i] + a[i + 1] + a[i + 2] < 300 || b[i] + b[i + 1] + b[i + 2] < 300) ink = true;
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) diff++;
    }
    if (ink) {
      if (!cur || y - cur.end > 3) bands.push((cur = { start: y, end: y, diff: 0 }));
      cur.end = y;
      cur.diff += diff;
    }
  }
  return bands;
}

app.whenReady().then(async () => {
  const { server, origin } = await listen(path.join(__dirname, '..', 'static'), 47961);
  session.fromPartition('font-check-off').webRequest.onBeforeRequest({ urls: ['*://*/hancom-fonts/manifest.json'] },
    (_d, cb) => cb({ redirectURL: `${origin}/hancom-fonts/no-such-manifest.json` }));
  const [on, off] = await Promise.all([open(origin, 'font-check-on'), open(origin, 'font-check-off')]);
  await wait(5000);
  const pages = await on.webContents.executeJavaScript('window.__hwpStudio.pageCount()');
  fs.mkdirSync(OUT, { recursive: true });
  const results = [];
  for (let p = 0; p < pages; p++) {
    const [a, b] = await Promise.all([shoot(on, p, pages), shoot(off, p, pages)]);
    // 맨 위 줄부터. 차이 50픽셀 이하(커서 깜박임 등)는 같은 것으로 본다.
    const lines = compare(a, b).slice(0, 2).map((band) => band.diff > 50);
    results.push({ page: p + 1, name: names[p], lines });
    if (lines.some((x) => !x)) {
      fs.writeFileSync(path.join(OUT, `쪽-${p + 1}-on.png`), a.toPNG());
      fs.writeFileSync(path.join(OUT, `쪽-${p + 1}-off.png`), b.toPNG());
    }
  }
  fs.writeFileSync(path.join(OUT, 'font-check.json'), JSON.stringify(results, null, 1));
  const same = results.filter((r) => r.lines.some((x) => !x));
  console.log(JSON.stringify({ pages, supplied: results.length - same.length, notSupplied: same.map((r) => [r.page, r.name, r.lines]) }));
  server.close();
  app.exit(0);
});
