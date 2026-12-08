import {restoreFiles,run} from './rust-source.mjs';
// 원본 src/mcp_serve.rs가 include_str!로 읽는 mydocs 파일.
restoreFiles(['manual/agent_knowledge_map.md','manual/agent_troubleshooting_guide.md',
  ...['01_fill_form_and_submit','02_table_csv_roundtrip','03_redact_before_sharing','04_safety_check_untrusted_doc','05_mail_merge_batch_fill','06_visual_regression_before_after'].map(n=>'manual/recipes/'+n+'.md'),
  'tech/agent_roadmap/atlas_r1_r200.md','manual/gym_optional_tool.md'].map(n=>'mydocs/'+n),'upstream CLI document');
run('cargo',['test','-p','rhwp','--test','docwork_autotext_logical']);
