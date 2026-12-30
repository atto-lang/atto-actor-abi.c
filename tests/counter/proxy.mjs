// Trusted loopback fixture for atto-proxy-workers draft v1. Exactly one
// request in flight per worker. Business IDs are separate from transport IDs.
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {once} from 'node:events';
import {fork} from 'node:child_process';
import {createServer,connect} from 'node:net';
import {readFileSync} from 'node:fs';

const nonce=()=>randomBytes(16).toString('hex');
const actorFor=epoch=>({id:'00000000000000000000000000000001',
  generation:epoch.toString(16).padStart(16,'0')});
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const limit=1048576;
function send(socket,message) {
  const body=Buffer.from(JSON.stringify(message));
  assert(body.length>0 && body.length<=limit);
  const header=Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  socket.write(Buffer.concat([header,body]));
}
async function* frames(stream) {
  const header=Buffer.alloc(4);
  let buf=header, offset=0;
  for await(const chunk of stream) {
    for(let i=0;i<chunk.length;) {
      const len=Math.min(buf.length-offset,chunk.length-i);
      chunk.copy(buf,offset,i,i+len);
      i+=len; offset+=len;
      if(offset!==buf.length) continue;
      offset=0;
      if(buf===header) {
        const size=header.readUInt32BE();
        assert(size>0 && size<=limit,'invalid frame length');
        buf=Buffer.alloc(size);
      } else {
        const message=JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(buf));
        assert.equal(message.version,1);
        assert.match(message.request_id,/^[0-9a-f]{32}$/);
        yield message;
        buf=header;
      }
    }
  }
  assert(offset===0 && buf===header,'truncated frame');
}
async function read(io) {
  const next=await io.next();
  assert(!next.done,'worker disconnected');
  return next.value;
}
function validate(reply,request) {
  const {version,request_id,actor}=request;
  assert.deepEqual(reply,{version,request_id,actor,kind:'reply',payload:reply.payload});
  assert(Number.isSafeInteger(reply.payload));
  return BigInt(reply.payload);
}

async function worker() {
  const [{port,token,epoch,artifact}]=await once(process,'message');
  const bytes=readFileSync(artifact);
  const mod=new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(mod),[]);
  const guest=new WebAssembly.Instance(mod,{}).exports;
  const socket=connect(port,'127.0.0.1');
  const hello={version:1,kind:'hello',request_id:nonce(),payload:{token,digest:digest(bytes)}};
  send(socket,hello);
  const io=frames(socket);
  assert.deepEqual(await read(io),{version:1,kind:'reply',request_id:hello.request_id,payload:1});
  const request=await read(io);
  assert.equal(request.kind,'ask');
  assert.deepEqual(request.actor,actorFor(epoch));
  const {sender,recipient,amount}=request.payload;
  assert([sender,recipient,amount].every(Number.isSafeInteger));
  const result=guest.atto_durable_transition_v1(BigInt(sender),BigInt(recipient),BigInt(amount));
  assert.equal(guest.panic_code.value,0);
  // Synchronize at the computed-but-unpublished boundary without sleeps.
  const resume=once(process,'message');
  process.send('computed');
  assert.equal((await resume)[0],'release');
  send(socket,{version:1,kind:'reply',request_id:request.request_id,
    actor:request.actor,payload:Number(result)});
  socket.end();
  process.disconnect();
}

export async function withProposal(dir,policy,proposal,whileHeld) {
  const server=createServer();
  server.maxConnections=1;
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const incoming=once(server,'connection',{signal:AbortSignal.timeout(10000)});
  const child=fork(new URL(import.meta.url),['worker'],{execArgv:[]});
  const exit=once(child,'exit');
  const watchdog=setTimeout(()=>child.kill('SIGKILL'),90000);
  child.once('exit',()=>clearTimeout(watchdog));
  let socket;
  try {
    const token=nonce();
    const computed=once(child,'message',{signal:AbortSignal.timeout(60000)});
    computed.catch(()=>{}); // handshake failure also closes the IPC channel
    child.send({port:server.address().port,token,epoch:proposal.epoch,artifact:dir+'/ledger.wasm'});
    [socket]=await incoming;
    server.close();
    socket.setTimeout(60000,()=>socket.destroy());
    const io=frames(socket);
    const hello=await read(io);
    assert.deepEqual(hello,{version:1,kind:'hello',request_id:hello.request_id,
      payload:{token,digest:digest(policy)}});
    send(socket,{version:1,kind:'reply',request_id:hello.request_id,payload:1});
    const request={version:1,kind:'ask',request_id:nonce(),actor:actorFor(proposal.epoch),
      payload:proposal};
    send(socket,request);
    assert.equal((await computed)[0],'computed');
    if(await whileHeld()==='kill') {
      assert(child.kill('SIGKILL'));
      assert.deepEqual(await exit,[null,'SIGKILL']);
    } else child.send('release');
    const result=validate(await read(io),request);
    assert((await io.next()).done,'unexpected second reply');
    socket.end();
    assert.deepEqual(await exit,[0,null]);
    return {...proposal,result};
  } finally {
    if(server.listening) server.close();
    socket?.destroy();
    if(child.exitCode===null && child.signalCode===null) child.kill();
  }
}

export async function checkFrames() {
  for(const bytes of [[0,0,0,0],[0,16,0,1],[0,0,0,5,123],[0,1]])
    await assert.rejects(read(frames([Buffer.from(bytes)])),/invalid frame length|truncated frame/);
  const request={version:1,kind:'ask',request_id:nonce(),actor:actorFor(5)};
  const reply={...request,kind:'reply',payload:42};
  for(const bad of [{request_id:nonce()},{actor:actorFor(6)},{version:2},{payload:0.5}])
    assert.throws(()=>validate({...reply,...bad},request));
  const parts=[];
  const mock={write:bytes=>parts.push(...bytes)};
  send(mock,reply); send(mock,reply);
  const io=frames([Buffer.from(parts.slice(0,2)),Buffer.from(parts.slice(2))]);
  for(let i=0;i<2;i++) assert.equal(validate(await read(io),request),42n);
}
if(process.argv[2]==='worker' && process.send) await worker();
