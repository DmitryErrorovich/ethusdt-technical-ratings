// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('./situation.js');
const {compare}=require('./signal-now.js');
const zones=require('./levels.js');
const q=900000,t=Date.UTC(2025,0,1);
const bars=n=>Array.from({length:n},(_,i)=>({t:t+i*q,o:100,c:100,h:101,l:99,v:3}));
function sample(d=1){
  const b=bars(5);
  Object.assign(b[2],{h:110,l:94,c:104});
  Object.assign(b[3],{o:104,h:108,l:100,c:101});
  Object.assign(b[4],{o:101,h:103,l:95,c:97});
  return {pos:{d,open:100,start:2},b,trades:[],live:true,updated:b.at(-1).t+60000};
}
test('long and short excursions keep the adverse sign and distinguish pullback from change since entry',()=>{
  for(const d of [1,-1]){
    const m=sample(d),copy=structuredClone(m);
    const p=S.checkpoint(m,2,q,null,m.updated,false);
    assert.deepEqual([p.move,p.peak,p.worst],d>0?[-3,10,6]:[3,6,10]);
    assert.equal(p.pullback,d>0?1300/110:300/94);
    assert.equal(p.at,m.updated);
    assert.deepEqual(m,copy);
  }
});
test('replay knows only the open at the cursor and never sees the exit candle',()=>{
  const m=sample();m.trades=[{...m.pos,end:4,close:92,why:'Стоп'}];m.pos=null;
  const p=S.checkpoint(m,2,q,null,m.updated);
  assert.ok(p.closed&&p.provisional&&!p.current);
  assert.equal(p.price,100);assert.equal(p.worst,0);assert.equal(p.peak,0);
  m.b[3].l=1;m.b[4].h=999;
  const later=S.checkpoint(m,2,q,100,m.updated);
  assert.equal(later.price,104);assert.equal(later.i,3);assert.equal(later.max,1);
  assert.equal(later.peak,10);assert.equal(later.worst,6);
  m.trades[0].end=2;
  assert.equal(S.checkpoint(m,2,q,1,m.updated).peak,0);
});
test('a stale, failed, cached or misaligned series cannot masquerade as a new entry',()=>{
  const m=sample();
  assert.ok(S.checkpoint(m,2,q,null,m.updated+90000).stale);
  assert.ok(S.checkpoint(m,2,q,null,m.updated-6000).stale);
  assert.ok(S.checkpoint(m,2,q,null,m.updated,true).stale);
  assert.ok(S.checkpoint({...m,cached:true},2,q,null,m.updated).stale);
  assert.ok(S.checkpoint({...m,updated:m.updated+q},2,q,null,m.updated+q).stale);
  assert.equal(S.checkpoint(m,1,q,null,m.updated),null);
});
test('unchanged absolute levels capture late entry and invalid or crossed levels on either side',()=>{
  const p={open:1660,price:1638,d:-1,low:1635,high:1662};
  const r=S.plan(p,1600,1670);
  assert.equal(r.before.ratio,6);assert.ok(Math.abs(r.now.ratio-1.1875)<1e-10);
  assert.ok(Math.abs(r.progress-100*22/60)<1e-10);
  assert.equal(r.targetSeen,false);assert.equal(r.stopSeen,false);
  assert.equal(S.plan({...p,low:1600},1600,1670).targetSeen,true);
  assert.equal(S.plan(p,1600,1650).before,null);
  assert.equal(S.plan(p,1640,1670).now,null);
  for(const x of [0,null,NaN,Infinity,-20,100])assert.equal(S.geometry(100,1,x,99),null);
  const a=S.plan({open:100,price:102,d:1,high:105,low:98},105,98);
  assert.equal(a.targetSeen,true);assert.equal(a.stopSeen,true);
  assert.equal(a.progress,40);assert.equal(a.now.ratio,.75);
});
test('volume baseline excludes the measured bar and all unclosed bars, momentum is directional',()=>{
  const b=bars(22);
  b[19].c=98;b[20].c=97;b[20].v=6;b[21].v=300;b[21].c=200;
  const m={b,live:true};
  const r=S.recent(m,q,b[21].t+3000,-1);
  assert.equal(r.volume,2);assert.equal(r.label,'Замедление');
  assert.equal(S.recent(m,q,b[21].t,1).label,'Против сигнала');
  assert.equal(S.recent(m,q,b[21].t+q,1),null);
  assert.equal(S.recent(m,q,b[2].t,1),null);
  assert.equal(S.recent(m,q,b[15].t,1).volume,null);
});
test('two levels per side remain opt-in and only edges on the path count as obstacles',()=>{
  const b=bars(70);
  for(const k of [6,14,24,32]){b[k].l=k<20?90:95;b[k].h=k<20?108:102}
  const all=zones(b,65,100,.01,2);
  assert.deepEqual(all.map(x=>x.low),[95,90,102,108]);
  assert.deepEqual(zones(b,65,100,.01),[all[0],all[2]]);
  assert.deepEqual(S.levels(all,100,-1,91).filter(x=>x.obstacle).map(x=>x.edge),[95]);
  assert.deepEqual(S.levels(all,100,1,108).filter(x=>x.obstacle).map(x=>x.edge),[102]);
});
test('amplitudes use full matched windows, including candles after a hypothetical exit',()=>{
  const b=bars(300),entryAt=b[282].t,m={b,live:true,updated:b[299].t,pos:null,rows:b.map(()=>({})),
    trades:[200,219,279].map(start=>({start,end:start+2,why:'Стоп',open:100,d:1}))};
  b[202].h=102;b[204].l=90;b[220].o=110;
  const params={signal:{d:1,open:100,entryAt},at:entryAt+q,quote:100,target:102,stop:98,hours:1,model:m,step:q,sources:{[q]:[m]}};
  const a=[],base=compare(params),res=compare({...params,observeDelayed:(rows,price)=>a.push(S.amplitude(rows,price))});
  assert.deepEqual(res,base);assert.equal(res.delayed.target,1);assert.deepEqual(a,[10]);
});

