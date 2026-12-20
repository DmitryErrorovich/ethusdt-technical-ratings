// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const route=require('./situation-route.js');
const M=60000,Q=15*M,H=4*Q,T=Date.UTC(2025,9,20);
const dirs=[1,-1];
const px=(d,x)=>d===1?x:200-x;
const closeTo=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,a+' vs '+b);
function candle(t,d,o,h,l,c){
  return {t,o:px(d,o),h:px(d,d>0?h:l),l:px(d,d>0?l:h),c:px(d,c),v:4};
}
const quarters=(d,values)=>values.map((row,i)=>candle(T+i*Q,d,...row));
const reaction=(d,b,at=T+b.length*Q)=>route.reactions({d,known:T,level:px(d,101),at,quarters:[{b}]});
function point(d,at=T){
  return {start:T,at,d,open:100,price:100,high:100,low:100,target:px(d,104),current:false};
}
function scan(p,h,q=[]){
  return route.inspect({p,tick:.01,hourly:[{b:h}],quarters:[{b:q}]});
}

test('risk warning ignores binary residue at equal distances but catches one tick on both sides',()=>{
  assert.equal(route.farther(1,1555.78,1563.56,1548),false);
  for(const d of dirs){
    const target=d===1?1563.66:1548.10, stop=d===1?1548.10:1563.66;
    assert.equal(route.farther(d,1555.88,target,stop),false);
    assert.equal(route.farther(d,1555.88,target,stop-d*.01),true);
    assert.equal(route.farther(d,1555.88,target,stop+d*.01),false);
  }
});

test('same percentage projects distinct targets and separates favourable excursion from current progress',()=>{
  for(const d of dirs){
    const p={...point(d),high:101,low:99,price:px(d,100.5)};
    const g=route.goals(p,1,.01);
    assert.equal(g.old,px(d,101));
    assert.equal(g.fresh,d>0?101.51:98.51);
    assert.equal(g.seen,true);
    closeTo(g.now,50);closeTo(g.best,100);closeTo(g.left,50/p.price);
    const retrace=route.goals({...p,price:px(d,99.5)},1,.01);
    assert.equal(retrace.seen,true);assert.ok(retrace.left>0);
    closeTo(retrace.now,-50);
    const beyond=route.goals({...p,price:px(d,102),high:103,low:97},1,.01);
    closeTo(beyond.now,200);closeTo(beyond.best,300);assert.ok(beyond.left<0);
  }
  const screen=route.goals({...point(1),open:1550.79,price:1555.78,high:1559.13,low:1547},5,.01);
  assert.equal(screen.old,1628.33);
  assert.equal(screen.fresh,1633.57);
  assert.equal(screen.seen,false);
});

test('targets reject a zero increase, tick collapse, impossible short target and invalid price',()=>{
  assert.equal(route.goals(point(1),0,.01),null);
  assert.equal(route.goals(point(1),.001,.01),null);
  assert.equal(route.goals(point(-1),100,.01),null);
  assert.equal(route.goals({...point(1),price:NaN},1,.01),null);
  assert.equal(route.goals({...point(1),price:.01,low:.01},1,.01).fresh,null);
});

test('touch, wick, strict pass, persistent closes, return and another pass are directional',()=>{
  for(const d of dirs){
    const b=quarters(d,[
      [100,100.9,99,100],[100,101,99,100],[100,102,99,100],
      [100,102,99,102],[102,103,101,102],[102,103,100,100],[100,103,99,102]
    ]);
    const expected=[
      [0,null,0],[1,'touch',0],[2,'wick',0],[3,'close',1],
      [3,'close',2],[3,'return',0],[4,'close',1]
    ];
    expected.forEach(([n,kind,streak],j)=>{
      const r=reaction(d,b,T+(j+1)*Q);
      assert.equal(r.n,n);assert.equal(r.streak,streak);
      assert.equal(r.first,n?T+Q:null);assert.equal(r.last?.kind??null,kind);
      if(kind)assert.equal(r.last.t,T+j*Q);
    });
  }
});

test('exact close is not a pass and a gap is not a confirmed touch',()=>{
  for(const d of dirs){
    const b=quarters(d,[[100,102,99,101],[101,102,100,102],[102,103,101,101]]);
    const a=reaction(d,b,T+Q);
    assert.equal(a.n,1);assert.equal(a.last.kind,'equal');assert.equal(a.streak,0);
    const z=reaction(d,b);assert.equal(z.n,1);assert.equal(z.last.kind,'equal');assert.equal(z.streak,0);
    const gap=reaction(d,quarters(d,[[102,103,101.5,102],[102,104,101.5,103]]));
    assert.equal(gap.n,0);assert.equal(gap.first,null);assert.equal(gap.last.kind,'gap');
    assert.equal(gap.last.t,T);assert.equal(gap.streak,2);
  }
});

test('no lookahead at a quarter boundary, and contacts before a level was known are excluded',()=>{
  const b=quarters(1,[[100,102,99,100],[100,100.5,99,100],[100,103,99,102]]);
  const read=at=>route.reactions({d:1,known:T+Q,at,level:101,quarters:[{b}]});
  assert.equal(read(T+Q-1),null);
  assert.equal(read(T+Q).n,0);
  const old=read(T+3*Q-1);
  assert.equal(old.last,null);assert.equal(old.bars.length,1);
  assert.equal(read(T+3*Q).n,1);
  b[2]={...b[2],c:100,h:100};
  assert.deepEqual(read(T+3*Q-1),old);
  assert.equal(read(T+3*Q).n,0);
});

