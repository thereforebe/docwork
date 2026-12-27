import {spawnSync} from 'node:child_process';

// rhwp 원본은 파일 내용 없이 받아 두고(--filter=blob:none) git이 필요할 때 GitHub에서 받는다. git에는 시간 제한이 없어 연결이 멎으면
// 끝없이 기다린다(CI Clippy가 61분 뒤 early EOF로 실패함, 51948967575). 60초 동안 거의 받지 못하면 끊고 세 번까지 받는다.
export function fetchingGit(args,{seconds=60,...options}={}){
  let result;
  for(let tries=0;tries<3;tries++){
    result=spawnSync('git',['-c','http.lowSpeedLimit=1000','-c','http.lowSpeedTime='+seconds,...args],options);
    if(result.error)throw result.error;
    if(result.status===0)break;
  }
  return result;
}
