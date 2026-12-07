// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const {context,review,targetSummary}=require('./review-data.js');
const step=3600000;
const b=Array.from({length:220},(_,i)=>({t:i*step}));
const btc={b,live:true,scores:b.map(({t},i)=>({t,All:i===199?.4:i===200?-.3:0}))};

test('BTC rating requires the exact UTC close, sufficient history, and a closed bar',()=>{
  const at=(x,d=1)=>context(btc,step,x*step,d);
  assert.equal(at(199.75),null);                    // fewer than 200 closed candles
  assert.deepEqual(at(200),{category:1,value:.4,closeTime:200*step});
  assert.deepEqual(at(200.75),at(200));            // never use the ongoing hour
  assert.equal(at(201).category,3);
  assert.equal(at(201,-1).category,1);
  assert.equal(at(202,-1).category,2);
  assert.equal(at(220),null);                      // not yet final in snapshot
  assert.equal(at(221),null);                      // stale snapshot
  assert.equal(context(null,step,200*step,1),null);
  const src=structuredClone(btc);
  for(const score of [.1,-.1]){
    src.scores[199].All=score;
    assert.equal(context(src,step,200*step,1).category,2);
  }
  src.scores[199].t+=step;
  assert.equal(context(src,step,200*step,1),null);
});

const quarter=15*60000;
// Mirror a long fixture around 100 to exercise the exact same path for a short.
function targetCase(d,candles,{barMs=quarter,why='Стоп',close=98,stop=98,activation,active=false}={}){
  const price=x=>x==null?x:100+d*(x-100);
  const bars=candles.map(([o,h,l],i)=>({t:i*barMs,o:price(o),h:price(d>0?h:l),l:price(d>0?l:h)}));
  const trade={start:0,end:bars.length-1,open:100,d,close:price(close),stop:price(stop),why,activation:price(activation)};
  const model={b:bars,rows:bars.map(()=>({stop:price(stop),active}))};
  return targetSummary(model,[trade],barMs,100,d);
}
test('directional targets use each timeframe and the first touch while the position is open',()=>{
  for(const d of [1,-1]){
    for(const [barMs,pct] of [[quarter,5],[step,15],[4*step,25]]){
      const target=100+pct;
      const r=targetCase(d,[[100,target,99],[100,130,97]],{barMs});
      assert.equal(r.pct,pct);assert.ok(Math.abs(r.price-(100+d*pct))<1e-10);
      assert.deepEqual([r.hits,r.ambiguous,r.medianFrom,r.medianTo],[1,0,0,barMs]);
      const miss=targetCase(d,[[100,target-.01,99],[100,101,97]],{barMs});
      assert.deepEqual([miss.low,miss.high,miss.medianFrom],[0,0,null]);
    }
  }
});
test('the exit candle distinguishes an opening fill, a provable target and an uncertain wick',()=>{
  for(const d of [1,-1]){
    const first=[100,102,99];
    const summarize=(last,options)=>targetCase(d,[first,last],options);
    const counts=r=>[r.hits,r.ambiguous,r.low,r.high];
    assert.deepEqual(counts(summarize([101,106,97],{})),[0,1,0,100]);
    assert.deepEqual(counts(summarize([98,110,97],{})),[0,0,0,0]); // stop at open
    assert.deepEqual(counts(summarize([97,110,96],{why:'Трейлинг',active:true})),[0,0,0,0]);
    assert.deepEqual(counts(summarize([101,106,97],{why:'Разворот',close:101})),[0,0,0,0]);
    const gap=summarize([105,108,104],{why:'Разворот',close:105});
    assert.deepEqual([gap.hits,gap.medianFrom,gap.medianTo],[1,quarter,quarter]);
    const fill=targetCase(d,[[100,108,99]],{why:'Трейлинг',close:105,stop:105});
    assert.deepEqual([fill.hits,fill.medianFrom,fill.medianTo],[1,0,quarter]);
    const activation=targetCase(d,[[100,108,99]],{why:'Трейлинг',close:103,stop:103,activation:106});
    assert.equal(activation.hits,1);
    assert.equal(targetCase(d,[[100,108,99]],{why:'Трейлинг',close:103,stop:103,activation:104}).ambiguous,1);
    assert.equal(targetCase(d,[[100,110,97]]).ambiguous,1); // new position and fixed stop on same bar
  }
});

