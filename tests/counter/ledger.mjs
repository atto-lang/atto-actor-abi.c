// Single-host broker test. Each account has monotonically increasing credit
// and debit totals (integer minor units). The store serializes publication.
import assert from 'node:assert/strict';
import {fork, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath, pathToFileURL} from 'node:url';

const [dir,root,mode,slot]=process.argv.slice(2);
const {compile_durable_counter_image:compile}=
  await import(pathToFileURL(root+'/src/durable-counter-image.mjs'));
const hash=(...parts)=>parts.reduce((h,p)=>h.update(p),createHash('sha256')).digest('hex');
const originalPolicy=readFileSync(dir+'/ledger.wasm');
// A valid custom section changes only artifact identity, preserving behavior.
const policyBytes=mode==='changed-policy'
  ? Buffer.concat([originalPolicy,Buffer.of(0,2,1,120)]) : originalPolicy;
const policyModule=new WebAssembly.Module(policyBytes);
assert.deepEqual(WebAssembly.Module.imports(policyModule),[]);
const policy=new WebAssembly.Instance(policyModule).exports;
function decide(sender,recipient,amount) {
  const result=policy.atto_durable_transition_v1(sender,recipient,amount);
  assert.equal(policy.panic_code.value,0);
  return result;
}
function checkPolicy() {
  const extremes=[-(1n<<63n),-1n,0n,1n,39999n,40000n,40001n,(1n<<63n)-1n];
  for(const a of extremes) for(const b of extremes) for(const d of extremes) {
    const invalid=a<0n || b<0n || a+b>40000n || d<=0n;
    const expected=invalid?-1n:d>a?-2n:((a-d)<<16n)|(b+d);
    assert.equal(decide(a,b,d),expected);
  }
  for(let a=0n;a<=40000n;a++) {
    const b=40000n-a;
    assert.equal(decide(a,b,a+1n),-2n);
    if(a>0n) {
      assert.equal(decide(a,b,a),40000n);
      assert.equal(decide(a,b,1n),((a-1n)<<16n)|(b+1n));
    }
  }
  console.log('PASS Atto ledger policy: 120513 boundary and extreme cases');
}
const images=[null];
for(const extra of ['', 'state limit: int = 1000;']) {
  const c=compile(`define durable actor Counter as
    state count: int = 0; ${extra}
    receive(ActorMail<int> mail) -> void { self.count = self.count + mail.value; }
  end`);
  const guest=await import('data:text/javascript;base64,'+Buffer.from(c.module_source).toString('base64'));
  images.push({guest,digest:hash(hash(c.module_source),hash(policyBytes))});
}
const wasm=readFileSync(dir+'/counter.wasm');
const module=new WebAssembly.Module(wasm);
assert.deepEqual(WebAssembly.Module.imports(module),[]);
const native=new WebAssembly.Instance(module,{}).exports;
const wasmRoute={guest:images[2].guest,digest:hash(images[2].digest,wasm)};
// Epochs 2 through 5 deliberately use identical code across restarts.
const routes=[null,images[1],wasmRoute,wasmRoute,wasmRoute,wasmRoute,images[2]];
const db=new DatabaseSync(dir+'/ledger.db');
db.exec('PRAGMA busy_timeout=15000; PRAGMA foreign_keys=ON');
assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode,'wal');
db.exec('PRAGMA synchronous=FULL');
const get=(sql,...args)=>db.prepare(sql).get(...args);
const run=(sql,...args)=>db.prepare(sql).run(...args);
function tx(f) {
  db.exec('BEGIN IMMEDIATE');
  try { const result=f(); db.exec('COMMIT'); return result; }
  catch(e) { if(db.isTransaction) db.exec('ROLLBACK'); throw e; }
}
function crash(){process.kill(process.pid,'SIGKILL');}
function owned(epoch) {
  const row=get('SELECT * FROM route WHERE id=1');
  assert(row.epoch===epoch && row.digest===routes[epoch].digest,'stale owner');
  return routes[epoch].guest;
}
const word=n=>{const b=Buffer.alloc(8); b.writeBigUInt64LE(n); return b;};
function migrate(snapshot) {
  const [count]=images[1].guest.atto_decode_state_v1(snapshot);
  const input=Buffer.concat([Buffer.of(0),...images.slice(1).map(i=>Buffer.from(i.digest,'hex')),
    word(count),word(1000n)]);
  const r=spawnSync(dir+'/gate',[],{input,timeout:10000});
  assert.ifError(r.error);
  assert.equal(r.status,0);
  assert.equal(r.stdout.length,16);
  const after=images[2].guest.atto_encode_state_v1(r.stdout.readBigInt64LE(0),r.stdout.readBigInt64LE(8));
  assert.deepEqual(images[2].guest.atto_decode_state_v1(after),[count,1000n]);
  return after;
}
function handoff(epoch,abort=false) {
  tx(()=>{
    owned(epoch);
    if(epoch===1) {
      for(const row of db.prepare('SELECT * FROM account ORDER BY id').all()) {
        run('UPDATE account SET credit=?,debit=? WHERE id=?',migrate(row.credit),migrate(row.debit),row.id);
        if(abort) crash();
      }
    }
    assert.equal(run('UPDATE route SET epoch=?,digest=? WHERE id=1 AND epoch=? AND digest=?',
      epoch+1,routes[epoch+1].digest,epoch,routes[epoch].digest).changes,1);
  });
}
function add(epoch,g,snapshot,amount) {
  if(routes[epoch]!==wasmRoute) return g.apply_counter(snapshot,amount);
  const [count,limit]=g.atto_decode_state_v1(snapshot);
  const next=native.atto_durable_transition_v1(count,1n,amount);
  assert.equal(native.panic_code.value,0);
  assert.equal(next,count+amount);
  return g.atto_encode_state_v1(next,limit);
}
function balance(g,row) {
  const count=s=>g.atto_decode_state_v1(s)[0];
  return count(row.credit)-count(row.debit);
}
function command(id) {
  const from=(id*7)%4;
  return [id,from,(from+1+(id%3))%4,1+((id*13)%97)];
}
function revision() {
  // Append-only receipts, exactly one per committed transfer in this fixture.
  return get('SELECT count(*) AS n FROM receipt').n;
}
function prepare(epoch,id) {
  return tx(()=>{
    const g=owned(epoch);
    const [_,from,to,amount]=command(id);
    const read=key=>Number(balance(g,get('SELECT * FROM account WHERE id=?',key)));
    return {epoch,revision:revision(),id,from,to,amount,sender:read(from),recipient:read(to)};
  });
}
function transfer(epoch,request,fault='',proposal=null) {
  const reply=tx(()=>{
    const g=owned(epoch);
    const [id,from,to,amount]=request;
    assert(request.length===4 && request.every(Number.isSafeInteger) && id>0 &&
      from>=0 && from<4 && to>=0 && to<4 && from!==to && amount>0,'invalid command');
    const prior=get('SELECT * FROM receipt WHERE id=?',id);
    if(prior) {
      assert(prior.src===from && prior.dst===to && prior.amount===amount,'conflicting retry');
      return prior;
    }
    const src=get('SELECT * FROM account WHERE id=?',from);
    const dst=get('SELECT * FROM account WHERE id=?',to);
    const delta=BigInt(amount);
    if(proposal) {
      assert.equal(proposal.epoch,epoch);
      assert.deepEqual([proposal.id,proposal.from,proposal.to,proposal.amount],request);
      assert.equal(proposal.revision,revision(),'stale revision');
    }
    const result=proposal?proposal.result:decide(balance(g,src),balance(g,dst),delta);
    assert(result!==-2n,'insufficient balance');
    assert(result>=0n,'invalid ledger state or amount');
    const remaining=result>>16n;
    const received=result&65535n;
    const debit=add(epoch,g,src.debit,delta);
    const credit=add(epoch,g,dst.credit,delta);
    // Independently produced counter snapshots must agree before either write.
    assert.equal(balance(g,{...src,debit}),remaining);
    assert.equal(balance(g,{...dst,credit}),received,'credit mismatch');
    assert.equal(run('UPDATE account SET debit=? WHERE id=?',debit,from).changes,1);
    if(fault==='debit') crash();
    assert.equal(run('UPDATE account SET credit=? WHERE id=?',credit,to).changes,1);
    run('INSERT INTO receipt(id,src,dst,amount,remaining,received,epoch) VALUES(?,?,?,?,?,?,?)',
        id,from,to,amount,remaining,received,epoch);
    run('INSERT INTO outbox VALUES(?)',id);
    if(fault==='before') crash();
    return get('SELECT * FROM receipt WHERE id=?',id);
  });
  if(fault==='after') crash();
  return reply;
}
function verify(epoch,n) {
  const g=owned(epoch);
  const rows=db.prepare('SELECT * FROM receipt ORDER BY seq').all();
  assert.equal(rows.length,n);
  const credits=Array(4).fill(10000), debits=Array(4).fill(0);
  const seen=new Set();
  for(const r of rows) {
    assert(!seen.has(r.id) && r.id>=1 && r.id<=n);
    seen.add(r.id);
    assert.deepEqual([r.id,r.src,r.dst,r.amount],command(r.id));
    assert.equal(r.epoch,r.id<=40?1:r.id===41?4:r.id<=80?5:6);
    debits[r.src]+=r.amount;
    credits[r.dst]+=r.amount;
    assert.equal(r.remaining,credits[r.src]-debits[r.src]);
    assert(r.remaining>=0);
    assert.equal(r.received,credits[r.dst]-debits[r.dst]);
    assert.deepEqual(transfer(epoch,command(r.id)),r);
  }
  let sum=0n;
  for(let id=0;id<4;id++) {
    const row=get('SELECT * FROM account WHERE id=?',id);
    for(const [snap,value] of [[row.credit,credits[id]],[row.debit,debits[id]]])
      assert.deepEqual(g.atto_decode_state_v1(snap),epoch===1?[BigInt(value)]:[BigInt(value),1000n]);
    sum+=balance(g,row);
  }
  assert.equal(sum,40000n);
  assert.equal(get('SELECT count(*) n FROM outbox').n,n);
  assert.equal(get('PRAGMA foreign_key_check'),undefined);
  assert.equal(get('PRAGMA integrity_check').integrity_check,'ok');
}
function child(name,epoch,signal=null) {
  const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),dir,root,name,String(epoch)],
    {encoding:'utf8',timeout:30000});
  assert.ifError(r.error);
  assert.equal(r.signal,signal,r.stderr);
  assert.equal(r.status,signal?null:0,r.stderr);
}
async function race(epoch) {
  const workers=[0,1].map(i=>fork(fileURLToPath(import.meta.url),[dir,root,'race',String(epoch),String(i)],
    {execArgv:[],timeout:30000}));
  try {
    const complete=Promise.all(workers.map(w=>new Promise((resolve,reject)=>{
      w.once('error',reject);
      w.once('exit',(code,signal)=>code===0?resolve():reject(new Error('worker exit '+(signal??code))));
    })));
    const ready=Promise.all(workers.map(w=>new Promise(resolve=>w.once('message',resolve))));
    await Promise.race([ready,complete]);
    for(const w of workers) w.send('start');
    await complete;
  } finally { for(const w of workers) if(w.exitCode===null) w.kill(); }
}
if(mode==='race') {
  const start=new Promise(resolve=>process.once('message',resolve));
  process.send('ready');
  assert.equal(await start,'start');
  const epoch=Number(slot);
  for(let i=0;i<40;i++) transfer(epoch,command((epoch===1?0:epoch===5?40:80)+(process.argv[6]==='0'?i+1:40-i)));
  process.disconnect();
} else if(mode==='upgrade') handoff(1,true);
else if(mode==='changed-policy') {
  assert.equal(decide(10n,0n,1n),(9n<<16n)|1n);
  for(const id of [1,121])
    assert.throws(()=>transfer(Number(slot),command(id)),/stale owner/);
}
else if(mode==='handoff') handoff(Number(slot));
else if(mode==='reopen') verify(Number(slot),120);
else if(mode) transfer(Number(slot),command(41),mode);
else {
  checkPolicy();
  db.exec(`CREATE TABLE route(id INTEGER PRIMARY KEY CHECK(id=1),epoch INTEGER,digest TEXT) STRICT;
    CREATE TABLE account(id INTEGER PRIMARY KEY,credit BLOB,debit BLOB) STRICT;
    CREATE TABLE receipt(seq INTEGER PRIMARY KEY,id INTEGER UNIQUE NOT NULL,src INTEGER,dst INTEGER,
      amount INTEGER CHECK(amount>0),remaining INTEGER CHECK(remaining>=0),received INTEGER,epoch INTEGER) STRICT;
    CREATE TABLE outbox(id INTEGER PRIMARY KEY REFERENCES receipt(id)) STRICT;`);
  run('INSERT INTO route VALUES(1,1,?)',routes[1].digest);
  const g=images[1].guest;
  for(let i=0;i<4;i++) run('INSERT INTO account VALUES(?,?,?)',i,g.atto_encode_state_v1(10000n),g.atto_initial_state_v1());
  await race(1);
  child('changed-policy',1);
  verify(1,40);
  child('upgrade',1,'SIGKILL');
  verify(1,40);
  child('handoff',1);
  assert.throws(()=>transfer(1,command(1)),/stale owner/);
  assert.throws(()=>transfer(1,command(41)),/stale owner/);
  let epoch=2;
  for(const fault of ['debit','before','after']) {
    child(fault,epoch,'SIGKILL');
    child('handoff',epoch);
    assert.throws(()=>transfer(epoch,command(1)),/stale owner/);
    assert.throws(()=>transfer(epoch,command(42)),/stale owner/);
    assert.throws(()=>handoff(epoch),/stale owner/);
    verify(++epoch,fault==='after'?41:40);
  }
  child('changed-policy',5);
  await race(5);
  verify(5,80);
  const {withProposal,checkFrames}=await import('./proxy.mjs');
  await checkFrames();
  const commit=p=>transfer(p.epoch,command(p.id),'',p);
  // Let epoch 5 compute before the route changes. Epoch 6 must be able
  // to publish while the old process is still waiting on its reply.
  const old=await withProposal(dir,policyBytes,prepare(5,81),async()=>{
    child('handoff',5);
    // ID 86 touches accounts 2 and 1, disjoint from ID 81 (3 and 0).
    const delayed=await withProposal(dir,policyBytes,prepare(6,86),async()=>{
      const fresh=await withProposal(dir,policyBytes,prepare(6,81),async()=>{});
      assert.throws(()=>commit({...fresh,result:fresh.result+1n}),/credit mismatch/);
      assert.equal(revision(),80);
      assert.equal(commit(fresh).id,81);
    });
    assert.throws(()=>commit(delayed),/stale revision/);
    assert.equal(revision(),81);
  });
  assert.throws(()=>commit(old),/stale owner/);
  assert.throws(()=>transfer(5,command(82)),/stale owner/);
  await assert.rejects(withProposal(dir,policyBytes,prepare(6,82),async()=>'kill'),
    /worker disconnected/);
  verify(6,81);
  const retry=await withProposal(dir,policyBytes,prepare(6,82),async()=>{});
  assert.equal(commit(retry).id,82);
  assert.deepEqual(commit(retry),transfer(6,command(82)));
  verify(6,82);
  console.log('PASS Proxy v1 loopback: delayed owner, stale revision, mismatched proposal, SIGKILL and replay');
  assert.throws(()=>transfer(5,command(41)),/stale owner/);
  assert.throws(()=>transfer(6,[41,0,1,999]),/conflicting retry/);
  assert.throws(()=>transfer(6,[121,0,1,100000]),/insufficient balance/);
  for(const bad of [[121,1,1,5],[121,0,1,-3],[121,1,2,0],[121,1,99,1]])
    assert.throws(()=>transfer(6,bad),/invalid command/);
  await race(6);
  child('reopen',6);
  console.log('PASS ledger: 4 accounts, 120 transfers, 40000 minor units, 6 epochs, 4 SIGKILLs, JS/Wasm/JS');
}
db.close();
