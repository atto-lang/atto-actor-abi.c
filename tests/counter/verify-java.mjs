import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function bytes(n){let b=Buffer.alloc(8);b.writeBigInt64LE(n);return b}
function state(n,l){
  let b=Buffer.concat([Buffer.from('ATTOST01'),Buffer.of(1),bytes(0x46fd449a4e6cedf0n),Buffer.of(2,0,1),bytes(n),Buffer.of(1),bytes(l)]);
  let h=0xcbf29ce484222325n;
  for(const v of b)h=BigInt.asUintN(64,(h^BigInt(v))*0x100000001b3n);
  return Buffer.concat([b,bytes(BigInt.asIntN(64,h))]);
}
function run(input,want){
  let r=spawnSync('java',['-cp','.','JavaTurn'],{input});
  assert.equal(r.signal,null);assert(!r.error);
  if(want){assert.equal(r.status,0,r.stderr.toString());assert.deepEqual(r.stdout,want)}
  else {assert.equal(r.status,1);assert.equal(r.stdout.length,0);assert.match(r.stderr.toString(),/IllegalArgumentException/)}
}
const a=state(202n,1000n);
run(Buffer.concat([a,bytes(0n)]),a);
run(Buffer.concat([a,bytes(1n)]),state(203n,1000n));
run(Buffer.concat([state(300n,-400n),bytes(100n)]),state(400n,-400n));
run(Buffer.concat([a,bytes(-1n)]));
run(Buffer.concat([a,bytes(1000000000n)]));
run(Buffer.concat([a,bytes(0n),Buffer.of(0)]));
run(Buffer.concat([a,bytes(0n)]).subarray(0,52));
for(let i=0;i<a.length;i++) {let b=Buffer.concat([a,bytes(1n)]);b[i]^=1;run(b)}
console.log('PASS Java test worker: 3 valid and 49 negative frames');
