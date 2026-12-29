import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
function frame(n,delta) {
 const a=Buffer.alloc(53);a.write('ATTOST01');a[8]=1;a.writeBigUInt64LE(0x46fd449a4e6cedf0n,9);
 a[17]=2;a[19]=1;a[28]=1;a.writeBigInt64LE(BigInt(n),20);a.writeBigInt64LE(1000n,29);
 let h=14695981039346656037n;
 for (const x of a.subarray(0,37)) h=((h^BigInt(x))*1099511628211n)&0xffffffffffffffffn;
 a.writeBigUInt64LE(h,37);a.writeBigInt64LE(BigInt(delta),45);
 return a;
}
function run(input,out) {
 const r=spawnSync(process.execPath,['wasm-turn.mjs','counter.wasm'],{input});
 if(out){assert.equal(r.status,0,r.stderr.toString());assert.deepEqual(r.stdout,out.subarray(0,45));}
 else{assert.notEqual(r.status,0);assert.equal(r.stdout.length,0);}
}
run(frame(200,0),frame(200,0));
run(frame(200,1),frame(201,0));
run(frame(999999999,1),frame(1000000000,0));
run(frame(1000000000,1));run(frame(1,-1));
const x=frame(200,1);x[20]^=1;
run(x);run(frame(1,1).subarray(0,52));run(Buffer.alloc(54));
console.log('3 positive and 5 negative Rust/Wasm round checks passed');
