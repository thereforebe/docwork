// 엔진 소스의 내용이 앞 빌드와 달라졌으면 수정 시각을 새로 찍어 cargo가 다시 컴파일하게 한다.
// cargo는 수정 시각만 본다. 로컬 Docker 빌드는 모든 브랜치가 target 캐시 하나를 쓰고, 소스의 시각은 이미지 층이 만들어진 때다. 그래서 앞서
// 만든 층의 브랜치로 돌아가면 소스가 target보다 오래돼 보여, 다른 브랜치의 엔진을 지금 것으로 포장한다(#112).
//   node fresh-sources.mjs <기록 파일> <명령> [인자 ...]   소스 폴더에서 부른다. 기록은 산출물을 함께 쓰는 빌드끼리만 나눠 쓴다.
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,renameSync,rmSync,utimesSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// 엔진이 include_bytes!로 안는 표본과 문서, 작업 공간 멤버(tools/·bindings/)도 본다. tools/는 자료가 600MB라 Rust 파일과 거기서 안는 스키마만 고른다.
const INPUTS=['src','crates','vendor','assets','data','tests','samples','saved','mydocs','pdf','ttfs','llms.txt','bindings',':(glob)tools/**/*.rs',':(glob)tools/**/Cargo.toml',':(glob)tools/**/schema/*.json','build.rs','Cargo.toml','Cargo.lock'];

export function withFreshSources(source,state,work){
  const listed=spawnSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--',...INPUTS],{cwd:source,encoding:'utf8',maxBuffer:64*1024*1024});
  if(listed.status!==0)throw new Error('엔진 소스 목록을 읽지 못함: '+(listed.stderr||listed.error));
  const now=Object.fromEntries([...new Set(listed.stdout.split('\0'))].filter(name=>name&&existsSync(join(source,name)))
    .map(name=>[name,createHash('sha256').update(readFileSync(join(source,name))).digest('hex')]));
  const before=existsSync(state)?JSON.parse(readFileSync(state,'utf8')):{};
  const changed=Object.keys(now).filter(name=>now[name]!==before[name]),time=new Date();
  for(const name of changed)utimesSync(join(source,name),time,time);
  // 끊긴 빌드는 target에 무엇을 남겼는지 모른다. 기록을 먼저 지워 다음 빌드가 모두 새로 보게 한다.
  rmSync(state,{force:true});
  const result=work();
  mkdirSync(dirname(state),{recursive:true});writeFileSync(state+'.part',JSON.stringify(now));renameSync(state+'.part',state); // 쓰다 끊겨도 반쪽 기록이 남지 않는다
  console.log(`엔진 소스 ${Object.keys(now).length}개 중 앞 빌드와 다른 것 ${changed.length}개`);
  return result;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [state,command,...args]=process.argv.slice(2);
  withFreshSources(process.cwd(),state,()=>{const {status,error}=spawnSync(command,args,{stdio:'inherit'});if(error)throw error;if(status!==0)process.exit(status??1);});
}