test('missing, corrupt, stale and unfinished 15m candles cannot silently give a zero count',()=>{
  const b=quarters(1,[[100,102,99,100],[100,100.5,99,100],[100,103,99,102]]);
  const end=T+3*Q;
  const read=(...sources)=>route.reactions({d:1,known:T,at:end,level:101,quarters:sources});
  for(const source of [
    {b,live:true},{b,updated:end-1},{b:[b[0],b[2]]},
    {b:[b[0],{...b[1],t:T+Q+1},b[2]]},{b:[b[0],{...b[1],l:102},b[2]]}
  ])assert.equal(read(source),null);
  assert.equal(read({b:b.slice(0,2)},{b:b.slice(2)}),null);
  assert.equal(read({b,live:true},{b,updated:end}).n,2);
});

test('minute windows distinguish last contact, latest close and fully closed minutes of a forming quarter',()=>{
  const b=quarters(1,[[100,102,99,100],[100,100.5,99,100],[100,103,99,102]]);
  const at=T+2*Q+4*M+59999;
  const item={known:T,r:reaction(1,b,at)};
  const historical=route.windows({at,current:false},item);
  assert.deepEqual(historical,[
    {start:T,end:T+Q,quarter:b[0],kind:'event'},
    {start:T+Q,end:T+2*Q,quarter:b[1],kind:'closed'}
  ]);
  assert.deepEqual(route.windows({at,current:true},item),[
    {start:T+2*Q,end:T+2*Q+4*M,quarter:null,kind:'live'},...historical
  ]);
  assert.deepEqual(route.windows({at:T+2*Q+M-1,current:true},item),historical);
  const justClosed=route.windows({at:T+3*Q,current:true},{known:T,r:reaction(1,b)});
  assert.equal(justClosed.length,1);assert.equal(justClosed[0].kind,'event');
  assert.deepEqual(route.windows({at,current:true},{r:null}),[]);
});

test('map filters the path by current price and custom target, retains original level and merges duplicates',()=>{
  for(const d of dirs){
    const h=[candle(T-2*H,d,100,103,99,100),candle(T-H,d,100,101,99,100)];
    const p=point(d);
    const initial=scan(p,h);
    assert.equal(initial.before.hours,true);assert.equal(initial.before.zones,false);
    assert.equal(initial.count,2);assert.deepEqual(initial.entries.map(x=>x.level),[px(d,101),px(d,103)]);
    assert.deepEqual(initial.entries[0].tags,['anchor','recent']);
    const equalGoal=scan({...p,target:px(d,103)},h);
    assert.equal(equalGoal.count,1);assert.equal(equalGoal.entries[1].atGoal,true);
    const near=scan({...p,target:px(d,102)},h);
    assert.equal(near.count,1);assert.equal(near.entries.length,1);
    const here=scan({...p,price:px(d,101)},h);
    assert.ok(here.entries[0].here);assert.equal(here.count,1);
    const past=scan({...p,price:px(d,102)},h);
    assert.equal(past.count,1);assert.equal(past.entries[1].ahead,false);
    assert.equal(past.entries[1].fromStart,true);
    const invalid=scan({...p,target:px(d,99)},h);
    assert.equal(invalid.valid,false);assert.equal(invalid.count,0);
    const repeat=scan(p,[{...h[1],t:T-2*H},h[1]]);
    assert.equal(repeat.count,1);
  }
});

test('an hourly high or low becomes usable only at its source close and its own wick is not a retest',()=>{
  for(const d of dirs){
    const h=[candle(T-2*H,d,100,101,99,100),candle(T-H,d,100,101,99,100),
      candle(T,d,100,103,99,100),candle(T+H,d,100,110,99,100)];
    const b=quarters(d,[[100,103,99,100],[100,100.5,99,100],[100,100.5,99,100],
      [100,100.5,99,100],[100,104,99,100]]);
    const level=at=>scan(point(d,at),h,b).entries.find(x=>x.level===px(d,103));
    assert.equal(level(T+H-1),undefined);
    assert.equal(level(T+H).known,T+H);assert.equal(level(T+H).r.n,0);
    assert.equal(level(T+H+Q-1).r.n,0);assert.equal(level(T+H+Q).r.n,1);
    assert.equal(level(T+H+Q).r.first,T+H);
    const delayed=scan({...point(d,T+H),start:T+Q},h,b);
    assert.equal(delayed.entries.find(x=>x.fromStart).r.n,0);
  }
});

test('zone needs 300 complete hours and merges at the nearest directional edge without rewriting inputs',()=>{
  for(const d of dirs){
    const h=Array.from({length:300},(_,j)=>candle(T+(j-300)*H,d,100,j===12?102:j===80?102.2:101,99,100));
    const copy=structuredClone(h);
    const enough=scan(point(d),h);
    assert.equal(enough.now.zones,true);assert.equal(enough.count,2);
    assert.equal(enough.entries.find(e=>e.tags.includes('zone')).level,px(d,102));
    assert.deepEqual(h,copy);
    const short=scan(point(d),h.slice(1));
    assert.equal(short.now.zones,false);assert.equal(short.count,1);
    h.at(-1)[d>0?'h':'l']=px(d,102);
    const merged=scan(point(d),h);
    assert.equal(merged.count,2);
    assert.deepEqual(merged.entries.find(e=>e.tags.includes('zone')).tags.sort(),['anchor','recent','zone']);
  }
});
