// Single ledger, independent consumer store, trusted loopback transport.
import assert from 'node:assert/strict';
import {fork} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {DatabaseSync} from 'node:sqlite';

const [dir,role,port]=process.argv.slice(2);
function open(name) {
  const db=new DatabaseSync(dir+'/'+name+'.db');
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON');
  return db;
}
const crash=()=>process.kill(process.pid,'SIGKILL');
const pending='SELECT o.id,r.src,r.dst,r.amount,r.epoch FROM outbox o JOIN receipt r ON r.id=o.id LEFT JOIN ack a ON a.id=o.id WHERE a.id IS NULL ORDER BY o.id';
function apply(db,body) {
  const [id,src,dst,amount,epoch]=JSON.parse(body);
  assert([id,src,dst,amount,epoch].every(Number.isSafeInteger));
  assert(id>0 && src>=0 && src<4 && dst>=0 && dst<4 && src!==dst && amount>0 && epoch>0);
  assert.equal(body,JSON.stringify([id,src,dst,amount,epoch]));
  db.exec('BEGIN IMMEDIATE');
  try {
    const prior=db.prepare('SELECT body FROM inbox WHERE id=?').get(id);
    if(prior) assert.equal(prior.body,body);
    else {
      db.prepare('INSERT INTO inbox VALUES(?,?)').run(id,body);
      const update=db.prepare('UPDATE totals SET delta=delta+? WHERE id=?');
      assert.equal(update.run(-amount,src).changes,1);
      if(role==='partial') crash();
      assert.equal(update.run(amount,dst).changes,1);
    }
    db.exec('COMMIT');
  } catch(e) { db.exec('ROLLBACK'); throw e; }
  if(role==='lost') crash();
}
const encode=r=>JSON.stringify([r.id,r.src,r.dst,r.amount,r.epoch]);
async function post(p,body) {
  return fetch('http://127.0.0.1:'+p+'/',{method:'POST',body,signal:AbortSignal.timeout(5000)});
}
async function drain(db,p) {
  const rows=db.prepare(pending).all();
  for(const r of rows) {
    const body=encode(r);
    const reply=await post(p,body);
    assert.equal(reply.status,200);
    assert.equal(await reply.text(),body,'wrong acknowledgement');
    if(role==='sender') crash();
    db.prepare('INSERT INTO ack VALUES(?)').run(r.id);
  }
  return rows.length;
}
function start(mode,p='') {
  const worker=fork(new URL(import.meta.url),[dir,mode,String(p)],{execArgv:[]});
  const timer=setTimeout(()=>worker.kill('SIGTERM'),60000);
  worker.once('exit',()=>clearTimeout(timer));
  return worker;
}
if(role==='sender') {
  await drain(open('ledger'),port);
  assert.fail('expected sender crash');
} else if(role) {
  const db=open('consumer');
  db.exec(`CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY,body TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS totals(id INTEGER PRIMARY KEY,delta INTEGER NOT NULL) STRICT;
    INSERT OR IGNORE INTO totals VALUES(0,0),(1,0),(2,0),(3,0);`);
  const server=createServer(async(req,res)=>{
    try {
      let body='';
      for await(const chunk of req) { body+=chunk; assert(body.length<=256); }
      apply(db,body);
      res.end(role==='wrong'?'[]':body);
    } catch { res.writeHead(409).end(); }
  });
  server.listen(0,'127.0.0.1',()=>process.send(server.address().port));
  process.on('disconnect',()=>server.close(()=>db.close()));
} else {
  const db=open('ledger');
  db.exec('CREATE TABLE ack(id INTEGER PRIMARY KEY REFERENCES outbox(id)) STRICT');
  const rows=db.prepare(pending).all();
  assert.equal(rows.length,120);
  for(const mode of ['partial','lost','wrong','normal','restart']) {
    const child=start(mode);
    const exit=once(child,'exit');
    try {
      const [p]=await Promise.race([once(child,'message'),exit.then(()=>{throw Error('early exit')})]);
      if(mode==='partial'||mode==='lost') {
        await assert.rejects(drain(db,p),/fetch failed/);
        assert.deepEqual(await exit,[null,'SIGKILL']);
      } else if(mode==='wrong') {
        await assert.rejects(drain(db,p),/wrong acknowledgement/);
      } else if(mode==='normal') {
        assert.deepEqual(await once(start('sender',p),'exit'),[null,'SIGKILL']);
        assert.equal(db.prepare(pending).all().length,120);
        assert.equal(await drain(db,p),120);
      } else {
        const reopened=open('ledger');
        assert.equal(await drain(reopened,p),0);
        reopened.close();
        const replay=await post(p,encode(rows[0]));
        assert.equal(replay.status,200);
        assert.equal(await replay.text(),encode(rows[0]));
        const conflict=await post(p,encode({...rows[0],amount:rows[0].amount+1}));
        assert.equal(conflict.status,409);
      }
      if(child.connected) child.disconnect();
      if(mode!=='partial' && mode!=='lost') assert.deepEqual(await exit,[0,null]);
    } finally { if(child.connected) child.kill(); }
    const sink=open('consumer');
    const count=mode==='partial'?0:mode==='lost'||mode==='wrong'?1:120;
    assert.equal(db.prepare(pending).all().length,count===120?0:120);
    assert.deepEqual(sink.prepare('SELECT body FROM inbox ORDER BY id').all().map(r=>r.body),
      rows.slice(0,count).map(encode));
    const expected=[0,0,0,0];
    for(const r of rows.slice(0,count)) { expected[r.src]-=r.amount; expected[r.dst]+=r.amount; }
    assert.deepEqual(sink.prepare('SELECT delta FROM totals ORDER BY id').all().map(r=>r.delta),expected);
    sink.close();
  }
  db.close();
  console.log('PASS loopback outbox: 120 effects, 3 SIGKILLs, wrong ACK and conflicting replay rejected');
}
