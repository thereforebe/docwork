// 원본 rhwp CI(.github/workflows/ci.yml 'Clippy'·'Clippy (WASM32)'·'Check workspace members')와 같은 세 명령을 -D warnings로 돌린다.
import {prepareTestSources,run} from './rust-source.mjs';
prepareTestSources({withIncludedDocs:true});
run('rustup',['component','add','clippy']);
// 원본 CI처럼 Cargo.toml의 파생 통합 시험(tests/generated/regression_suite_*)을 먼저 만든다(없으면 --all-targets가 컴파일하지 못함).
run('node',['scripts/rust-test-suite-manifest.mjs','--prepare']);
const failed=[];
for(const args of [[],['-p','rhwp','--lib','--target','wasm32-unknown-unknown'],['--workspace','--exclude','llm-verifier-verdict-protocol','--all-targets']]){
  try{run('cargo',['clippy',...args,'--',...(process.env.DOCWORK_CLIPPY_WARN_ONLY?[]:['-D','warnings'])]);}catch{failed.push(args.join(' ')||'(root)');}
}
if(failed.length)throw new Error('clippy failed: '+failed.join(' | '));
