#!/usr/bin/env node
import {existsSync,mkdirSync,renameSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {verifyArtifacts} from './artifacts.mjs';
import {prepareNative,checkNativeDirectory,pruneBackups} from './native.mjs';
import {dockerfileSha256,writeBuildRecipe,checkBuildRecipe} from './build-recipe.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
function run(command,args,options={}){
  const r=spawnSync(command,args,{cwd:root,stdio:'inherit',...options});
  if(r.error)throw r.error;if(r.status!==0)throw new Error(`${command} 실행 실패 (${r.status})`);
}
const cacheArgs=scope=>process.env.DOCWORK_DOCKER_CACHE==='gha'
  ?[...['nas','native','rust','runtime'].flatMap(s=>['--cache-from','type=gha,scope='+s]),...(process.env.DOCWORK_CACHE_SAVE?['--cache-to','type=gha,mode=max,ignore-error=true,scope='+scope]:[])]:[];
const fast=process.argv.includes('--fast');
const [command,arg]=process.argv.slice(2).filter(a=>a!=='--fast');
if(fast)process.env.DOCWORK_ALLOW_FAST_WASM='1';
try{
  // --fast는 빠른 WASM을 만들고 앱에 넣는 두 명령에만 쓴다. 검사 명령에 붙이면 빠른 빌드 거부 검사를 건너뛰었다.
  if(fast&&!['build','prepare'].includes(command))throw new Error('--fast는 build·prepare에만 쓴다. 검사는 release 자원으로 한다(npm run editor:native 뒤 npm run prepare:native)');
  if(command==='build'){
    if(!['nas','native'].includes(arg))throw new Error('프로필은 nas 또는 native');
    const candidate=join(root,'.generated/editor',`.${arg}-${randomUUID()}`);
    // --output type=local은 이미지를 만들지 않는다(정리할 이미지 없음). 실패하면 받던 임시 폴더만 지운다.
    // 빌드 시작 때의 Dockerfile을 적는다(빌드 중에 고친 Dockerfile을 이 산출물의 것으로 적지 않게).
    const dockerfile=dockerfileSha256(root);
    let manifest;
    try{
      run('docker',['build','--target',arg+'-assets',...cacheArgs(arg),...(fast?['--build-arg','DOCWORK_WASM_BUILD=fast']:[]),'--output','type=local,dest='+candidate,'.']);
      manifest=verifyArtifacts(candidate,{profile:arg});
    }catch(error){rmSync(candidate,{recursive:true,force:true});throw error;}
    const destination=join(root,'.generated/editor',arg);
    let backup;
    if(existsSync(destination)){
      backup=join(root,'.generated/backups',randomUUID(),'editor-'+arg);mkdirSync(dirname(backup),{recursive:true});renameSync(destination,backup);
    }
    try{renameSync(candidate,destination);}catch(error){if(backup)renameSync(backup,destination);throw error;}
    writeBuildRecipe(root,arg,dockerfile);
    pruneBackups(root);
    console.log(`${arg} 편집기 생성${fast?'(화면 확인용 빠른 WASM)':''}: ${manifest.engineId}`);
  }else if(command==='prepare'){
    checkBuildRecipe(root,'native');
    const manifest=prepareNative({root});console.log(`두 앱 자원 준비 완료: ${manifest.engineId}`);
  }else if(command==='check-native'){
    const source=checkNativeDirectory(root,join(root,'.generated/native'));
    const selected=arg==='ipad'?['apps/ipad/web']:arg==='macos'?['apps/macos/static']:arg===undefined?['apps/ipad/web','apps/macos/static']:null;
    if(!selected)throw new Error('검사 대상은 ipad 또는 macos');
    for(const path of selected){
      checkNativeDirectory(root,join(root,path));
      if(readFileSync(join(root,path,'manifest.json'),'utf8')!==readFileSync(join(root,'.generated/native/manifest.json'),'utf8'))throw new Error(`${path}: 공유 원본과 다름`);
    }
    console.log(`네이티브 자원 일치: ${source.engineId}`);
  }else if(command==='verify-local'||command==='verify-native'){
    run(process.execPath,[fileURLToPath(import.meta.url),'check-native']);
    if(command==='verify-local'){
    run(process.env.DOCWORK_PYTHON||join(root,'.venv/bin/python'),['-m','pytest','-q'],{env:{...process.env,PYTHONPATH:join(root,'src')+':'+root}});
    run(process.execPath,['--test',...readdirSync(join(root,'editor/tests')).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>'editor/tests/'+n)]);
    run('npm',['test','--prefix','web']);
    run('npm',['test','--prefix','apps/macos']);
    run(process.execPath,['--test','apps/ipad/Checks/scripts.test.mjs']);
    }
    const output=join(root,'output/editor-consolidation');mkdirSync(output,{recursive:true});
    for(const [name,sources] of [['paths',['WebPathRules.swift','../Checks/main.swift']],['save',['SaveRules.swift','../Checks/saverules/main.swift']],['loopback',['WebPathRules.swift','LoopbackServer.swift','../Checks/loopback/main.swift']]]){
      const exe=join(output,name);run('swiftc',[...sources.map(n=>join(root,'apps/ipad/HwpEditor',n)),'-o',exe]);run(exe,[]);
    }
    for(const file of ['window-check.cjs','menu-save-check.cjs','file-dialog-check.cjs','memo-check.cjs','error-panel-check.cjs','edit-check.cjs'])run('npx',['electron','scripts/'+file],{cwd:join(root,'apps/macos')});
    for(const file of ['harness-electron.cjs','ios-input-electron.cjs','save-contract-electron.cjs'])run(join(root,'apps/macos/node_modules/.bin/electron'),['Checks/'+file],{cwd:join(root,'apps/ipad')});
    run('xcodebuild',['-project','apps/ipad/HwpEditor.xcodeproj','-scheme','HwpEditor','-configuration','Debug','-destination','generic/platform=iOS Simulator','-derivedDataPath',join(output,'DerivedData'),'build']);
    console.log('로컬 자동 검사 완료. 실제 IME·WebKit·실기기·설치본 검사는 운영 문서를 따르세요.');
  }else throw new Error('사용법: build nas|native, prepare, check-native [ipad|macos], verify-local, verify-native');
}catch(error){console.error(error.message);process.exitCode=1;}
