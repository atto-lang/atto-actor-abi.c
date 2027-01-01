// A single durable ledger's deterministic application of committed Theatre
// commands. No execution or acknowledgement from an uncommitted proposal.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const [dir,mode]=process.argv.slice(2);
const bytes=readFileSync(join(dir,'ledger.wasm'));
const digest=createHash('sha256').update(bytes).digest('hex');
const module=new WebAssembly.Module(bytes);
assert.deepEqual(WebAssembly.Module.imports(module),[]);
const move=(owner,epoch,rev,next)=>['move',owner,epoch,rev,next,digest];
const pay=(owner,epoch,rev,id,amount)=>['pay',owner,epoch,rev,id,amount];
const commands=[
  pay('A',1,0,1,100),
  move('A',1,1,'B'),
  pay('A',1,1,2,700), // queued by previous owner
  pay('A',1,1,1,100), // even a replay requires current ownership
  pay('B',2,1,1,100), // lost acknowledgement
  pay('B',2,1,1,101), // payload conflict
  pay('B',2,0,2,700), // old snapshot
  pay('B',2,1,2,700),
  move('B',2,1,'A'), // stale handoff
  move('B',2,2,'A'),
  pay('A',1,2,3,25), // ABA: same owner, old activation
  pay('A',3,2,3,25),
  pay('A',3,3,4,20000)
];
const rejected=pay('A',1,1,99,999);
const encode=x=>JSON.stringify(x);
function replay(log) {
  const guest=new WebAssembly.Instance(module,{}).exports;
  const receipts=new Map(), effects=[], results=[];
  let owner='A', epoch=1, rev=0, a=20000n, b=20000n;
  function apply(entry) {
    const [op,node,term,base,id,value]=entry;
    if(node!==owner || term!==epoch) return 'fenced';
    if(op==='move') {
      if(base!==rev) return 'stale';
      if(value!==digest || !['A','B'].includes(id) || id===owner) return 'invalid';
      owner=id; epoch++;
      return 'moved';
    }
    assert.equal(op,'pay');
    assert(Number.isSafeInteger(id) && id>0 && Number.isSafeInteger(value));
    const prior=receipts.get(id);
    if(prior) return prior.value===value?prior.reply:'conflict';
    if(base!==rev) return 'stale';
    const result=guest.atto_durable_transition_v1(a,b,BigInt(value));
    assert.equal(guest.panic_code.value,0);
    if(result<0n) return 'denied';
    const nextA=result>>16n, nextB=result&65535n;
    assert.equal(nextA,a-BigInt(value));
    assert.equal(nextB,b+BigInt(value));
    assert.equal(nextA+nextB,40000n);
    a=nextA; b=nextB; rev++;
    const reply=Number(a);
    receipts.set(id,{value,reply});
    effects.push(id);
    return reply;
  }
  for(const raw of log) results.push(apply(JSON.parse(raw)));
  return {owner,epoch,rev,a,b,effects,results};
}
const expected={owner:'A',epoch:3,rev:3,a:19175n,b:20825n,effects:[1,2,3],
  results:[19900,'moved','fenced','fenced',19900,'conflict','stale',19200,
    'stale','moved','fenced',19175,'denied']};
const log=commands.map(encode);
const minority=encode(rejected);
function verify(histories) {
  assert.equal(histories.length,5);
  for(const applied of histories) {
    assert.deepEqual(applied,log);
    assert.deepEqual(replay(applied),expected);
  }
}
if(mode==='plan') {
  writeFileSync(join(dir,'plan.json'),JSON.stringify({log,minority}),{flag:'wx'});
} else if(mode==='committed') {
  verify(JSON.parse(readFileSync(join(dir,'applied.json'),'utf8')));
  console.log('PASS Theatre Raft: compiled Atto replay from five recovered voter histories');
} else {
  assert.equal(mode,'model');
  assert.deepEqual(replay(log),expected);
  for(let cut=0;cut<=log.length;cut++) {
    const before=replay(log.slice(0,cut));
    assert.equal(before.a+before.b,40000n);
    assert.equal(before.rev,before.effects.length);
  }
  assert.equal(replay([log[0],encode([...commands[1].slice(0,5),'wrong'])]).owner,'A');
  const histories=Array.from({length:5},()=>log);
  verify(histories);
  for(let i=0;i<5;i++) for(const bad of [log.slice(0,-1),[log[0],minority,...log.slice(1)]]) {
    const corrupted=histories.slice(); corrupted[i]=bad;
    assert.throws(()=>verify(corrupted),assert.AssertionError);
  }
  console.log('PASS compiled ledger replay model: 14 prefixes, 10 rejected histories, ABA and duplicate checks');
}