const Path=require('./situation-path.js');
function pathData(k=9,d=-1){
  const asOf=t+k*q,symbol='ETHUSDT',close=100000;
  const event={t,stream:'strict:16',type:'native_break_confirmed',price:close-d*900,close,d:-d};
  const quarter=Array.from({length:k+1},(_,i)=>({t:t+(i-1)*q,o:1000,c:1000,h:1000.5,l:999.5}));
  return {symbol,step:.01,at:asOf+90000,source:'SPOT',live:true,verified:true,quarter,
    snapshot:{symbol,version:'mi-stage10-v1',asOf,prices:Array(672).fill(close),journal:[event]}};
}
function alterChart(x,i,patch){
  Object.assign(x.quarter[i],patch);
  x.snapshot.prices[672-x.quarter.length+i]=Math.round(x.quarter[i].c*100);
  return x;
}
test('path follows the broken level, not the retired side, and requires exact agreement with chart',()=>{
  for(const d of [1,-1]){
    const x=pathData(9,d);
    const safe=structuredClone(x);
    assert.equal(Path.spot(x).d,d);assert.deepEqual(x,safe);
    for(const patch of [{symbol:'BTCUSDT'},{step:.1},{source:'USD-M'},{live:false},{verified:false},
      {at:x.snapshot.asOf-1},{at:x.snapshot.asOf+q},{snapshot:null},{quarter:[]}]){
      assert.equal(Path.spot({...x,...patch}),null)
    }
    for(const patch of [{stream:'strict:4'},{type:'wick_cross'},{d},{close:99999},{price:100000},{t:t+q}]){
      const y=structuredClone(x);Object.assign(y.snapshot.journal[0],patch);assert.equal(Path.spot(y),null)
    }
    for(const mutate of [s=>s.snapshot.journal.push({...s.snapshot.journal[0]}),s=>s.snapshot.prices.pop(),
      s=>s.quarter[2].c+=.01,s=>s.quarter[8].l=1001,s=>s.quarter[5].l=999.113,
      s=>s.quarter.splice(3,1),s=>s.snapshot.journal=[]]){
      const y=structuredClone(x);mutate(y);assert.equal(Path.spot(y),null)
    }
  }
});
test('excludes the first quarter and the next open, keeps age through a tie, freezes first eight closes',()=>{
  for(const k of [0,1,2,8,9,10,47]){
    const x=pathData(k);
    if(k>0)alterChart(x,1,{l:900});
    if(k>1)alterChart(x,2,{l:997.5,c:997.5});
    if(k>2)alterChart(x,3,{l:997.5});
    if(k>9)alterChart(x,10,{l:991,c:991});
    x.quarter.push({get t(){throw Error('next open')}});
    const p=Path.spot(x);
    assert.equal(p.band,k>=9?'stayed':'pending');
    if(k<2)assert.equal(p.move,null);
    else{
      assert.equal(p.move.peak,k>=10?99100:99750);
      assert.equal(p.move.ageMin,15*(k-(k>=10?10:2)));
    }
  }
  const b=pathData(9,1);
  alterChart(b,5,{h:1003});assert.equal(Path.spot(b).band,'stayed');
  alterChart(b,5,{c:1002.51});assert.equal(Path.spot(b).band,'returned');
  alterChart(b,9,{l:997,c:997.49});assert.equal(Path.spot(b).band,'outside');
  const flat=pathData(2,1);alterChart(flat,2,{h:1000,c:999.5});
  const m=Path.spot(flat).move;
  assert.equal(m.ageMin,null);assert.equal(m.maxPct,0);assert.ok(m.givebackPp>m.maxPct);
});
test('only the last 4h break starts a new clock, expiry is exclusive',()=>{
  assert.equal(Path.spot(pathData(48)),null);
  const x=pathData(32);x.snapshot.journal.unshift({...x.snapshot.journal[0],t:t+16*q,d:-1,price:99300});
  const a=Path.spot(x);
  assert.equal(a.t,t+16*q);assert.equal(a.d,1);assert.equal(a.deadline,t+64*q);
  assert.equal(a.move.bars.length,15);
  x.snapshot.frames={16:{confirmed:{t:t+32*q,close_breach:1}}};
  assert.equal(Path.spot(x),null);
  x.snapshot.frames[16].confirmed={t:t+32*q,promotion:1,close_breach:0};
  assert.equal(Path.spot(x).t,a.t);
});
test('first return to the former guard needs a later close, respects cancellation and a four-hour limit',()=>{
  for(const d of [1,-1]){
    const x=pathData(1,d);
    const guard=x.snapshot.journal[0].price/100;
    alterChart(x,1,{l:Math.min(guard,999),h:Math.max(guard,1001),c:1000-d});
    assert.equal(Path.spot(x).test.approach,1);assert.equal(Path.spot(x).test.confirm,0);
    const y=pathData(4,d);
    alterChart(y,1,{...x.quarter[1]});
    assert.equal(Path.spot(y).test.confirm,2);
    for(const i of [1,2])alterChart(y,i,{l:Math.min(guard,999),h:Math.max(guard,1001),c:guard});
    const result=Path.spot(y).test;
    assert.equal(result.cancelled,true);assert.equal(result.approach,1);assert.equal(result.confirm,0);
    const z=pathData(19,d);
    alterChart(z,17,{l:Math.min(guard,999),h:Math.max(guard,1001)});
    assert.equal(Path.spot(z).test.approach,0);
  }
});
test('target beyond, exactly at, and within the known extreme, including an intrabar quote',()=>{
  for(const d of [1,-1]){
    assert.equal(Path.room(d,100,100+d*3,100+d*2).extra,1);
    assert.equal(Path.room(d,100,100+d*2,100+d*2).relation,'at');
    assert.equal(Path.room(d,100,100+d,100+d*2).relation,'inside');
    assert.equal(Path.room(d,100,100+d,100-d).relation,'live');
    assert.equal(Path.room(d,100,100,100+d),null);
    assert.equal(Path.room(d,100,NaN,100+d),null);
  }
  assert.equal(Path.cents(100.001),null);assert.equal(Path.cents(1738.39),173839);
});
test('explicit two-sided execution costs never modify the original geometry',()=>{
  for(const d of [1,-1]){
    const p=2000,g=p+20*d,s=p-20*d;
    assert.deepEqual(Path.net(d,p,g,s,0,0),{tp:1,sl:-1,ratio:1});
    for(const f of [-1,10000,null,undefined,NaN,Infinity])assert.equal(Path.net(d,p,g,s,f,0),null);
    assert.equal(Path.net(d,g,g,s,0,0),null);assert.equal(Path.net(d,s,g,s,0,0),null);
    assert.equal(Path.net(d,p,p+.01*d,s,5,5).ratio,null);
    const v=Path.net(d,p,g,s,5,2);
    assert.ok(v.tp>0&&v.tp<1&&v.sl< -1&&v.ratio<1);
    assert.equal(S.geometry(p,d,g,s).ratio,1);
    const i=p*(1+d*.0002),o=g*(1-d*.0002);
    assert.ok(Math.abs((v.tp/100+1)*i-(i+d*(o-i)-.0005*(i+o)))<1e-10);
  }
});

