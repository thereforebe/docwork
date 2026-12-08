import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {writeManifest, verifyArtifacts} from '../artifacts.mjs';

const editorDir=fileURLToPath(new URL('..', import.meta.url));
function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'editor-artifacts-'));
  for(const [name,content] of Object.entries({'studio/index.html':'<html></html>','studio/assets/editor.wasm':'WASM','sdk/index.js':'export {};','pkg/rhwp.js':'export {};','pkg/rhwp_bg.wasm':'WASM'})){
    mkdirSync(join(dir,name,'..'),{recursive:true}); writeFileSync(join(dir,name),content);
  }
  return dir;
}
test('같은 엔진의 NAS/native는 공통 ID와 각 프로필을 가진다',()=>{
  const a=fixture(),b=fixture();
  const nas=writeManifest(a,{profile:'nas',editorDir});
  const native=writeManifest(b,{profile:'native',editorDir});
  assert.equal(nas.engineId,native.engineId);
  assert.equal(verifyArtifacts(a,{profile:'nas',editorDir}).profile,'nas');
  assert.equal(verifyArtifacts(b,{profile:'native',editorDir}).profile,'native');
});
test('잘못된 프로필·원본·파일 변경·누락·추가를 거부한다',()=>{
  const dir=fixture(); writeManifest(dir,{profile:'native',editorDir});
  assert.throws(()=>verifyArtifacts(dir,{profile:'nas',editorDir}),/profile/);
  const manifest=JSON.parse(readFileSync(join(dir,'manifest.json')));
  writeFileSync(join(dir,'manifest.json'),JSON.stringify({...manifest,engineCommit:'0'.repeat(40)}));
  assert.throws(()=>verifyArtifacts(dir,{profile:'native',editorDir}),/engine/);
  writeFileSync(join(dir,'manifest.json'),JSON.stringify(manifest));
  writeFileSync(join(dir,'sdk/index.js'),'changed');
  assert.throws(()=>verifyArtifacts(dir,{profile:'native',editorDir}),/hash|size/);
  writeFileSync(join(dir,'sdk/index.js'),'export {};');
  writeFileSync(join(dir,'sdk/extra.js'),'extra');
  assert.throws(()=>verifyArtifacts(dir,{profile:'native',editorDir}),/inventory/);
});
test('빠른 WASM 표시가 있으면 DOCWORK_ALLOW_FAST_WASM 없이 거부한다',()=>{
  const dir=fixture(); writeFileSync(join(dir,'pkg/DOCWORK-FAST-WASM.txt'),'fast');
  writeManifest(dir,{profile:'native',editorDir});
  delete process.env.DOCWORK_ALLOW_FAST_WASM;
  assert.throws(()=>verifyArtifacts(dir,{profile:'native',editorDir}),/fast WASM/);
  process.env.DOCWORK_ALLOW_FAST_WASM='1';
  try{assert.equal(verifyArtifacts(dir,{profile:'native',editorDir}).profile,'native');}finally{delete process.env.DOCWORK_ALLOW_FAST_WASM;}
});
test('프로필이 달라도 SDK/WASM 파일 무결성을 검사하고 링크를 거부한다',()=>{
  const dir=fixture(); symlinkSync('/etc/passwd',join(dir,'sdk/link'));
  assert.throws(()=>writeManifest(dir,{profile:'native',editorDir}),/symlink/);
});
