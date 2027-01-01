#!/usr/bin/env node
import {existsSync,mkdirSync,openSync,renameSync,readFileSync,rmSync,writeSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {verifyArtifacts} from './artifacts.mjs';
import {runAppChecks} from './app-checks.mjs';
import {prepareNative,checkNativeDirectory,pruneBackups} from './native.mjs';
import {dockerfileSha256,writeBuildRecipe,checkBuildRecipe} from './build-recipe.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
let sink='inherit'; // verify-local --log면 지금 검사의 로그 파일
function run(command,args,options={}){
  const r=spawnSync(command,args,{cwd:root,stdio:['inherit',sink,sink],...options});
  if(r.error)throw r.error;
  // 어느 단계가 실패했는지 보이게 명령과 앞 인자 셋을 저장소 기준 경로로 적는다.
  if(r.status!==0)throw new Error(`${[command,...args].slice(0,4).map(a=>a.replace(root,'')).join(' ')} 실행 실패 (${r.status})`);
}
const SWIFT_CHECKS=[['paths',['WebPathRules.swift','../Checks/main.swift']],['save',['SaveRules.swift','../Checks/saverules/main.swift']],['loopback',['WebPathRules.swift','LoopbackServer.swift','../Checks/loopback/main.swift']]];
function swiftChecks(){
  const output=join(root,'output/swift-checks');mkdirSync(output,{recursive:true});
  for(const [name,sources] of SWIFT_CHECKS){
    const exe=join(output,name);run('swiftc',[...sources.map(n=>join(root,'apps/ipad/HwpEditor',n)),'-o',exe]);run(exe,[]);
  }
}
// worktree에는 가상환경이 없으므로 본 체크아웃의 것을 쓴다. 앱 점검(check-env.cjs)도 이 변수를 읽는다.
const checkout=dirname(spawnSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:root,encoding:'utf8'}).stdout?.trim()||join(root,'.git'));
const python=process.env.DOCWORK_PYTHON||=[root,checkout].map(dir=>join(dir,'.venv/bin/python')).find(existsSync)??'python3';
const dockerBuild=(target,...args)=>run('docker',['build','--target',target,...args,'.']);
// 시험만 돌리는 단계는 이미지를 내보내지 않는다. 내보내면 돌 때마다 이름 없는 4~9GB 이미지가 남는다. 결과는 빌드 캐시에 남는다.
const dockerCheck=target=>dockerBuild(target,'--output','type=cacheonly');
const dot={env:{...process.env,NODE_OPTIONS:[process.env.NODE_OPTIONS,`--test-reporter=${process.env.DOCWORK_CHECK_LOG||process.argv.includes('--log')?'spec':'dot'}`].filter(Boolean).join(' ')}};
// 되돌려도 시험이 통과하는 변경을 막을 제품 코드와 그 시험. CI와 verify-local이 함께 쓴다.
const PYTEST=[python,'-m','pytest','-q','-x'],NODE_TEST=[process.execPath,'--test'],GUARDS=['engine_test','patch_mutants','unseen_changes'];
const SEEN_BY=[
  [['web/src'],[...NODE_TEST,'web/scripts/*.test.mjs']],
  [['src/docanalyzer/web'],[...PYTEST,'tests/test_web.py']],
  [['tools/*.mjs','editor/*.mjs'],[...NODE_TEST,'editor/tests/*.test.mjs']],
  // shortcut: 한 번에 95초인 파이썬 시험 전체 대신 검사 도구 셋만 본다, 측정 도구(hancom_*·hft_*)에서도 시험 없는 변경이 지적되면 더한다
  [GUARDS.map(name=>`tools/${name}.py`),[...PYTEST,...GUARDS.map(name=>`tests/test_${name}.py`)]],
];
function unseenChanges(){
  const failed=[];
  for(const [paths,test] of SEEN_BY)try{run(python,['tools/unseen_changes.py','origin/main...HEAD',...paths,'--',...test],{env:{...process.env,PYTHONPATH:'src:.'}});}catch(error){failed.push(`${paths.join(' ')}: ${error.message}`);}
  if(failed.length)throw new Error(failed.join('\n'));
}
const GATES={
  docs:()=>run(python,['tools/audit_git_documents.py']),
  python:()=>{run(python,['-m','pytest','-q'],{env:{...process.env,PYTHONPATH:join(root,'src')+':'+root}});run('sh',['mcp/test.sh'],{env:{...process.env,PYTHON:python}});},
  node:()=>{run('npm',['test','--prefix','web'],dot);run('npm',['test','--prefix','apps/macos'],dot);run(process.execPath,['--test','apps/ipad/Checks/scripts.test.mjs'],dot);}, // web의 npm test가 editor/tests도 돈다
  'unseen':unseenChanges,
  'swift-checks':swiftChecks,
  native:()=>{run('npm',['run','editor:native']);run('npm',['run','prepare:native']);},
  'app-checks':async()=>{run(process.execPath,[fileURLToPath(import.meta.url),'check-native']);await runAppChecks(root);},
  'ipad-build':()=>run('xcodebuild',['-quiet','-project','apps/ipad/HwpEditor.xcodeproj','-scheme','HwpEditor','-configuration','Debug','-destination','generic/platform=iOS Simulator','-derivedDataPath',join(root,'output/editor-consolidation/DerivedData'),'build']),
  'studio-node-tests':()=>dockerCheck('studio-node-tests'),
  nas:()=>{run('npm',['run','editor:nas']);dockerBuild('runtime','-t','docwork-web:verify');run(python,['checks/nas-smoke.py','docwork-web:verify']);run('docker',['image','rm','docwork-web:verify']);},
  'rust-lint':()=>dockerCheck('rust-lint'),
  'rust-tests':()=>dockerCheck('rust-tests'),
};
// 인자 없이 부르면 도는 검사. 나머지는 PR의 CI가 한 번 돈다. 모두 돌리면 40분이 넘어 push마다 되풀이하지 않는다(2026-12-26).
const LIGHT=['docs','python','node','unseen'];
const cacheArgs=scope=>process.env.DOCWORK_DOCKER_CACHE==='gha'
  ?[...['nas','native','rust','runtime'].flatMap(s=>['--cache-from','type=gha,scope='+s]),...(process.env.DOCWORK_CACHE_SAVE?['--cache-to','type=gha,mode=max,ignore-error=true,scope='+scope]:[])]:[];
