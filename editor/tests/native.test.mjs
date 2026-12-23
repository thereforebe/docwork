import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,renameSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeManifest,EDITOR_DIR} from '../artifacts.mjs';
import {prepareNative,checkNativeDirectory,KEEP_BACKUPS} from '../native.mjs';
function fixture(profile='native'){
  const root=mkdtempSync(join(tmpdir(),'native-prepare-')), artifactsDir=join(root,'.generated/editor/native');
  for(const [name,text] of Object.entries({'studio/index.html':'studio','studio/assets/editor.wasm':'WASM','sdk/index.js':'SDK','pkg/rhwp.js':'JS','pkg/rhwp_bg.wasm':'WASM'})){
    const file=join(artifactsDir,name);mkdirSync(join(file,'..'),{recursive:true});writeFileSync(file,text);
  }
  for(const [name,text] of Object.entries({'index.html':'host','host.js':'bridge'})){
    const file=join(root,'packages/native-host',name);mkdirSync(join(file,'..'),{recursive:true});writeFileSync(file,text);
  }
  writeManifest(artifactsDir,{profile});return {root,artifactsDir,editorDir:EDITOR_DIR};
}
test('두 앱은 같은 공통 호스트 자원을 각각 공급받는다',()=>{
  const options=fixture();prepareNative(options);
  const mac=join(options.root,'apps/macos/static'), ipad=join(options.root,'apps/ipad/web');
  assert.deepEqual(readFileSync(join(mac,'manifest.json')),readFileSync(join(ipad,'manifest.json')));
  assert.equal(checkNativeDirectory(options.root,ipad).kind,'native');
});
test('프로필이나 파일이 잘못되면 두 앱의 기존 자원을 보존한다',()=>{
  for(const profile of ['nas','native']){
    const options=fixture(profile);
    if(profile==='native')writeFileSync(join(options.artifactsDir,'sdk/index.js'),'tampered');
    for(const path of ['apps/macos/static','apps/ipad/web']){mkdirSync(join(options.root,path),{recursive:true});writeFileSync(join(options.root,path,'keep'),'original');}
    assert.throws(()=>prepareNative(options));
    for(const path of ['apps/macos/static','apps/ipad/web'])assert.equal(readFileSync(join(options.root,path,'keep'),'utf8'),'original');
  }
});
test('공유 호스트 변경 뒤 이전 준비 결과를 그대로 사용하지 못한다',()=>{
  const options=fixture();prepareNative(options);
  writeFileSync(join(options.root,'packages/native-host/host.js'),'new host');
  assert.throws(()=>checkNativeDirectory(options.root,join(options.root,'apps/ipad/web')),/host/);
});
test('앱 폴더의 호스트 사본을 고치면 고칠 원본을 알려 준다',()=>{
  const options=fixture();prepareNative(options);
  const mac=join(options.root,'apps/macos/static');writeFileSync(join(mac,'host.js'),'edited copy');
  assert.throws(()=>checkNativeDirectory(options.root,mac),/packages\/native-host\/host\.js/);
});
test('로컬 원본에서 빠진 글꼴을 포함한 이전 준비 결과를 거부한다',()=>{
  const options=fixture(), fonts=join(options.root,'local/hancom-fonts');
  mkdirSync(fonts,{recursive:true});writeFileSync(join(fonts,'old.ttf'),'font');
  prepareNative(options);
  renameSync(join(fonts,'old.ttf'),join(options.root,'saved-font.ttf'));
  assert.throws(()=>checkNativeDirectory(options.root,join(options.root,'apps/ipad/web')),/글꼴/);
});
test('교체 전 사본은 최근 몇 개만 남기고 성공한 작업의 staging은 지운다',()=>{
  const options=fixture();
  for(let i=0;i<KEEP_BACKUPS+3;i++)prepareNative(options);
  assert.equal(readdirSync(join(options.root,'.generated/backups')).length,KEEP_BACKUPS);
  const staging=join(options.root,'.generated/staging');
  assert.equal(existsSync(staging)?readdirSync(staging).length:0,0);
  assert.equal(checkNativeDirectory(options.root,join(options.root,'apps/macos/static')).kind,'native');
});
