import {readFileSync,writeFileSync,mkdirSync,cpSync,existsSync,globSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {readLock,writeManifest,verifyArtifacts,FAST_WASM_MARKER} from './artifacts.mjs';
import {withFreshSources} from './fresh-sources.mjs';
import {fetchingGit} from './git-fetch.mjs';
const lock=readLock(), source='/build/rhwp', editor='/build/editor';
function run(cmd,args,options={}){
  const result=spawnSync(cmd,args,{stdio:'inherit',...options});
  if(result.error)throw result.error;
  if(result.status!==0)throw new Error(`${cmd} failed (${result.status})`);
}
function apply(names){for(const name of names)run('git',['apply','--check',join(editor,'patches',name)],{cwd:source}),run('git',['apply',join(editor,'patches',name)],{cwd:source});}
function copy(from,to){cpSync(from,to,{recursive:true,dereference:true});}
const [action,profile]=process.argv.slice(2);
if(action==='checkout'){
  mkdirSync(source,{recursive:true});
  run('git',['init'],{cwd:source});
  run('git',['remote','add','origin','https://github.com/edwardkim/rhwp.git'],{cwd:source});
  run('git',['config','core.sparseCheckout','true'],{cwd:source});
  // Studio 전체 시험이 읽는 표본만 받는다: tests/document-signature.test.ts의 aligns.hml, tests/vite-sample-serving.test.ts가
  // e2e/canvas-render-diff.test.mjs의 ALL_FIXTURES 중 원본 samples/에서 내주는 6개. 그 목록이 바뀌면 이 시험이 실패하므로 여기를 맞춘다.
  const samples=['hml/aligns.hml','basic/KTX.hwp','biz_plan.hwp','footnote-01.hwp','kps-ai.hwp','shift-return.hwp','tac-case-001.hwp'];
  writeFileSync(join(source,'.git/info/sparse-checkout'),['/*','!/mydocs/','!/pdf/','!/samples/',...samples.map(name=>'/samples/'+name)].join('\n')+'\n');
  for(const args of [['fetch','--depth','1','--filter=blob:none','origin',lock.rhwpCommit],['checkout','--detach','FETCH_HEAD']])
    if(fetchingGit(args,{cwd:source,stdio:'inherit'}).status!==0)throw new Error(`git ${args[0]} failed`);
  const r=spawnSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8'});
  if(r.status!==0||r.stdout.trim()!==lock.rhwpCommit)throw new Error('rhwp source mismatch');
  const version=readFileSync(join(source,'Cargo.toml'),'utf8').split(/^\[/m).find(t=>t.startsWith('package]'))?.match(/^version\s*=\s*"([^"]+)"/m)?.[1];
  if(version!==lock.rhwpVersion)throw new Error(`rhwp Cargo.toml version ${version} != editor/upstream.lock.json rhwpVersion ${lock.rhwpVersion}: rhwpCommit와 함께 rhwpVersion을 고친다(repo-rules 시험이 앱 표기를 맞추게 한다)`);
}else if(action==='patch-wasm'){
  apply(lock.wasmPatches);
}else if(action==='wasm'){
  if(process.env.DOCWORK_WASM_BUILD==='fast'){
    withFreshSources(source,join(source,'target-fast/.docwork-wasm.json'),()=>run('wasm-pack',['build','--target','web','--release','--no-opt','--','--locked','--config','profile.release.lto=false','--config','profile.release.codegen-units=16','--config','profile.release.opt-level=1','--config','profile.release.incremental=true'],
      {cwd:source,env:{...process.env,CARGO_BUILD_JOBS:'6',CARGO_TARGET_DIR:join(source,'target-fast')}}));
    writeFileSync(join(source,'pkg',FAST_WASM_MARKER),'화면 확인용 빠른 WASM 빌드. 배포·앱 설치에 쓰지 않는다.\n');
  }else withFreshSources(source,join(source,'target/.docwork-wasm.json'),()=>run('sh',['scripts/wasm-pack-locked.sh','--target','web','--release'],{cwd:source,env:{...process.env,CARGO_BUILD_JOBS:'6'}}));
}else if(action==='patch-studio'){
  run('node',['--test',...['rhwp-font-lang-ids','artifacts','native'].map(n=>join(editor,'tests',n+'.test.mjs'))],{env:{...process.env,RHWP_FIXTURE:source}});
  apply(lock.sdkPatches);
  run('node',['--test',join(editor,'tests','sdk-patch.test.mjs')],{env:{...process.env,RHWP_SDK_FIXTURE:source}});
  apply(lock.studioPatches);
  // node --test는 TypeScript 형을 검사하지 않으므로 시험 전에 tsc --noEmit으로 형 오류를 먼저 잡는다.
  run(join(source,'rhwp-studio/node_modules/.bin/tsc'),['--noEmit'],{cwd:join(source,'rhwp-studio')});
  // node --test는 아무 파일도 못 찾은 glob을 통과로 친다: 원본에서 시험 폴더가 옮겨지면 시험이 빠진 채 통과하지 않게 막는다.
  for(const pattern of lock.studioTests)if(!globSync(pattern,{cwd:join(source,'rhwp-studio')}).length)throw new Error('no Studio tests match '+pattern);
  run('node',['--test',...lock.studioTests],{cwd:join(source,'rhwp-studio')});
}else if(action==='assets'){
  const config=lock.profiles[profile];if(!config)throw new Error('unknown profile');
  if(existsSync(join(source,'pkg',FAST_WASM_MARKER)))process.env.DOCWORK_ALLOW_FAST_WASM='1';
  const env={...process.env,RHWP_DISABLE_EXTERNAL_WEBFONTS:'1'};
  if(config.withoutHwpCtrl)env.RHWP_WITHOUT_HWPCTRL='1';else delete env.RHWP_WITHOUT_HWPCTRL;
  run('npm',['run','build','--','--base='+config.base],{cwd:join(source,'rhwp-studio'),env});
  const out='/artifacts';mkdirSync(out,{recursive:true});
  copy(join(source,'rhwp-studio/dist'),join(out,'studio'));
  copy(join(source,'npm/editor'),join(out,'sdk'));
  copy(join(source,'pkg'),join(out,'pkg'));
  copy(join(source,'assets/fonts'),join(out,'fonts'));
  copy(join(source,'LICENSE'),join(out,'LICENSE-rhwp.txt'));
  copy(join(source,'THIRD_PARTY_LICENSES.md'),join(out,'THIRD_PARTY_LICENSES.md'));
  if(profile==='native'){
    writeFileSync(join(out,'studio/registerSW.js'),'// 네이티브 앱에서는 서비스 워커를 쓰지 않는다.\n');
    for(const file of ['rhwp.js','rhwp.d.ts'])copy(join(source,'pkg',file),join(out,'studio',file));
  }else{
    const index=join(out,'studio/index.html');
    writeFileSync(index,readFileSync(index,'utf8').replaceAll('src="/theme-init.js"','src="/rhwp/theme-init.js"').replaceAll('src="/locale-init.js"','src="/rhwp/locale-init.js"'));
  }
  writeManifest(out,{profile});verifyArtifacts(out,{profile});
}else throw new Error('unknown pipeline action');
