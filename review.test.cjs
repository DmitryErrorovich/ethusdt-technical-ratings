// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const {context,review}=require('./review-data.js');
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
