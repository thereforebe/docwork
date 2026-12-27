import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fetchingGit} from './git-fetch.mjs';
export const source='/build/rhwp';
export function run(command,args,env={}){
  const r=spawnSync(command,args,{cwd:source,stdio:'inherit',env:{...process.env,CARGO_BUILD_JOBS:'6',...env}});
  if(r.error)throw r.error;if(r.status!==0)throw new Error(`${command} failed (${r.status})`);
}
function includedDocs(){
  const r=spawnSync('git',['grep','-lE','include_(str|bytes)!','--','*.rs'],{cwd:source,encoding:'utf8',maxBuffer:64*1024*1024});
  if(r.error)throw r.error;
  const paths=new Set();
  for(const file of r.stdout.split('\n').filter(Boolean))for(const m of readFileSync(source+'/'+file,'utf8').matchAll(/(?<![\w-])(?:mydocs|pdf)\/[^"\s)]+/g))paths.add('/'+m[0]);
  return [...paths].filter((p)=>!/[{}*?[\]!#\\]/.test(p)); // format!·glob 조각은 실제 파일이 아니고 sparse 패턴을 넓힌다.
}
export function prepareTestSources({withIncludedDocs=false}={}){
  writeFileSync(source+'/.git/info/sparse-checkout',['/*','!/mydocs/','!/pdf/',...(withIncludedDocs?includedDocs():[])].join('\n')+'\n');
  if(fetchingGit(['read-tree','-mu','HEAD'],{cwd:source,stdio:'inherit'}).status!==0)throw new Error('git read-tree failed');
  // 원본 lib 시험(cursor_rect.rs·integration_tests.rs)이 mydocs/ 아래 표본을 읽는다.
  restoreFiles(['mydocs/pr/assets/issue7445/ktx-toc27/KTX.hwp','mydocs/pr/assets/issue7445/aift74/aift.hwp'],'upstream test sample');
}
export function restoreFiles(names,label){
  for(const name of names){
    const result=fetchingGit(['show','HEAD:'+name],{cwd:source,stdio:['ignore','pipe','inherit'],maxBuffer:64*1024*1024});
    if(result.status!==0)throw new Error(`${label}: git show HEAD:${name} failed (${result.status})`);
    mkdirSync(dirname(source+'/'+name),{recursive:true});writeFileSync(source+'/'+name,result.stdout);
  }
}
