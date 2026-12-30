// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const {evaluate:read,Q}=require('./entry-check.js');
const {evaluate:quote}=require('./entry-plan.js');

const t=Date.UTC(2026,11,30,8);
function feed(prices,d=1){
  const b=prices.map((p,i)=>({t:t+i*Q,o:p,h:p,l:p,c:p}));
  return {symbol:'ETHUSDT',t,d,tick:.01,price:prices.at(-1),at:b.at(-1).t,b,live:false};
}
test('A15 waits for the first 15m opening, fixes its origin and keeps the original deadline',()=>{
  const a=read(feed([2000]));
  assert.equal(a.now,null);assert.equal(a.quote,null);
  assert.deepEqual([a.C,a.stop,a.tp],[200000,198000,202000]);
  const b=feed([2000,1990,2000,1995,2011,2019.99]);
  const s=read(b);
  assert.deepEqual(s.trail.map(x=>x.group),['fair','other','fair','half','cost']);
  assert.deepEqual([s.first,s.losses,s.regains],[1,2,1]);
  const z=feed(Array(24).fill(2000));z.at+=Q;
  assert.equal(read(z).end.out,'time');assert.equal(read(z).now,null);
  z.b[23].h=2020;
  assert.equal(read(z).end.out,'tp');
});
test('long and short agree to the cent with the personal cost engine on both sides of 1:1',()=>{
  for(const d of [1,-1])for(const start of [1500.50,2000,3456.77]){
    const a=read(feed([start],d));
    for(const i of [-1,0,1]){
      const p=(a.limit+i)/100,z=read(feed([start,p],d)).now;
      const expected=quote({d,target:a.tp/100,stop:a.stop/100,tick:.01,minR:1,qty:1,
        leverage:7,feeIn:5,feeOut:5,slipIn:2,slipOut:2},p);
      assert.equal(z.fair,d*i<=0);assert.equal(z.fair,expected.pass);
      assert.equal(expected.limit,a.limit/100);
      assert(Math.abs(z.goal/100-expected.gain)<1e-8);
      assert(Math.abs(z.risk/100-expected.risk)<1e-8);
    }
  }
});
test('07 keeps a wick, the nearest level and return age separate, also for shorts',()=>{
  for(const d of [1,-1]){
    const a=feed([2000,1992],d);a.b[0].h=2011;
    const r=read(a).returning;
    assert.equal(r.side,d===1?'tp':'sl');assert.equal(r.nearest,d===1?'sl':'tp');
    assert.equal(r.fresh,true);assert.equal(r.firstReturn,1);
    a.b[0].l=1989;assert.equal(read(a).returning.side,'both');
    a.b[0].c=1989;assert.equal(read(a).returning.side,d===1?'sl':'tp');
    const b=feed([2000,1990,2000],d);b.b[0].h=2010;
    assert.equal(read(b).returning,null);
    b.b[0].h=2010.01;
    assert.equal(read(b).returning.fresh,false);
    assert.equal(read(b).returning.nearest,'equal');
    assert.equal(read(b).returning.firstReturn,1);
  }
  for(const n of [21,22,23]){
    const a=feed(Array(n+1).fill(2000));a.b[0].h=2011;
    assert.equal(!!read(a).returning,n<=21);
  }
});
test('the replay cursor does not consume later extrema or the next candle',()=>{
  const a=feed([2000,1994]);
  for(const k of ['h','l','c'])Object.defineProperty(a.b[1],k,{get(){throw Error('lookahead')}});
  a.b.push({t:t+2*Q,get o(){throw Error('future')}});
  assert.equal(read(a).now.fair,true);
  const x=feed([2000,2000,1997]);x.b[0].h=2005;
  assert.equal(read(x).now.near,false);
});
test('the last quote cannot open a simulated position or rewrite the opening',()=>{
  const a=feed([2000,2001]);a.live=true;a.at+=5000;
  a.b[0].l=1993;
  const tail=a.b.at(-1);
  tail.l=tail.c=a.price=1987;
  const s=read(a);
  assert.equal(s.now.fair,false);assert.equal(s.quote.fair,true);assert.equal(s.quote.near,true);
  assert.equal(s.first,null);assert.equal(s.trail.length,1);assert.equal(s.entry,undefined);
  tail.l=1980;assert.equal(read(a).end.out,'sl');assert.equal(read(a).quote,null);
  tail.h=2020;assert.equal(read(a).end.out,'unknown');
});
test('an earlier touch always ends the plan, even when the last quote looks good',()=>{
  for(const d of [1,-1]){
    const a=feed([2000,1996,1995],d);a.b[0].h=2020;
    assert.equal(read(a).end.out,d===1?'tp':'sl');
    assert.equal(read(a).first,null);
    a.b[0].l=1980;
    assert.equal(read(a).end.out,'unknown');
    const b=feed([2000,1980,2000],d);
    assert.equal(read(b).end.how,'gap');assert.equal(read(b).now,null);
  }
});
test('missing, duplicate, off-grid and inconsistent data fail closed',()=>{
  for(const mutate of [
    x=>x.b.splice(1,1),x=>x.b.splice(1,0,x.b[1]),x=>x.b[1].t++,
    x=>x.b[0].l=2001,x=>x.b[0].o=0,x=>x.t+=Q,x=>x.at++,
    x=>x.d=0,x=>x.symbol='BTCUSDT',x=>x.tick=.1,x=>x.price=2002,x=>x.b[1].h=2000.005
  ]){
    const x=feed([2000,2000,2000]);mutate(x);assert.throws(()=>read(x));
  }
});