const fast=process.argv.includes('--fast'),log=process.argv.includes('--log');
const [command,...names]=process.argv.slice(2).filter(a=>a!=='--fast'&&a!=='--log'),[arg]=names;
if(fast)process.env.DOCWORK_ALLOW_FAST_WASM='1';
try{
  // --fast는 빠른 WASM을 만들고 앱에 넣는 두 명령에만 쓴다. 검사 명령에 붙이면 빠른 빌드 거부 검사를 건너뛰었다.
  if(fast&&!['build','prepare'].includes(command))throw new Error('--fast는 build·prepare에만 쓴다. 검사는 release 자원으로 한다(npm run editor:native 뒤 npm run prepare:native)');
  if(log){
    if(!['app-checks','verify-local'].includes(command))throw new Error('--log는 app-checks와 verify-local에만 쓴다');
    process.env.PYTEST_ADDOPTS=[process.env.PYTEST_ADDOPTS,'-vvv --durations=20'] // 검사가 붙이는 -q가 하나를 지운다
      .filter(Boolean).join(' ');
    const folder=process.env.DOCWORK_CHECK_LOG=join(root,'output',command,new Date().toLocaleString('sv').replace(/\D/g,''));
    mkdirSync(folder,{recursive:true});console.log('점검 상세 로그: '+folder);
  }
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
  }else if(command==='verify-local'){
    const failed=[],unknown=names.find(name=>!GATES[name]&&name!=='all');
    if(unknown)throw new Error(`없는 검사 ${unknown}: ${Object.keys(GATES).join(', ')} 중에서 고른다(비우면 ${LIGHT.join(', ')}, all이면 모두)`);
    const chosen=names.includes('all')?Object.keys(GATES):names.length?names:LIGHT;
    // 가벼운 검사는 서로 기대지 않으므로 함께 돌린다(차례로 약 6분, 함께 약 3분).
    const running=new Map(log?chosen.filter(name=>LIGHT.includes(name)).map(name=>{
      const fd=openSync(join(process.env.DOCWORK_CHECK_LOG,name+'.log'),'a'),child=spawn(process.execPath,[fileURLToPath(import.meta.url),'verify-local',name],{cwd:root,stdio:['ignore',fd,fd]});
      return [name,new Promise((done,fail)=>child.on('close',done).on('error',fail))];
    }):[]);
    for(const name of chosen){
      console.log(`\n▶ ${name}`);
      const file=log&&join(process.env.DOCWORK_CHECK_LOG,name+'.log');
      if(file)sink=openSync(file,'a');
      try{
        if(!running.has(name))await GATES[name]();
        else if(await running.get(name)!==0)throw new Error(`${name} 실패`);
        // 통과해도 사람이 볼 안내(tools/unseen_changes.py)는 화면에도 보인다.
        if(file)for(const note of readFileSync(file,'utf8').match(/^(판정 못 함|안 보는 삭제|제품 변경) .*/gm)??[])console.log(note);
      }catch(error){
        if(file){console.error(readFileSync(file,'utf8').trimEnd().split('\n').slice(-40).join('\n'));writeSync(sink,`\n${error.message}\n`);}
        console.error(error.message);failed.push(name);
      }
    }
    const left=Object.keys(GATES).filter(name=>!chosen.includes(name));
    console.log([`\n통과: ${chosen.filter(name=>!failed.includes(name)).join(', ')||'없음'}`,failed.length&&`실패: ${failed.join(', ')}`,left.length&&`돌리지 않음: ${left.join(', ')}`,
      '실제 IME·WebKit·실기기·설치본 검사는 운영 문서를 따른다.'].filter(Boolean).join('\n'));
    if(failed.length)process.exitCode=1;
  }else if(command==='swift-checks'){
    swiftChecks();
  }else if(command==='app-checks'){
    await runAppChecks(root,arg);
  }else throw new Error('사용법: build nas|native, prepare, check-native [ipad|macos], verify-local [검사 이름...|all], swift-checks, app-checks [묶음]');
}catch(error){console.error(error.message);process.exitCode=1;}
