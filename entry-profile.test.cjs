// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {profiles,evaluate}=require('./entry-profile.js');
const t=Date.UTC(2026,0,1),M=60000,C=200000;
const flat=(x=C)=>[x,x,x,x];
const quiet=(n,x=C)=>Array.from({length:n},()=>flat(x));
const run=(bars=[],active=flat(),extra={})=>evaluate({tf:'15m',d:1,t,bars,active,...extra});

test('Profiles use independent clocks, grids and symmetric rounding to a cent',()=>{
  for(const d of [1,-1]){
    for(const [tf,take,risk,minutes,pass] of [
      ['15m',1000,1000,90,false],['1h',2000,2000,360,false],['4h',4000,2000,1440,true]
    ]){
      const {plans:[p],quote,near}=run([],flat(),{d,tf});
      assert.deepEqual([p.i,p.start,p.C,p.tp,p.stop,p.minutes],[0,0,C,C+d*take,C-d*risk,minutes]);
      assert.equal(quote.pass,pass);
      assert.equal(p.first,pass?0:null);
      assert.equal(near,null);
      assert.equal(p.limit/100,quote.limit);
      const at=x=>run([flat()],flat(x),{d,tf}).quote;
      assert.equal(at(p.limit).pass,true);
      assert.equal(at(p.limit+d).pass,false);
    }
  }
  for(const offset of [0,15,30,45])assert.ok(run([],flat(),{t:t+offset*M}));
  assert.equal(run([],flat(200100)).plans[0].tp,201101);
  assert.equal(run([],flat(200100)).plans[0].stop,199100);
});

test('A range touch, qualifying open and current quote are different observations',()=>{
  const {limit:q}=run().plans[0];
  const wick=[C,C+5,q,q+1];
  const partial=run([],wick);
  assert.equal(partial.quote.pass,false);
  assert.equal(partial.plans[0].touch,0);
  assert.equal(partial.plans[0].touchHow,'live');
  assert.equal(partial.plans[0].visits,0);
  const current=run([wick],[C,C,q,q]);
  assert.equal(current.quote.pass,true);
  assert.equal(current.plans[0].first,null);
  assert.equal(current.plans[0].touch,1);
  assert.equal(current.plans[0].touchHow,'bar');
  const {plans:[p]}=run([wick,flat(),flat(q),flat(q-1),flat(),flat(q)],flat());
  assert.deepEqual([p.touch,p.first,p.losses,p.regains,p.lastVisit,p.visits],[1,2,2,1,5,2]);
});

test('An intraminute boundary retires the quote and waits for a new opening',()=>{
  const hit=[C,201000,199300,200500],renew=true;
  const partial=run([flat()],hit,{renew});
  assert.equal(partial.plans.length,1);
  assert.equal(partial.plans[0].touch,null);
  assert.equal(partial.quote,null);
  assert.deepEqual(partial.plans[0].end,{out:'tp',at:1,how:'live'});
  const bars=[flat(),hit],active=[200900,200900,200300,200300];
  const before=structuredClone({bars,active});
  const closed=run(bars,active),fresh=run(bars,active,{renew});
  assert.equal(closed.plans.length,1);
  assert.equal(closed.quote,null);
  assert.deepEqual(closed.plans[0],fresh.plans[0]);
  assert.deepEqual(fresh.plans[0].end,{out:'tp',at:2,how:'bar'});
  const p=fresh.plans[1];
  assert.deepEqual([p.i,p.start,p.C,p.tp,p.stop,p.first,p.touch],[1,2,200900,201905,199896,null,2]);
  assert.equal(fresh.price,200300);
  assert.equal(fresh.quote.pass,true);
  assert.deepEqual({bars,active},before);
  assert.ok(Object.isFrozen(fresh.plans[0].end)&&Object.isFrozen(fresh.plans[0]));
});

test('A boundary opening or time expiry can rebase immediately without changing the prior record',()=>{
  const renew=true;
  const a=run([flat(),flat(201001)],flat(199900),{renew});
  assert.deepEqual(a.plans.map(p=>[p.start,p.C,p.end?.out,p.end?.how]),[
    [0,C,'tp','gap'],[1,201001,'sl','gap'],[2,199900,undefined,undefined]
  ]);
  const b=run(quiet(90),flat(201100),{renew});
  assert.deepEqual(b.plans[0].end,{out:'time',at:90,how:'time'});
  assert.equal(b.plans[1].C,201100);
  const c=run([...quiet(89),[C,201000,C,C]],flat(201100),{renew});
  assert.deepEqual(c.plans[0].end,{out:'tp',at:90,how:'bar'});
  const h=run(quiet(1440),flat(),{tf:'4h',renew});
  assert.deepEqual(h.plans[0].end,{out:'time',at:1440,how:'time'});
  assert.equal(h.plans[1].first,1440);
  assert.equal(h.plans[1].visits,1);
});

test('Both boundaries within a minute block renewal unless an opening settles their order',()=>{
  const both=[C,201500,198500,C],renew=true;
  for(const d of [1,-1]){
    const r=run([both,flat()],flat(),{renew,d});
    assert.deepEqual(r.plans[0].end,{out:'both',at:1,how:'bar'});
    assert.equal(r.plans.length,1);
    assert.equal(r.quote,null);
    const s=run([flat()],[201500,201550,198500,C],{renew,d});
    assert.deepEqual(s.plans[0].end,{out:d===1?'tp':'sl',at:1,how:'gap'});
    assert.deepEqual(s.plans[1].end,{out:d===1?'sl':'tp',at:1,how:'live'});
    assert.equal(s.quote,null);
  }
});

test('Proximity uses the previous completed UTC quarter including history before renewal',()=>{
  const bars=[[C,C+70,C-20,C],...quiet(14)],active=flat(199090);
  assert.equal(run(bars.slice(0,14),active).near,null);
  assert.equal(run(bars,active).near,true);
  assert.equal(run(bars,flat(199091)).near,false);
  assert.equal(run([...bars,...quiet(15)],active).near,false);
  const x=run([[C,201000,C,C],...quiet(14)],active,{renew:true});
  assert.equal(x.near,true);
});

test('Invalid signal, interval or OHLC data cannot produce a quote',()=>{
  for(const extra of [{tf:'1H'},{tf:'constructor'},{tf:'4h',t:t+60*M},{t:t+M},{d:0},{renew:1}]){
    assert.throws(()=>run([],flat(),extra));
  }
  for(const bad of [null,[],flat(0),flat(200001.1),[C,C,C,C+1],flat('200000'),flat(NaN),Array(4)]){
    assert.throws(()=>run([flat()],bad));
    assert.throws(()=>run([bad]));
  }
});

test('Browser bundle can read the existing EntryPlan global with no DOM',()=>{
  const ctx=vm.createContext({});
  for(const file of ['./entry-plan.js','./entry-profile.js']){
    vm.runInContext(fs.readFileSync(require.resolve(file),'utf8'),ctx);
  }
  const result=ctx.EntryProfile.evaluate({t,tf:'4h',d:1,bars:[],active:flat()});
  assert.equal(result.quote.pass,true);
  assert.ok(Object.isFrozen(profiles)&&Object.isFrozen(profiles['4h']));
});
