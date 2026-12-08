import {readFileSync, writeFileSync, existsSync, readdirSync, statSync} from 'node:fs';
import {resolve, join} from 'node:path';

const root=resolve(process.argv[2]);
const studio=join(root,'rhwp');
const html=join(studio,'index.html');
let source=readFileSync(html,'utf8');
// Upstream classic bootstrap scripts are not transformed by Vite's base setting.
source=source.replaceAll('src="/theme-init.js"','src="/rhwp/theme-init.js"').replaceAll('src="/locale-init.js"','src="/rhwp/locale-init.js"');
if(/<script[^>]*src=["']https?:/i.test(source))throw new Error('외부 초기 스크립트를 허용하지 않습니다');
writeFileSync(html,source);
for(const name of ['theme-init.js','locale-init.js','fonts/NotoSansKR-Regular.woff2','fonts/NotoSerifKR-Regular.woff2']) {
  if(!existsSync(join(studio,name)))throw new Error(`로컬 리소스 누락: ${name}`);
}
function files(dir){return readdirSync(dir).flatMap(name=>{const p=join(dir,name);return statSync(p).isDirectory()?files(p):[p];});}
if(!files(studio).some(p=>p.endsWith('.wasm')))throw new Error('WASM 산출물 누락');
console.log('자체 제공 편집기·WASM·기본 글꼴 확인 완료');