const Pin=require('./situation-pin.js');
const Stats=require('./signal-now-ui.js');
const snapshot=(d=1,at=t)=>({at,d,start:t-4*q,open:100,price:100,high:102,low:98,
  target:100+5*d,risk:100-5*d});
const fixed=(d=1,at=t)=>Pin.capture('eth',snapshot(d,at),3,null,null);
const look=(p,b,at,x=100)=>Pin.inspect(p,{at,price:x},[{b}]);

test('pinned levels, costs, deadline and favourable extreme are independent of later edits',()=>{
  for(const d of [1,-1]){
    const point=snapshot(d),p=Pin.capture('key',point,6,0,2);
    Object.assign(point,{target:120,risk:85,price:105,at:t+q,high:110,low:90});
    assert.deepEqual([p.at,p.price,p.target,p.stop,p.best,p.until],[t,100,100+5*d,100-5*d,100+2*d,t+24*q]);
    assert.ok(Object.isFrozen(p));
    const a=Pin.compare(p,100+2*d);
    assert.deepEqual(a.geometry,S.geometry(100+2*d,d,p.target,p.stop));
    assert.deepEqual(a.net,Path.net(d,100+2*d,p.target,p.stop,0,2));
    assert.equal(Pin.compare(fixed(d),100).net,null);
    assert.equal(Pin.compare(p,100+5*d).geometry,null);
  }
  for(const [f,s] of [[null,1],[1,null],[-1,0],[0,10000],[NaN,0],['0',0]]){
    assert.equal(Pin.capture('a',snapshot(),6,f,s),null);
  }
  assert.equal(Pin.capture('a',{...snapshot(),target:100},6,0,0),null);
  assert.equal(Pin.capture('a',{stale:true},6,0,0),null);
  assert.equal(Pin.capture('a',snapshot(),Infinity,0,0),null);
});
test('pin follows replay up to the open, never before S or at the deadline T',()=>{
  const b=bars(14),p=fixed(1,t+q);
  b[0].h=115;b[6].l=95;b[13].h=130;
  assert.deepEqual(look(p,b,t),{state:'before'});
  assert.equal(look(p,b,t+q).remaining,12*q);
  const a=look(p,b,t+6*q);
  assert.equal(a.state,'open');assert.equal(a.remaining,7*q);assert.equal(a.gap,false);
  assert.deepEqual(look(p,b,t+7*q).hit,{kind:'stop',from:t+6*q,to:t+7*q});
  b[6].l=99;
  for(const at of [p.until,p.until+5*q]){
    const end=look(p,b,at,130);
    assert.equal(end.state,'expired');assert.equal(end.hit,null);assert.equal(end.gap,false);
    assert.equal(end.remaining,0);
  }
  assert.equal(look(p,b,p.until-q,105).hit.kind,'target');
});
test('15m first touches include ties, opening gaps, missing candles and unknown order on either side',()=>{
  for(const d of [1,-1]){
    const p=fixed(d),b=bars(12);
    b[3][d===1?'h':'l']=p.target;
    assert.equal(look(p,b,t+4*q).hit.kind,'target');
    b[3][d===1?'l':'h']=p.stop;
    assert.equal(look(p,b,t+4*q).hit.kind,'unknown');
    b[3].o=p.stop;
    assert.deepEqual(look(p,b,t+4*q).hit,{kind:'stop',from:t+3*q,to:t+3*q});
    const incomplete=look(p,b.slice(1),t+4*q);
    assert.ok(incomplete.gap&&incomplete.hit);
    const missing=look(p,b.filter((_,i)=>i!==1),p.until);
    assert.ok(missing.gap);
    const archive=Pin.inspect(p,{at:t+4*q,price:100},[{b:b.slice(4)},{b}]);
    assert.ok(!archive.gap&&archive.hit.kind==='stop');
    assert.equal(look(p,[],p.until).gap,true);
  }
});
test('a mid-candle pin cannot inherit an old wick or a touch after the deadline',()=>{
  for(const d of [1,-1]){
    const start=t+80000,b=bars(14),k=d>0?'h':'l';
    b[0][k]=100+6*d;
    const point=snapshot(d,start);
    point[d>0?'high':'low']=100+7*d;
    const p=Pin.capture('eth',point,3,null,null,{live:true,b:b.slice(0,1),updated:start});
    const old=look(p,b,t+q);
    assert.equal(old.hit,null);assert.equal(old.gap,true);
    b[0][k]+=d;
    const fresh=look(p,b,t+q);
    assert.equal(fresh.hit.from,start);assert.equal(fresh.hit.kind,'target');assert.equal(fresh.gap,false);
    const reset=fixed(d,start);
    b[0]=bars(1)[0];b[12][k]=100+15*d;
    const tail=look(reset,b,t+13*q);
    assert.equal(tail.hit,null);assert.equal(tail.state,'expired');assert.equal(tail.gap,true);
    b[12].o=100+5*d;
    assert.equal(look(reset,b,t+13*q).hit.kind,'target');
  }
});
test('the first return uses the fixed extreme strictly inside the plan, with closed 15m candles only',()=>{
  for(const d of [1,-1]){
    const p=fixed(d),b=bars(6);
    b[1][d>0?'h':'l']=p.best;b[3][d>0?'h':'l']=p.best+d;
    const current={at:t+q+5000,price:100,current:true};
    assert.equal(Pin.inspect(p,current,[{b:b.slice(0,2),live:true,updated:current.at}]).back,null);
    const r=look(p,b,t+4*q);
    assert.deepEqual(r.back,{from:t+q,to:t+2*q});
    assert.equal(look({...p,best:p.price},b,t+4*q).track,false);
    assert.equal(look({...p,best:p.target},b,t+4*q).track,false);
    assert.equal(look(p,b.slice(1),t+4*q).back,null);
  }
});
test('only same-time live information may enter a developing candle and stale fragments are not treated as full',()=>{
  const p=fixed(),b=bars(2),curr={at:t+q+5000,price:100,current:true};
  b[1].h=108;
  const source={b,live:true,updated:curr.at};
  assert.equal(Pin.inspect(p,curr,[source]).hit.kind,'target');
  assert.equal(Pin.inspect(p,{...curr,current:false},[source]).hit,null);
  source.updated++;
  const r=Pin.inspect(p,curr,[source]);assert.equal(r.hit,null);assert.equal(r.gap,true);
  assert.equal(Pin.inspect(p,{at:t+2*q,price:100},[source]).gap,true);
});
test('pin storage is scoped, validates restored values and tolerates disabled session storage',()=>{
  const entries=new Map(),storage=()=>({setItem:(k,v)=>entries.set(k,v),getItem:k=>entries.get(k),removeItem:k=>entries.delete(k)});
  const first=Pin.store(storage),p=fixed();
  assert.ok(first.write('eth',p));
  const reload=Pin.store(storage);
  assert.deepEqual(reload.read('eth',snapshot()),p);
  assert.equal(reload.read('eth',snapshot(-1)),null);
  assert.equal(reload.read('eth',{...snapshot(),open:103}),null);
  assert.equal(reload.read('btc',snapshot()),null);
  const k=[...entries.keys()][0];
  for(const s of ['bad',JSON.stringify({...p,hours:'3'}),JSON.stringify({...p,until:p.until+q}),JSON.stringify({...p,fee:'1'})]){
    entries.set(k,s);assert.equal(Pin.store(storage).read('eth',snapshot()),null);
  }
  reload.write('eth',null);assert.equal(entries.size,0);
  const fallback=Pin.store(()=>{throw Error('disabled')});
  assert.equal(fallback.read('eth',snapshot()),null);
  assert.equal(fallback.write('eth',p),false);
  assert.equal(fallback.read('eth',snapshot()),p);
  fallback.write('eth',null);assert.equal(fallback.read('eth',snapshot()),null);
});
test('analog denominators distinguish any touch, confirmed first in all and conditional order',()=>{
  const a={n:20,target:7,stop:3,neither:6,unknown:4,uncertain:50};
  assert.deepEqual(Stats.shares(a),['14 из 20 · 70,0%','7 из 20 · 35,0%','7 из 10 · 70,0%']);
  assert.deepEqual(Stats.shares({...a,stop:2,neither:7}),['13 из 20 · 65,0%','7 из 20 · 35,0%','7 из 9']);
  assert.deepEqual(Stats.shares({n:9,target:0,stop:0,unknown:4,neither:5}),['4 из 9','0 из 9','—']);
  assert.deepEqual(Stats.shares({n:0,target:0,stop:0,unknown:0,neither:0}),['—','—','—']);
  assert.doesNotMatch(Stats.rows(null,a),/NaN|Infinity|undefined/);
});
test('a witnessed live touch survives a second touch in the same candle without leaking to earlier replay',()=>{
  const p=fixed(),b=bars(3),at=t+q+5000;
  b[1].h=105;
  const r=Pin.inspect(p,{at,price:105,current:true},[{b:b.slice(0,2),live:true,updated:at}]);
  const observed=Pin.remember(p,r,at);
  assert.notEqual(observed,p);
  assert.equal(look(observed,b,t+q).hit,null);
  b[1].l=95;
  assert.equal(look(p,b,t+2*q).hit.kind,'unknown');
  assert.equal(look(JSON.parse(JSON.stringify(observed)),b,t+2*q).hit.kind,'target');
  assert.equal(Pin.remember(p,{...r,gap:true},at),p);
  assert.equal(Pin.remember(p,r,p.until),p);
});
test('a touch observed in the last partial interval counts only when known before expiry',()=>{
  const p=fixed(-1,t+30000),b=bars(13);
  b[12].l=94;
  const at=p.until-10000;
  const r=Pin.inspect(p,{at,price:95,current:true},[{b,live:true,updated:at}]);
  const known=Pin.remember(p,r,at);
  assert.equal(look(known,b,p.until+q).hit.kind,'target');
  assert.equal(look(p,b,p.until+q).state,'expired');
  assert.equal(look(p,b,p.until+q).gap,true);
});
test('16G reference counts yield distinct denominators, including small subsets',()=>{
  assert.deepEqual(Stats.shares({n:532,target:201,stop:206,unknown:0,neither:125}),
    ['407 из 532 · 76,5%','201 из 532 · 37,8%','201 из 407 · 49,4%']);
});
