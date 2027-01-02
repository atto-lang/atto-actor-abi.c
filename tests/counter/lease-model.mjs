// Check the shared exploration and its deliberate faults. Model evidence only.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const {baseline,mutations}=JSON.parse(readFileSync(process.argv[2],'utf8'));
const {states,attempts,accepted,denied}=baseline;
assert.deepEqual({states,attempts,accepted,denied},{states:213,attempts:5538,accepted:1100,denied:4438});
const faults={
  stalePublication:'stale or nonmonotonic publication',
  routeRetiring:'published image is not live',
  earlyUnload:'frame retained unavailable image',
  dropParkPin:'pin conservation',
  resumeNewImage:'mixed generation within frame'
};
assert.deepEqual(Object.keys(mutations).sort(),Object.keys(faults).sort());
for(const [name,why] of Object.entries(faults)){
  assert.equal(mutations[name].why,why,name);
  assert(mutations[name].trace.length>0,name);
}
console.log('PASS deployment lease model only, 213 states, 5538 attempts and 5 negative controls');
