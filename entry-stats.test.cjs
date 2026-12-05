// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const {simulate}=require('./core.js');
const {compare}=require('./entry-stats.js');

function fixture(steps,live=false){
  const points=Array.from({length:199},()=>[0]).concat(steps);
  const bars=points.map(([,o=100,h=o,l=o])=>({o,h,l,c:o}));
  const scores=points.map(([All],i)=>({All,n:i+1}));
  if(live)scores.pop();
  return {...simulate(bars,scores,points.map(()=>1)),live};
}

test('stop, immediate repeat, reversal and stop on the same bar',()=>{
  const steps=[[1],[1,100,100,96],[-1],[0,102,106,102]];
  const m=fixture(steps,true),before=structuredClone(m);
  const s=compare(m);
  assert.deepEqual([...s.entries.values()].map(v=>v.type),[1,2,3]);
  assert.deepEqual(s.stats[0],{n:2,wins:1,share:50,mean:-0.5,median:-0.5});
  assert.equal(s.entries.get(202).pending,true);
  assert.equal(s.entries.get(202).result,null);
  assert.equal(s.stats[3].n,0);
  assert.deepEqual(m,before);
  const closed=fixture(steps);
  assert.equal(compare(closed).stats[0].n,3);
  assert.equal(compare(closed,1).stats[0].n,2);
  const shorts=compare(closed,-1);
  assert.equal(shorts.stats[3].n,1);
  assert.equal(shorts.entries.size,1);
  assert.ok(shorts.stats[3].mean<0);
});
test('immediate repeat after trailing exit, open position is labelled only',()=>{
  const s=compare(fixture([[1],[1,100,106,100],[1]]));
  assert.equal(s.entries.get(201).type,2);
  assert.equal(s.entries.get(201).result,null);
  assert.equal(s.stats[0].n,1);
  assert.equal(s.stats[1].mean,4);
});
test('delayed or opposite entry after a stop is ordinary',()=>{
  const m=fixture([[1],[0,100,100,96],[1],[-1,100,100,96],[0]]);
  assert.deepEqual([...compare(m).entries.values()].map(v=>v.type),[1,1,1]);
});
test('break-even is not a win, short profit is positive, median and mean differ',()=>{
  const s=compare(fixture([[-1],[1],[-1],[1],[0,98]]));
  assert.equal(s.stats[0].n,3);
  assert.equal(s.stats[0].wins,1);
  assert.equal(s.stats[0].median,0);
  assert.equal(s.stats[0].mean,2/3);
  assert.equal(s.entries.get(202).result,2);
});
test('early fills are labelled but excluded even when they close later',()=>{
  const rows=Array.from({length:201},(_,i)=>({entry:i===199?1:0,exits:[]}));
  const s=compare({rows,trades:[{d:1,start:199,end:200,open:100,close:97,why:'Стоп'}]});
  assert.equal(s.entries.get(199).result,-3);
  assert.deepEqual(s.stats[0],{n:0,wins:0,mean:null,median:null,share:null});
});
