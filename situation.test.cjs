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
