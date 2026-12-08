// Windows 한/글 상용구(HWP.IDO와 IDIOM 폴더)를 앱의 상용구 파일(JSON)로 바꾼다. 앱의 상용구 목록 > 가져오기로 넣는다.
// 사용: node scripts/import-hwp-autotext.mjs <...\HNC\User\Hwp\60 폴더> <출력.json>
// HWP.IDO: INI 형식. [HWPIDIOMHWP]=본문 상용구, [HWPIDIOM]=글자 상용구. idiomN=UTF-16 코드 단위 16진수
//   (첫 단위는 쓰지 않는 값, 이어서 준말, TAB, 본말/미리보기 글자). 본문 상용구의 서식 내용은
//   IDIOM/<준말 UTF-16 16진(8자 미만이면 0000을 붙임)>.HWPX 또는 .HWP(둘 다 있으면 HWPX).
import fs from 'node:fs';
import path from 'node:path';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) throw new Error('사용: node scripts/import-hwp-autotext.mjs <Hwp/60 폴더> <출력.json>');

const ido = fs.readFileSync(path.join(dir, 'HWP.IDO'), 'latin1');
const entries = [];
const missing = [];
let kind = null;
for (const line of ido.split(/\r?\n/)) {
  if (line === '[HWPIDIOMHWP]') kind = 'body';
  else if (line === '[HWPIDIOM]') kind = 'text';
  const m = /^idiom\d+=([0-9a-fA-F]+)$/.exec(line);
  if (!m || !kind) continue;
  const units = m[1].match(/.{4}/g).map((h) => parseInt(h, 16)).slice(1);
  const tab = units.indexOf(0x09);
  if (tab <= 0) continue;
  const abbr = String.fromCharCode(...units.slice(0, tab));
  const text = String.fromCharCode(...units.slice(tab + 1));
  if (kind === 'text') { entries.push({ abbr, kind, text }); continue; }
  const hex = units.slice(0, tab).map((u) => u.toString(16).padStart(4, '0')).join('').padEnd(8, '0');
  const file = ['HWPX', 'HWP'].map((ext) => path.join(dir, 'IDIOM', `${hex}.${ext}`)).find((f) => fs.existsSync(f));
  if (!file) { missing.push(abbr); continue; }
  entries.push({ abbr, kind, text: text.trim(), data: fs.readFileSync(file).toString('base64') });
}
// 같은 종류·준말은 마지막 것만 남긴다(앱의 가져오기와 같은 규칙).
const unique = [...new Map(entries.map((e) => [`${e.kind}\u0000${e.abbr}`, e])).values()];
fs.writeFileSync(out, JSON.stringify({ format: 'rhwp-autotext', version: 1, entries: unique }, null, 1));
const count = (k) => unique.filter((e) => e.kind === k).length;
console.log(`본문 ${count('body')}개, 글자 ${count('text')}개 -> ${out}` + (missing.length ? ` (서식 파일 없음: ${missing.join(', ')})` : ''));
