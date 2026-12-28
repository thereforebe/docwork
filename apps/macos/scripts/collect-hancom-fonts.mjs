// 이 PC에 한컴오피스가 설치한 글꼴을 static/hancom-fonts/로 복사하고 목록(manifest.json)과 fonts.css를 만든다.
// 한컴 글꼴은 한컴오피스 사용권에 묶여 있다. 이 앱을 다른 사람에게 배포하지 않는 전제로 쓴다.
// 사용(Windows): node scripts/collect-hancom-fonts.mjs [--hft <docwork tools/hft_build.py 출력 폴더>] [--extra <폴더>] [글꼴 폴더...]
// --hft: HFT를 글꼴 이름별로 합친 HFT-*.ttf(이름표에 HFT 글꼴 이름)를 함께 넣는다. 화면 대체용이며 문서의 HFT 종류는 바꾸지 않는다.
// --extra: 사용자가 골라 둔 폴더의 TTF·TTC를 파일 이름 규칙과 상관없이 모두 넣는다(옛 한/글 동봉 글꼴·KoPub 등).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFontFaces, patchCmapGlyphRange } from './font-meta.mjs';

// 끝의 malgun·gulim·batang·calibri·times·arial: Windows 글꼴(맑은 고딕·굴림/돋움·바탕/궁서·Calibri·Times New Roman·Arial). 한/글 문서가
// 흔히 쓰고, Calibri는 rhwp가 한컴 대체표대로 HFT `산세리프` 영문을 바꿔 그리는 글꼴이다. 사용자 결정(2026-10-16, Times·Arial은 2026-10-22)으로
// 본인 기기에서만 쓴다.
const HANCOM_FILE = /^(H2[A-Z0-9]+\.TTF|HAN(Batang|Dotum)\w*\.ttf|H(BATANG|DOTUM)\.TTF|Hancom[\w ]*\.ttf|HanSantteut[\w-]*\.ttf|HANWing2\.ttf|HMF\w+\.TT[FC]|HMK\w+\.TTF|HMKSM-Hancom\.ttf|HYHWPEQ\.TTF|Malangmalang[BR]\.ttf|HFT-\w+\.ttf|malgun(bd|sl)?\.ttf|gulim\.ttc|batang\.ttc|calibri(b|i|l|li|z)?\.ttf|times(bd|i|bi)?\.ttf|arial(bd|i|bi)?\.ttf)$/i;

// 한컴바탕·한컴돋움(영문 이름 Haansoft Batang/Dotum)은 한컴오피스 2022의 Shared\TTF\All\HBATANG·HDOTUM.TTF로 있고, 한글 2022는 없는 글꼴도
// 한컴바탕으로 그린다(요청 H, 검증 문서 5.27). 이 파일을 모으면 그 이름은 실제 글꼴이 갖고(2026-10-29 사용자 결정), 없을 때와 새바탕·새돋움만
// rhwp 웹 글꼴 규칙처럼 함초롬 글꼴로 찾게 한다(2026-10-22 결정). 새바탕·새돋움을 한글 2022가 무엇으로 그리는지는 실측하지 않았다.
const OLD_HANCOM_NAMES = { batang: ['한컴바탕', 'Haansoft Batang', '새바탕'], dotum: ['한컴돋움', 'Haansoft Dotum', '새돋움'] };
const OLD_NAME_FILES = { 'HANBatang.ttf': OLD_HANCOM_NAMES.batang, 'HANBatangB.ttf': OLD_HANCOM_NAMES.batang,
  'HANDotum.ttf': OLD_HANCOM_NAMES.dotum, 'HANDotumB.ttf': OLD_HANCOM_NAMES.dotum };

// 예전 HMKSM 변환본은 이름 표에 HFT 글꼴 이름이 없어 별칭을 붙인다. 동반 HFT 영문·기호까지 들어 있어
// 같은 이름의 HFT-HMKSM.ttf(한글만)보다 넓으므로, 별칭이 차지한 이름의 HFT-*.ttf는 넣지 않는다.
const HFT_FACE_NAMES = { 'HMKSM-Hancom.ttf': ['휴먼명조'] };
const claimed = new Set();
// rhwp는 한컴 대체표대로 일부 HFT 이름을 TTF 이름으로 바꿔 그린다. 그 TTF가 없으면 같은 디자인의 HFT 변환본을 그 이름으로도 찾게 한다.
// HY그래픽은 한양 TTF가 HY그래픽M으로만 있다. 다른 글꼴(실제 TTF)이 그 이름을 가지면 변환본에서 별칭을 뗀다(아래).
const RHWP_TTF_TARGETS = { 'HFT-YJHGTTB.ttf': ['양재튼튼체B'], 'HFT-TETGRHG.ttf': ['HY그래픽'] };

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(appDir, '../..', 'local', 'hancom-fonts');
fs.mkdirSync(path.dirname(out), { recursive: true });
const args = process.argv.slice(2);
const hftAt = args.indexOf('--hft');
const hftDir = hftAt >= 0 ? args.splice(hftAt, 2)[1] : null;
const extraAt = args.indexOf('--extra');
const extraDir = extraAt >= 0 ? args.splice(extraAt, 2)[1] : null;
// 한컴오피스 2022가 Windows 글꼴 폴더에 설치하지 않고 직접 읽는 TTF(휴먼고딕 등 HMK*.TTF·HBATANG·HDOTUM). 요청 H에서 한글이 이 파일로 그렸다.
const hncTtf = 'C:\\Program Files (x86)\\HNC\\Office 2022\\HOffice120\\Shared\\TTF';
const sharedDirs = [`${hncTtf}\\Hwp`, `${hncTtf}\\All`];
const dirs = [...(args.length
  ? args
  : ['C:\\Windows\\Fonts', path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'Windows', 'Fonts'), ...sharedDirs]), ...(hftDir ? [hftDir] : []), ...(extraDir ? [extraDir] : [])];

