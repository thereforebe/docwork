import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('정적 산출물의 로컬 경로 수정·필수 리소스 확인',()=>{
  const parent=fileURLToPath(new URL('../../output/docsearch/',import.meta.url));
  mkdirSync(parent,{recursive:true});
  const root=mkdtempSync(join(parent,'static-'));
  const studio=join(root,'rhwp');mkdirSync(join(studio,'fonts'),{recursive:true});
  writeFileSync(join(studio,'index.html'),'<script src="/theme-init.js"></script><script src="/locale-init.js"></script>');
  for(const name of ['theme-init.js','locale-init.js','fonts/NotoSansKR-Regular.woff2','fonts/NotoSerifKR-Regular.woff2','core.wasm'])writeFileSync(join(studio,name),'fixture');
  const script=fileURLToPath(new URL('./check-static.mjs',import.meta.url));
  const run=()=>spawnSync(process.execPath,[script,root],{encoding:'utf8'});
  assert.equal(run().status,0);
  assert.match(readFileSync(join(studio,'index.html'),'utf8'),/src="\/rhwp\/theme-init.js"/);
  writeFileSync(join(studio,'index.html'),'<script src="https://example.invalid/external.js"></script>');
  assert.notEqual(run().status,0);
});

test('NAS 편집기는 앱과 같은 한컴 단축키(keyboard=hancom)로 연다',()=>{
  const main=readFileSync(fileURLToPath(new URL('../src/main.ts',import.meta.url)),'utf8');
  assert.match(main,/\/rhwp\/\?chrome=embed&keyboard=hancom/);
});
