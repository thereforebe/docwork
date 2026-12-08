import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,cpSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {EDITOR_DIR,writeManifest} from '../artifacts.mjs';
import {prepareNative} from '../native.mjs';
test('Mac 실행과 패키징은 변조된 자원을 Electron 시작 전에 거부한다',()=>{
  const root=mkdtempSync(join(tmpdir(),'mac-entrypoints-')),editorDir=join(root,'editor'),artifactsDir=join(root,'.generated/editor/native');
  cpSync(EDITOR_DIR,editorDir,{recursive:true});
  for(const [name,value] of Object.entries({'studio/index.html':'studio','studio/a.wasm':'WASM','sdk/index.js':'SDK','pkg/rhwp.js':'JS','pkg/rhwp_bg.wasm':'WASM'})){
    const file=join(artifactsDir,name);mkdirSync(join(file,'..'),{recursive:true});writeFileSync(file,value);
  }
  for(const name of ['index.html','host.js']){const file=join(root,'packages/native-host',name);mkdirSync(join(file,'..'),{recursive:true});writeFileSync(file,name);}
  writeManifest(artifactsDir,{profile:'native',editorDir});prepareNative({root,artifactsDir,editorDir});
  const app=join(root,'apps/macos');
  writeFileSync(join(app,'package.json'),readFileSync(new URL('../../apps/macos/package.json',import.meta.url)));
  writeFileSync(join(app,'static/sdk/index.js'),'tampered');
  for(const command of [['start'],['run','dist:mac']]){
    const result=spawnSync('npm',[...command,'--prefix',app],{encoding:'utf8'});
    assert.notEqual(result.status,0);
    assert.match(result.stdout+result.stderr,/artifact (size|hash) mismatch/);
  }
});
