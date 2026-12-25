import {appendFileSync,readFileSync} from 'node:fs';
import {withFreshSources} from './fresh-sources.mjs';
import {restoreFiles,run,source} from './rust-source.mjs';
// 원본 src/mcp_serve.rs가 include_str!로 읽는 mydocs 파일.
restoreFiles(['manual/agent_knowledge_map.md','manual/agent_troubleshooting_guide.md',
  ...['01_fill_form_and_submit','02_table_csv_roundtrip','03_redact_before_sharing','04_safety_check_untrusted_doc','05_mail_merge_batch_fill','06_visual_regression_before_after'].map(n=>'manual/recipes/'+n+'.md'),
  'tech/agent_roadmap/atlas_r1_r200.md','manual/gym_optional_tool.md'].map(n=>'mydocs/'+n),'upstream CLI document');
// docwork가 더한 통합 시험(패치가 새로 만든 tests/cases 파일)은 모두 돌린다. 원본의 시험 묶음(tests/generated)은 저장소에 없어, 패치가 [[test]]를 두지 않은 파일은 여기서 더한다.
const read=path=>readFileSync(new URL(path,import.meta.url),'utf8'),manifest=source+'/Cargo.toml';
const tests=JSON.parse(read('upstream.lock.json')).wasmPatches.flatMap(name=>[...read('patches/'+name).matchAll(/^--- \/dev\/null\n\+\+\+ b\/tests\/cases\/(\w+)\.rs$/gm)].map(match=>match[1]));
for(const name of tests)if(!readFileSync(manifest,'utf8').includes(`name = "${name}"`))appendFileSync(manifest,`\n[[test]]\nname = "${name}"\npath = "tests/cases/${name}.rs"\n`);
withFreshSources(source,source+'/target/.docwork-integration.json',()=>run('cargo',['test','-p','rhwp',...tests.flatMap(name=>['--test',name])]));
