// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calculate}=require('./entry-renew.js');

const flat=p=>[p,p,p,p];
const quiet=(n,p=200000)=>Array.from({length:n},()=>flat(p));
const plan=(end,d=1)=>({d,C:200000,tp:200000+2000*d,stop:200000-2000*d,end});
const long=plan({how:'bar',out:'tp',i:0});
const touch=[200000,202000,199800,201900];
const levels=({C,tp,stop,start,cycle,firstAt})=>[C,tp,stop,start,cycle,firstAt];

test('Renew at the first open after a target touch, independent of close, ticker and 15m boundary',()=>{
  const bars=[...quiet(4),touch];
  const before=structuredClone({long,bars});
  const first=calculate(long,bars,[201350,201600,201000,201560]);
  assert.equal(first.status,'ready');
  assert.deepEqual(levels(first),[201350,203364,199337,5,1,5]);
  assert.equal(first.price,201560);
  assert.equal(first.quote.pass,false);
  const updated=calculate(long,bars,[201350,201600,200900,200950]);
  assert.deepEqual(levels(updated),levels(first));
  assert.equal(updated.price,200950);
  assert.equal(updated.quote.pass,true);
  assert.equal(updated.quote.limit,first.quote.limit);
  assert.deepEqual({long,bars},before);
  const later=calculate(long,[...bars,[201350,201600,200900,200950],...quiet(13,201100)],flat(201210));
  assert.deepEqual(levels(later),levels(first));
  assert.equal(later.price,201210);
});

test('For long and short the 1:1 limit includes costs, one tick worse fails without moving the levels',()=>{
  for(const d of [1,-1]){
    const state=plan({how:'bar',out:'sl',i:0},d);
    const stopBar=d===1?[200000,200100,198000,198020]:[200000,202000,199900,201980];
    const bars=[stopBar,flat(200000)];
    const base=calculate(state,bars,flat(200000));
    assert.deepEqual(levels(base),[200000,200000+2000*d,200000-2000*d,1,1,1]);
    assert(base.quote.ratio<1);
    assert.equal(base.quote.pass,false);
    const edge=Math.round(base.quote.limit*100);
    assert(d*(edge-200000)<0);
    const good=calculate(state,bars,flat(edge)),bad=calculate(state,bars,flat(edge+d));
    assert.equal(good.quote.pass,true);
    assert(good.quote.ratio>=1);
    assert.equal(bad.quote.pass,false);
    assert(bad.quote.ratio<1);
    assert.deepEqual(levels(good),levels(base));
    assert.deepEqual(levels(bad),levels(base));
  }
});

test('Time expiry uses minute 360 opening and restarts the six-hour clock independently',()=>{
  const state=plan({how:'time',out:'time',i:24});
  assert.throws(()=>calculate(state,quiet(359),flat(200000)));
  const atExpiry=calculate(state,quiet(360),flat(203000));
  assert.deepEqual(levels(atExpiry),[203000,205030,200970,360,1,360]);
  const again=calculate(state,[...quiet(360),...quiet(360,203000)],flat(201000));
  assert.deepEqual(levels(again),[201000,203010,198990,720,2,360]);
  assert.throws(()=>calculate(state,[...quiet(359),touch],flat(201000)));
});

test('Gap beyond an old level anchors immediately at that open, including subsequent gaps',()=>{
  const state=plan({how:'gap',out:'tp',i:1});
  const bars=quiet(15);
  assert.deepEqual(levels(calculate(state,bars,flat(203000))),[203000,205030,200970,15,1,15]);
  assert.deepEqual(levels(calculate(state,[...bars,flat(203000)],flat(200000))),
    [200000,202000,198000,16,2,15]);
  const short=plan({how:'gap',out:'tp',i:1},-1);
  assert.deepEqual(levels(calculate(short,bars,flat(197650))),[197650,195674,199627,15,1,15]);
  assert.throws(()=>calculate(state,quiet(14),flat(203000)));
  assert.throws(()=>calculate(state,bars,flat(197000)));
});

test('An ambiguous first result stays ambiguous and a double touch only triggers one new reference',()=>{
  const state=plan({how:'bar',out:'unknown',i:0,both:true});
  const double=[200000,202500,197500,200010];
  const snapshot=structuredClone(state);
  assert.deepEqual(levels(calculate(state,[double],flat(200000))),[200000,202000,198000,1,1,1]);
  assert.deepEqual(levels(calculate(state,[touch,double],flat(201000))),[201000,203010,198990,2,2,1]);
  assert.deepEqual(state,snapshot);
  assert.throws(()=>calculate(long,[double],flat(201000)));
});

test('Intra-minute hits wait for the next open even if the latest trade has returned inside',()=>{
  const live=plan({how:'live',out:'tp',i:0});
  const first=calculate(live,quiet(2),[200000,202000,199800,200001]);
  assert.deepEqual(first,{status:'waiting',start:0,cycle:0,firstAt:3});
  const bars=[...quiet(2),touch];
  const active=[200000,200001,198000,199800];
  assert.deepEqual(calculate(long,bars,active),{status:'waiting',start:3,cycle:1,firstAt:3});
  const reopened=calculate(long,[...bars,active],flat(199000));
  assert.deepEqual(levels(reopened),[199000,200990,197010,4,2,3]);
});

test('Proximity uses only the last completed 15m range',()=>{
  const bars=[touch,...quiet(14)];
  const active=[200000,201999,198001,198100];
  assert.equal(calculate(long,bars,active).near,true);
  assert.equal(calculate(long,[...bars,...quiet(15)],active).near,false);
});

test('Fail closed on mismatched plan, missing end, corrupted bars or impossible OHLC',()=>{
  for(const state of [{...long,d:0},{...long,C:199999},{...long,tp:202001},{...long,stop:198001},
    {...long,end:null},plan({how:'bar',out:'tp',i:1}),plan({how:'bar',out:'sl',i:0})]){
    assert.throws(()=>calculate(state,[touch],flat(200000)));
  }
  for(const bad of [null,[],[200000,200000,200000],flat(0),flat(NaN),flat(200000.1),
    flat('200000'),[200000,199999,198000,199000],[200000,201000,200001,200100]]){
    assert.throws(()=>calculate(long,[touch],bad));
    assert.throws(()=>calculate(long,[touch,bad],flat(200000)));
  }
});
