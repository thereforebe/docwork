import {spawnSync} from 'node:child_process';
import {readLock} from './artifacts.mjs';
const {toolchain}=readLock();
if(process.versions.node!==toolchain.node)throw new Error('Node version does not match editor lock');
for(const [command,expected] of [['rustc',toolchain.rust],['rustup',toolchain.rustup],['wasm-pack',toolchain.wasmPack],['wasm-opt',toolchain.binaryen]]){
  const result=spawnSync(command,['--version'],{encoding:'utf8'});
  if(result.status!==0||result.stdout.match(/ (\d\S*)/)?.[1]!==expected)throw new Error(`${command} version does not match editor lock`);
}
console.log('고정 도구 버전 일치');
