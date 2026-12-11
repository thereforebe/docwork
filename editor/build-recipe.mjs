// 엔진 식별자(engineIdentity)는 editor/ 파일만 해시한다. Dockerfile을 넣으면 Docker 빌드 단계마다 Dockerfile을
// 복사해야 해서 주석 한 줄에도 Studio 사슬 캐시가 깨진다. 그래서 Dockerfile 해시는 산출물 밖에 따로 적고,
// 앱에 넣기(prepare) 전에 지금 Dockerfile과 맞는지 본다: 빌드 명령만 바뀐 뒤 옛 산출물을 넣는 일을 막는다.
// 이 파일은 Docker 빌드에 복사하지 않는다(캐시·식별자에 영향 없음).
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';

export const recipePath=(root,profile)=>join(root,'.generated/editor',profile+'.build.json');
export const dockerfileSha256=root=>createHash('sha256').update(readFileSync(join(root,'Dockerfile'))).digest('hex');

export function writeBuildRecipe(root,profile,sha256){
  const path=recipePath(root,profile);mkdirSync(dirname(path),{recursive:true});
  writeFileSync(path,JSON.stringify({dockerfileSha256:sha256},null,2)+'\n');
}

export function checkBuildRecipe(root,profile){
  const path=recipePath(root,profile), rebuild=`npm run editor:${profile}로 다시 빌드한다`;
  if(!existsSync(path))throw new Error(`.generated/editor/${profile}: 빌드 때 Dockerfile 기록(${profile}.build.json)이 없다. ${rebuild}`);
  let recorded;
  try{recorded=JSON.parse(readFileSync(path,'utf8')).dockerfileSha256;}catch{recorded=undefined;}
  if(recorded!==dockerfileSha256(root))throw new Error(`.generated/editor/${profile}: 빌드 뒤 Dockerfile이 바뀌었다. ${rebuild}`);
}
