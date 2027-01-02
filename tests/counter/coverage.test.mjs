import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {test} from 'node:test';
import {coverage,registry,validateRegistry} from './coverage.mjs';

test('Counter compiler inventory and checkout revisions',()=>{
  validateRegistry(registry);
  const workflow=readFileSync(new URL('../../.github/workflows/abi.yml',import.meta.url),'utf8');
  const pins=new Map(registry.filter(r=>r.status==='required').map(r=>[r.name,r.commit]));
  const seen=new Set();
  for(const [,name,sha] of workflow.matchAll(/^ +repository: atto-lang\/atto-source\.(\S+)\s+ref: (\S+)/gm)){
    assert.equal(sha,pins.get(name),name);
    seen.add(name);
  }
  assert.deepEqual(seen,new Set(pins.keys()));
  if(process.env.ATTO_COUNTER_DEPS){
    for(const [name,sha] of pins){
      const cwd=resolve(process.env.ATTO_COUNTER_DEPS,'atto-source.'+name);
      const git=(...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
      assert.equal(git('rev-parse','--show-toplevel'),cwd);
      assert.equal(git('rev-parse','HEAD'),sha,name);
      assert.equal(git('status','--porcelain'),'',name+' checkout modified');
    }
  }
});

test('reject dropped, duplicated, relabelled and malformed compiler entries',()=>{
  for(const mutate of [
    rows=>rows.pop(),
    rows=>rows.push(rows[0]),
    rows=>rows.find(r=>r.name==='rs').name='rust',
    rows=>rows.find(r=>r.name==='mini').status='required',
    rows=>rows.find(r=>r.name==='net').commit='main',
    rows=>rows.find(r=>r.name==='graal').commit=rows.find(r=>r.name==='java').commit,
    rows=>rows[0].passed=true
  ]){
    const copy=structuredClone(registry);
    mutate(copy);
    assert.throws(()=>validateRegistry(copy),assert.AssertionError);
  }
});

test('only exact per-worker frame counts and directed pairs qualify',()=>{
  const names=registry.filter(r=>r.status==='required').map(r=>r.name);
  const frames=Object.fromEntries(names.map(n=>[n,65]));
  const pairs=names.flatMap(a=>names.map(b=>a+'->'+b));
  const modes={js:'node-module',llvm:'native-object',forge:'native-cpp',net:'nativeaot',
    rs:'node-wasm',cranelift:'native-object',java:'direct-jvm-jar',graal:'truffle-jvm-interpreter-only'};
  const result=coverage('all',frames,pairs,modes);
  assert.equal(result.pairs.length,64);
  assert.equal(Object.values(result.frames).reduce((a,b)=>a+b),520);
  assert.equal(result.fullGuestAOT,'NOT_EXECUTED');
  assert.throws(()=>coverage('all',frames,pairs,{...modes,graal:modes.java}));
  assert.throws(()=>coverage('all',frames,pairs,{...modes,java:modes.graal}));
  assert.throws(()=>coverage('all',{...frames,java:64},pairs,modes));
  assert.throws(()=>coverage('all',frames,pairs.slice(1),modes));
  assert.throws(()=>coverage('all',frames,pairs.with(0,pairs[1]),modes));
  assert.throws(()=>coverage('forge',frames,pairs,modes));
  delete frames.graal;
  assert.throws(()=>coverage('all',frames,pairs,modes));
});

test('guarded workflow verifies a separate revision and tree per required compiler',()=>{
  const file=readFileSync(new URL('../../.github/workflows/guarded.yml',import.meta.url),'utf8');
  const checkouts=file.split('      - uses: ').filter(part=>part.includes('repository: atto-lang/atto-source.'));
  const names=[];
  for(const part of checkouts){
    const [,name,ref]=part.match(/repository: atto-lang\/atto-source\.(\S+)\s+ref: ([a-f0-9]{40})\s/);
    assert(part.includes('path: deps/atto-source.'+name+'\n'));
    assert(part.includes('test "$(git rev-parse HEAD)" = '+ref+'\n'));
    assert.match(part,/test "\$\(git rev-parse HEAD\^\{tree\}\)" = [a-f0-9]{40}\s/);
    assert(part.includes('persist-credentials: false'));
    names.push(name);
  }
  assert.deepEqual(names.sort(),registry.filter(r=>r.status==='required').map(r=>r.name).sort());
});