const explicitDirs = [...args, ...(hftDir ? [hftDir] : []), ...(extraDir ? [extraDir] : [])];
const missing = explicitDirs.filter((dir) => !fs.existsSync(dir));
if (missing.length) throw new Error(`입력 폴더를 찾을 수 없습니다: ${missing.join(', ')}`);
if (dirs.some((dir) => path.resolve(dir) === out)) throw new Error('출력 폴더를 입력으로 사용할 수 없습니다. 휴지통의 이전 사본이나 원본 글꼴 폴더를 지정하세요.');
const stage = `${out}.tmp-${process.pid}`;
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
const faces = [];
const css = [];
let bytes = 0;
let trashed = null;
try {
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!(dir === extraDir ? /\.tt[fc]$/i.test(file) : HANCOM_FILE.test(file))) continue;
      for (const name of HFT_FACE_NAMES[file] ?? []) claimed.add(name);
    }
  }
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).sort()) {
      const picked = dir === extraDir ? /\.tt[fc]$/i.test(file) : HANCOM_FILE.test(file);
      if (!picked || fs.existsSync(path.join(stage, file))) continue;
      const src = path.join(dir, file);
      // 앞 폴더의 글꼴이 이미 가진 이름(별칭 포함)이면 한컴 공유 폴더 사본(HMKMOLD: Windows의 HMFMOLD가 있음)과 HFT 변환본은 넣지 않는다.
      // 한글 2022도 TTF가 있으면 그 TTF로 그렸다(요청 H 휴먼고딕·휴먼옛체 등).
      if ((/^HFT-/i.test(file) || sharedDirs.includes(dir))
        && readFontFaces(src).some((f) => claimed.has(f.family) || faces.some((x) => x.family === f.family && !/^HFT-/i.test(x.file)))) continue;
      const data = fs.readFileSync(src);
      const fixed = patchCmapGlyphRange(data); // 원본은 건드리지 않고 사본만 고친다
      if (fixed) console.log(`${file}: cmap 범위 밖 글리프 번호 ${fixed}개를 0으로 수정`);
      fs.writeFileSync(path.join(stage, file), data);
      bytes += data.length;
      for (const f of readFontFaces(src)) {
        if (!f.family || !f.postscriptName) continue;
        const id = `${file}#${f.faceIndex}`;
        const aliases = [...new Set([...f.aliases, ...(HFT_FACE_NAMES[file] ?? []), ...(RHWP_TTF_TARGETS[file] ?? []), ...(OLD_NAME_FILES[file] ?? [])])].slice(0, 32);
        faces.push({ id, file, faceIndex: f.faceIndex, family: f.family, fullName: f.fullName || f.family,
          postscriptName: f.postscriptName, style: f.style, weight: f.weight, slant: f.slant, aliases });
      }
    }
  }
  if (faces.length === 0) throw new Error('수집한 글꼴이 없습니다. 기존 글꼴 폴더는 그대로 두었습니다.');
  // 대체 대상 이름을 실제 TTF가 가지면 그 TTF를 쓰고 HFT 변환본·함초롬의 별칭은 뗀다.
  const fallbackAliases = { ...RHWP_TTF_TARGETS, ...OLD_NAME_FILES };
  for (const [file, names] of Object.entries(fallbackAliases)) {
    for (const name of names) {
      if (faces.some((f) => !fallbackAliases[f.file] && f.aliases.includes(name))) {
        for (const f of faces.filter((x) => x.file === file)) f.aliases = f.aliases.filter((a) => a !== name);
        console.log(`${name}: 실제 글꼴이 있어 ${file} 별칭을 붙이지 않음`);
      }
    }
  }
  // 인쇄·PDF 화면(print.html)용. TTC의 두 번째 이후 face는 CSS로 지정할 수 없어 공급자 경로만 쓴다.
  for (const f of faces.filter((x) => x.faceIndex === 0)) {
    for (const family of f.aliases) {
      css.push(`@font-face{font-family:${JSON.stringify(family)};src:url(${JSON.stringify(encodeURIComponent(f.file))}) format("truetype");` +
        `font-weight:${f.weight};font-style:${f.slant};font-display:block}`);
    }
  }
  // revision: 파일 구성이나 별칭이 바뀌면 Studio가 글꼴 캐시를 새로 만든다(별칭만 바뀌면 개수·크기가 같아 해시가 필요).
  const revision = `hancom-${faces.length}-${bytes}-${createHash('sha256').update(JSON.stringify(faces)).digest('hex').slice(0, 8)}`;
  fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify({ revision, faces }, null, 1));
  fs.writeFileSync(path.join(stage, 'fonts.css'), css.join('\n') + '\n');
  if (fs.existsSync(out)) {
    const trash = path.join(os.homedir(), '.Trash');
    fs.mkdirSync(trash, { recursive: true });
    trashed = path.join(trash, `hancom-fonts-${Date.now()}`);
    fs.renameSync(out, trashed);
  }
  fs.renameSync(stage, out);
  trashed = null;
  console.log(`${faces.length}개 face, ${(bytes / 1048576).toFixed(1)}MB 복사 -> ${out}`);
} catch (error) {
  if (trashed && !fs.existsSync(out) && fs.existsSync(trashed)) {
    try { fs.renameSync(trashed, out); } catch {}
  }
  fs.rmSync(stage, { recursive: true, force: true });
  throw error;
}