test('only an opted-in matching signal can read the quote, and delayed replies cannot overwrite it',async()=>{
  const vm=require('node:vm'),fs=require('node:fs');
  const nodes=new Map(),calls=[];
  function element(){
    return {dataset:{},style:{},hidden:true,parentElement:{classList:{toggle(){}}},
      append(){},setAttribute(k,v){this[k]=v}};
  }
  const doc={documentElement:{hasAttribute:()=>true},createElement:element,
    getElementById(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)}};
  const context={document:doc,EntryCheck:require('./entry-check.js'),URLSearchParams,AbortController,
    setTimeout,clearTimeout,fetch:(url,cfg)=>new Promise(resolve=>calls.push({url,cfg,resolve}))};
  const ui=vm.runInNewContext(fs.readFileSync(__dirname+'/entry-check-ui.js','utf8')+'\ncreateEntryCheck()',context);
  const el=id=>nodes.get('ea'+id);
  const a=feed([2000,1990]);
  const p={start:t,d:1,current:false,at:a.at,closed:true};
  const update=(s='ETHUSDT',tf='1h',g='All',point=p)=>ui.update(point,s,tf,g);
  const reply=async(i,obj)=>{
    calls[i].resolve({ok:true,json:async()=>obj});await new Promise(fn=>setImmediate(fn));
  };
  update();assert.equal(calls.length,0);
  el('Toggle').onclick();assert.equal(calls.length,1);
  assert.equal(new URL(calls[0].url,'https://example.test').searchParams.get('at'),String(a.at));
  update('BTCUSDT');assert.equal(el('Check').hidden,true);
  assert(calls[0].cfg.signal.aborted);
  await reply(0,a);assert(el('Data').hidden);
  update('ETHUSDT','4h');update('ETHUSDT','1h','MAs');assert.equal(calls.length,1);
  update();await reply(1,a);
  assert.equal(el('Data').hidden,false);assert.equal(el('Message').hidden,true);
  ui.pause();assert(el('Check').hidden);assert(el('Data').hidden);
  update();await reply(2,{...a,symbol:'BTCUSDT'});
  assert(el('Data').hidden);assert.equal(el('Message').hidden,false);
  el('Toggle').onclick();update();assert.equal(calls.length,3);
  ui.pause();
});
