import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';

export function direct(dir){
  return {command:'java',args:['-jar',join(dir,'direct.jar')],files:['direct.jar'],mode:'direct-jvm-jar'};
}

export function truffle(dir,guarded=false){
  const cp=readFileSync(join(dir,'truffle.cp'),'utf8').trim();
  const mode=readFileSync(join(dir,'truffle.mode'),'utf8').trim();
  assert.equal(mode,'truffle-jvm-interpreter-only');
  assert(cp && !cp.includes('\n'));
  const files=['truffle.jar',guarded?'graal/Counter.atto':'graal/Broker.atto','truffle.mode'];
  return {command:'java',args:['--enable-native-access=ALL-UNNAMED','-Dtruffle.UseFallbackRuntime=true',
    '-cp',join(dir,'truffle.jar')+':'+cp,'GraalTurn',join(dir,files[1])],files,mode};
}
