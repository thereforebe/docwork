// 원본 rhwp CI(.github/workflows/ci.yml 'Clippy'·'Clippy (WASM32)'·'Check workspace members')와 같은 세 명령을 -D warnings로 돌린다.
import {readdirSync,rmSync} from 'node:fs';
import {withFreshSources} from './fresh-sources.mjs';
import {prepareTestSources,run,source} from './rust-source.mjs';
prepareTestSources({withIncludedDocs:true});
run('rustup',['component','add','clippy']);
// 원본 CI처럼 Cargo.toml의 파생 통합 시험(tests/generated/regression_suite_*)을 먼저 만든다(없으면 --all-targets가 컴파일하지 못함).
run('node',['scripts/rust-test-suite-manifest.mjs','--prepare']);
const sets={root:[],wasm:['-p','rhwp','--lib','--target','wasm32-unknown-unknown'],workspace:['--workspace','--exclude','llm-verifier-verdict-protocol','--all-targets']};
// DOCWORK_CLIPPY_SET(root·wasm·workspace)으로 하나만 돌린다(CI는 셋을 작업 셋으로 나눠 동시에 돈다). 비우면 모두.
const only=process.env.DOCWORK_CLIPPY_SET;
if(only&&!sets[only])throw new Error('unknown DOCWORK_CLIPPY_SET: '+only);
const failed=[];
withFreshSources(source,source+'/target/.docwork-lint.json',()=>{for(const args of only?[sets[only]]:Object.values(sets)){
  try{run('cargo',['clippy',...args,'--',...(process.env.DOCWORK_CLIPPY_WARN_ONLY?[]:['-D','warnings'])]);}catch{failed.push(args.join(' ')||'(root)');}
}});
if(failed.length)throw new Error('clippy failed: '+failed.join(' | '));
// 통과했다는 결과만 남긴다. 되살린 표본·Git 자료가 이 층에 남으면 CI 캐시가 작업마다 3.4GB씩 늘어 저장소 한도(10GB)를 넘긴다. target은 캐시 마운트라 지우지 않는다.
for(const name of readdirSync(source))if(name!=='target')rmSync(source+'/'+name,{recursive:true,force:true});
