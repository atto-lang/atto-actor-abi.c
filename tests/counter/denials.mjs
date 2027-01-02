// Run after building the valid workers. The isolated working directory must
// contain only the input files after each refused compilation.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {inputs} from './adapter.mjs';
import {truffle} from './jvm-workers.mjs';

const [root,...names]=process.argv.slice(2);
const {compile_durable_counter_actor_v1:compile}=await import(pathToFileURL(root+'/src/transpile-worker.mjs'));
const guarded=names[0]==='--guarded';
if(guarded)names.shift();
const source=guarded?inputs.block:inputs.transition;
const actor=guarded?'Counter.atto':'Broker.atto';
const schema=guarded?'Checkpoint.atto':'BrokerSchema.atto';
const codec=guarded?readFileSync(new URL(schema,import.meta.url),'utf8'):inputs.codec;
assert.equal(compile(source).guest_abi,'atto.js.durable.counter.v1');
const guard='self.handle_state(critical-write |s| -> { s.count = s.count + mail.value; });';
// Keep the ten shared mutations, plus a wrong field that is not a type keyword.
const cases=guarded?[
  ['volatile',source.replace('durable actor','actor')],
  ['persistent',source.replace('durable actor','persistent actor')],
  ['initial',source.replace('count: 0','count: 1')],
  ['mail-type',source.replace('ActorMail<int>','ActorMail<bool>')],
  ['undeclared',source.replace('s.count','s.other')],
  ['extra',source.replace('mail.value;', 'mail.value; set s.count += mail.value;')],
  ['read_guard_write',source.replace('critical-write','critical-read')],
  ['direct_field',source.replace('s.count','self.count')],
  ['direct_read',source.replace('+=','<- self.count +')],
  ['missing_write_effect',source.replace(' using state.write','')],
  ['read_effect',source.replace('state.write','state.read')],
  ['return_arrow',source.replace('): void',') -> void')],
  ['implicit',source.replace('set ','')],
  ['assignment',source.replace('+=','= s.count +')],
  ['split_add',source.replace('+=','+ =')],
  ['split_arrow',source.replace('+=','< - s.count +')],
  ['await_inside_guard',source.replace('mail.value;', 'mail.value; await work();')],
  ['state_view_escape',source.replace('mail.value;', 'mail.value; return s;')],
]:[
  ['volatile',source.replace('durable actor','actor')],
  ['initial',source.replace('= 0;','= 1;')],
  ['operation',source.replace('s.count + mail.value','s.count - mail.value')],
  ['mail-type',source.replace('ActorMail<int>','ActorMail<bool>')],
  ['field',source.replace('s.count =','s.unknown =')],
  ['undeclared',source.replace('s.count =','s.other =')],
  ['extra',source.replace('+ mail.value;','+ mail.value; s.count = 0;')],
  ['read-write',source.replace('critical-write','critical-read')],
  ['direct',source.replace(guard,'self.count = self.count + mail.value;')],
  ['direct-read',source.replace('= s.count','= self.count')],
  ['trailing',source+'\npub fnc main()->int {return 0;}']
];
const env=process.env;
const commands={
  llvm:[resolve('emit'),actor,schema],
  java:['java','-cp',resolve('compiler-java'),'Emit','.',...(guarded?['guarded']:[])],
  forge:[env.FORGE_SCALAR,'--durable-counter-actor-v1',actor,'-o','out.cpp'],
  cranelift:[env.ATTO_CRANELIFT_COMPILER,'emit-durable-counter-object',actor],
  rs:[resolve('rust/debug/attoc'),'--durable-counter-actor-v1',actor,'-o','out.wasm'],
  net:[env.ATTO_NET_COMPILER,'emit-durable-counter-v1',actor,'--out','out.cs']
};
if(names.includes('graal')){
  const {command,args}=truffle(process.cwd());
  commands.graal=[command,...args.slice(0,-1),actor];
}
assert.equal(new Set(names).size,names.length);
if(guarded||env.ATTO_REQUIRE_EIGHT_GUESTS==='1'){
  assert.deepEqual([...names].sort(),['cranelift','forge','graal','java','llvm','net','rs']);
}
const abi=/\bE_DURABLE_COUNTER_ACTOR_ABI\b/;
const sealed=/\bE_SEALED\b/;
for(const [id,bad] of cases){
  assert.notEqual(bad,source,id);
  const direct=id.startsWith('direct');
  assert.throws(()=>compile(bad),direct?sealed:abi,id);
  for(const name of names){
    const [command,...args]=commands[name];
    assert(command,name+' compiler required');
    const cwd=mkdtempSync(resolve('denial-'));
    try{
      const files={[actor]:bad,[schema]:codec};
      if(!guarded)files['Counter.atto']=inputs.block;
      for(const [path,contents] of Object.entries(files))writeFileSync(join(cwd,path),contents);
      const r=spawnSync(command,args,{cwd,timeout:30000,maxBuffer:1<<20,encoding:'utf8'});
      const label=name+' '+id+' '+r.stderr;
      assert.ifError(r.error);
      assert.equal(r.signal,null,label);
      assert.equal(r.status,name==='forge'?2:1,label);
      assert.equal(r.stdout,'',label);
      let diagnostic=direct?sealed:abi;
      // The pinned .NET lexer stops at the reserved type name in s.unknown.
      // The s.other mutation above must reach the Counter-specific check.
      if(name==='net' && id==='field'){
        diagnostic=/^oresnet: any\/unknown requires tagged opaque-value ABI and Native AOT runtime descriptors\s*$/;
      }
      if(name==='rs'){
        diagnostic=guarded ? ({
          read_guard_write:/\bE_(STATE_BORROW|EFFECT)\b/,
          await_inside_guard:/\bE_(STATE_BORROW|SUSPEND|EFFECT|DURABLE_COUNTER_ACTOR_ABI)\b/,
          state_view_escape:/\bE_(STATE_BORROW|STATE_ACCESS|DURABLE_COUNTER_ACTOR_ABI)\b/,
        })[id]??abi : ({'read-write':/\bE_STATE_BORROW\b/,'direct-read':/\bE_STATE_ACCESS\b/})[id]??abi;
      }
      assert.match(r.stderr,diagnostic,label);
      assert.deepEqual(readdirSync(cwd).sort(),Object.keys(files).sort(),label);
      for(const [path,contents] of Object.entries(files))assert.equal(readFileSync(join(cwd,path),'utf8'),contents,label);
    }finally{rmSync(cwd,{recursive:true,force:true});}
  }
}
console.log('PASS '+(names.length+1)*cases.length+' compiler rejections without a guest artifact for js '+names.join(' '));