test('historical target includes all eligible completed trades before selection, even with no BTC data',()=>{
  const bars=b.map(({t})=>({t,o:100,h:102,l:96}));
  const rows=bars.map(()=>({entry:0,signal:.6,exits:[],stop:96}));
  const trades=[];
  function add(start,end,d=1){
    const tr={start,end,d,open:100,close:d>0?96:101,stop:d>0?96:101,why:'Стоп'};
    trades.push(tr);rows[start].entry=d;rows[end].exits.push(tr);
  }
  add(198,199);add(200,201);add(202,203);add(204,205);add(206,207);add(208,209,-1);add(210,211);
  rows[212].entry=1;rows[212].open=97; // the selected position is still open
  bars[200].h=115;                    // first candle of trade
  bars[203]={t:203*step,o:115,h:120,l:96}; // target already reached on open
  bars[205].h=115;                    // ambiguous on stop candle
  bars[212].h=200;                    // unavailable at selected entry
  const m={b:bars,rows,trades,scores:btc.scores};
  const r=review(m,212,null,step,'all',step).target;
  assert.deepEqual([r.n,r.hits,r.ambiguous,r.low,r.high],[5,2,1,40,60]);
  assert.deepEqual([r.medianFrom,r.medianTo],[step/2,step]);
  assert.ok(Math.abs(r.price-97*1.15)<1e-10);
  const custom=review(m,212,null,step,'all',step,1.5).target;
  assert.deepEqual([custom.n,custom.hits,custom.low,custom.high],[5,5,100,100]);
  assert.deepEqual([custom.medianFrom,custom.medianTo],[0,step]);
  const distant=review(m,212,null,step,'all',step,120).target;
  assert.deepEqual([distant.n,distant.hits,distant.low,distant.medianFrom],[5,0,0,null]);
  const archiveTarget=targetSummary(m,trades.filter(tr=>tr.d===1&&tr.start>=200),step,97,1,1.5);
  const fromArchive=require('./review-data.js').targetFromArchive(m,212*step,1,97,step,1.5);
  assert.deepEqual([fromArchive.n,fromArchive.hits,fromArchive.low],
    [archiveTarget.n,archiveTarget.hits,archiveTarget.low]);
  assert.equal(fromArchive.sourceFirst,200*step);
  assert.equal(fromArchive.sourceLast,210*step);
  for(const period of ['early','recent']){
    assert.deepEqual(review(m,212,btc,step,period,step).target,r);
  }
  // The trade closing on the selected bar cannot enter its own history.
  assert.equal(review(m,210,null,0,'all',step).target.n,4);
  const empty=review(m,200,null,0,'all',step).target;
  assert.deepEqual([empty.n,empty.low,empty.high,empty.medianFrom],[0,null,null,null]);
});
test('comparison excludes future, same-bar, early, and opposite-direction deals',()=>{
  const rows=b.map(()=>({entry:0,signal:.6,exits:[]}));
  const trades=[[199,199,1],[200,200,1],[201,201,1],[202,202,1],[203,203,-1],
    [205,205,1],[206,208,1],[208,210,1],[212,213,1]].map(([start,end,d])=>{
    rows[start].entry=d;
    return {start,end,d,open:100,close:start===201?97:102};
  });
  const m={rows,b,trades,scores:b.map(({t})=>({All:.6,t}))};
  const src=structuredClone(btc);
  src.scores[204].All=NaN;
  const before=structuredClone([m,src]);
  const r=review(m,208,src,step);
  assert.deepEqual(r.groups.map(s=>s.n),[4,1,1,1,3]);
  assert.equal(r.groups[0].wins,3);
  assert.equal(r.groups[3].mean,-3);
  assert.equal(r.category,2);
  assert.equal(r.score.t,207*step);
  assert.equal(review(m,208,src,step,'early').last,201*step);
  assert.equal(review(m,208,src,step,'recent').first,202*step);
  assert.equal(review(m,208,null,step).category,null);
  assert.equal(review(m,208,null,0).groups[1].n,4);
  assert.deepEqual([m,src],before);
});
