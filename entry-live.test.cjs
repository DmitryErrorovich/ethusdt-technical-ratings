// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const journal=require('./entry-live.js');
const {evaluate}=require('./entry-plan.js');
const start=Date.UTC(2026,0,1),step=900000,key='ETHUSDT/All/1h/spot';
const quote=(i,price=100)=>({at:start+i*step,price,current:false});
const base={d:1,target:110,stop:90,tick:.01,minR:1,qty:1,leverage:1,hours:3,feeIn:0,feeOut:0,slipIn:0,slipOut:0};
const candles=[{b:Array.from({length:16},(_,i)=>({t:start+i*step,o:100,c:100,h:106,l:94}))}];
function watch(plan=base){
  const q=quote(0);
  const p=journal.capture(plan,key,q,[],q.at+1000);
  return journal.advance(p,q,[],q.at+1000).p;
}
function observe(p,i,x=100,sources=candles){
  const q=quote(i,x);
  return journal.advance(p,q,sources,q.at+1000);
}
test('first eligible quote survives loss, return and alternative cost profiles',()=>{
  let p=watch();
  p=observe(p,1,101).p;
  p=observe(p,2,99).p;
  p=observe(p,3,98).p;
  const h=journal.history(p,p);
  assert.deepEqual(h.rows.map(a=>a.label),['Впервые замечено','Утрачено','Вернулось']);
  assert.equal(h.first.at,start);
  assert.equal(journal.history(p,{...p,feeIn:5,feeOut:5}).first.at,start+2*step);
  assert.equal(journal.history(p,{...p,minR:8}).first,null);
  assert.equal(p.feeIn,0);
  assert.equal(observe(p,3,98).p,p);
  assert.equal(journal.valid(JSON.parse(JSON.stringify(p)),key,1),true);
});
test('short uses the opposite side of the tick and reports gaps between observations',()=>{
  const plan={...base,d:-1,target:90,stop:110,feeIn:2,slipOut:5};
  const edge=evaluate(plan,100).limit;
  let p=observe(watch(plan),2,edge).p;
  p=observe(p,3,edge-.01).p;
  const h=journal.history(p,p);
  assert.equal(h.first.price,edge);assert.equal(h.pass,false);assert.equal(h.gap,true);
});
test('a previous cursor never sees a later fill, evidence or observation',()=>{
  const p=observe(watch(),1,101).p;
  const filled={...p,fill:{at:start+step,price:101,fee:.07}};
  const hit=observe(filled,2,112);
  assert.equal(hit.p.evidence.hit.kind,'target');
  const past=observe(hit.p,0);
  assert.equal(past.rewind,true);
  assert.equal(past.visible.samples.length,1);
  assert.equal(past.visible.fill,undefined);assert.equal(past.visible.evidence,undefined);
  assert.equal(observe(hit.p,-1).visible,undefined);
  const later=observe(hit.p,3,89);
  assert.equal(later.r.hit.kind,'target');
  assert.equal(later.p.fill.fee,.07);assert.equal(later.p.samples.length,2);
});
test('simultaneous wicks, a missing quarter and expiration cannot add tradable samples',()=>{
  const p=watch(),bar=candles[0].b[0];
  const both=observe(p,1,100,[{b:[{...bar,h:111,l:89}]}]);
  assert.equal(both.r.hit.kind,'unknown');
  assert.equal(observe(both.p,2,100).r.hit.kind,'unknown');
  const missing=observe(p,1,100,[]);
  assert.equal(missing.r.gap,true);
  const expired=observe(p,12);
  assert.equal(expired.r.state,'expired');
  for(const item of [both,missing,expired])assert.equal(item.p.samples.length,1);
});
test('invalid plans and cross-market copies are ignored on reload',()=>{
  const p=watch();
  assert.ok(journal.valid(p,key,1));
  assert.equal(journal.valid(p,key+'perp',1),false);
  assert.equal(journal.valid(p,key,-1),false);
  for(const fields of [{version:9},{hours:0},{until:p.until-1},{samples:[[start,0]]},
    {samples:[p.samples[0],p.samples[0]]},{fill:{price:110,fee:0,at:start}},
    {fill:{price:99,fee:-1,at:start}},{fill:{price:99,fee:0,at:p.until}}]){
    assert.equal(journal.valid({...p,...fields},key,1),false);
  }
});
test('a pre-existing wick on an unfinished quarter cannot masquerade as a new touch',()=>{
  const q={at:start+12000,price:100,current:true};
  const src=[{b:[{t:start,o:100,c:100,h:115,l:97}],updated:q.at,live:true}];
  const p=journal.capture(base,key,q,src,q.at);
  assert.equal(p.high,115);
  const r=observe(p,1,100,src.map(x=>({...x,live:false}))).r;
  assert.equal(r.gap,true);assert.equal(r.hit,null);
});
