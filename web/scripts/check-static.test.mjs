import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('정적 산출물의 로컬 경로·필수 리소스 확인',t=>{
  const parent=fileURLToPath(new URL('../../output/docsearch/',import.meta.url));
  mkdirSync(parent,{recursive:true});
  const root=mkdtempSync(join(parent,'static-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const studio=join(root,'rhwp');mkdirSync(join(studio,'fonts'),{recursive:true});
  writeFileSync(join(studio,'index.html'),'<script src="/rhwp/theme-init.js"></script><script src="/rhwp/locale-init.js"></script>');
  for(const name of ['theme-init.js','locale-init.js','fonts/NotoSansKR-Regular.woff2','fonts/NotoSerifKR-Regular.woff2','core.wasm'])writeFileSync(join(studio,name),'fixture');
  const script=fileURLToPath(new URL('./check-static.mjs',import.meta.url));
  const run=()=>spawnSync(process.execPath,[script,root],{encoding:'utf8'});
  assert.equal(run().status,0);
  writeFileSync(join(studio,'index.html'),'<script src="/theme-init.js"></script>');
  assert.notEqual(run().status,0);
  writeFileSync(join(studio,'index.html'),'<script src="https://example.invalid/external.js"></script>');
  assert.notEqual(run().status,0);
});

test('NAS 편집기는 앱과 같은 한컴 단축키(keyboard=hancom)로 연다',()=>{
  const main=readFileSync(fileURLToPath(new URL('../src/main.ts',import.meta.url)),'utf8');
  assert.match(main,/\/rhwp\/\?chrome=embed&keyboard=hancom/);
});

test('앱 밖에서 지운 문서 복원 확인창은 마지막 저장분이 빠질 수 있음을 알린다',()=>{
  // An outside delete makes no backup, so the newest backup predates the last save (review item 1).
  const main=readFileSync(fileURLToPath(new URL('../src/main.ts',import.meta.url)),'utf8');
  const prompt=main.match(/async function restoreDeleted[\s\S]*?confirm\(`([^`]*)`\)/)[1];
  assert.match(prompt,/앱 밖에서 지운 문서라면 이 백업 뒤의 수정\(마지막 저장 포함\)은 들어 있지 않습니다/);
});

test('로그인 직후 탭 복원은 삭제 문서 목록을 기다리지 않는다',()=>{
  // The deleted list reads every backup (about 1 s for 1,000 documents x 20 backups), so it loads after the tabs.
  const main=readFileSync(fileURLToPath(new URL('../src/main.ts',import.meta.url)),'utf8');
  const body=main.match(/async function signedIn\(\)\{[\s\S]*?\n\}/)[0];
  assert.ok(body.indexOf('restoreTabs')<body.indexOf('renderDeleted()'),'restoreTabs가 renderDeleted보다 먼저여야 함');
});
