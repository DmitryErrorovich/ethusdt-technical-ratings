// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {load}=require('./entry-series.js');
const handler=require('./api/contract.js');
const M=60000,T=Date.UTC(2026,1,1,8);
const context=(t=T,cursor=null)=>({t,cursor,pages:[],last:null});
const row=t=>{
  const o=200000+(t-T)/M;
  return [o,o+7,o-6,o+1];
};
// Run the repository's real API handler against a deterministic exchange.
function mock(t){
  const f={now:T+800*M+12000,calls:[],patch:()=>{},pending:0,peak:0};
  t.mock.method(Date,'now',()=>f.now);
  t.mock.method(global,'fetch',async(url,opts)=>{
    assert.equal(opts.cache,'no-store');
    const u=new URL(url,'https://site.test'),q=Object.fromEntries(u.searchParams);
    if(u.pathname==='/api/contract'){
      assert.equal(q.minutes,'1');
      assert.equal(Number(q.from)%(60*M),0);
      assert.equal(q.latest==='1',q.at===undefined);
      f.calls.push(q);f.peak=Math.max(f.peak,++f.pending);
      const out={setHeader(){},end(){},status(s){this.s=s;return this},json(x){this.data=x}};
      await handler({method:'GET',query:q},out);
      f.pending--;
      assert.equal(out.s,200);
      await f.patch(out.data,q,opts);
      return {ok:true,json:async()=>out.data};
    }
    assert.equal(u.origin,'https://fapi.binance.com');
    let data;
    if(u.pathname.endsWith('exchangeInfo')){
      data={symbols:[{symbol:'ETHUSDT',status:'TRADING',contractType:'PERPETUAL',
        marginAsset:'USDT',quoteAsset:'USDT',filters:[{filterType:'PRICE_FILTER',tickSize:'0.01'}]}]};
    }else if(u.pathname.endsWith('/klines')){
      assert.equal(q.interval,'1m');
      assert(+q.limit<=361);
      data=Array.from({length:+q.limit},(_,i)=>{
        const time=+q.startTime+i*M;
        const prices=row(time).map(c=>c/100);
        if(f.cut===time)prices.splice(1,3,'future','future','future');
        return [time,...prices,0,time+M-1];
      });
    }else{
      assert.equal(u.pathname,'/fapi/v2/ticker/price');
      data={symbol:'ETHUSDT',time:f.now-10,price:row(f.now-f.now%M)[3]/100};
    }
    return {ok:true,json:async()=>data};
  });
  return f;
}
test('Grid offsets, exact page seams and replay cutoff. Current OHLC is inaccessible in replay',async t=>{
  const f=mock(t);
  for(const off of [0,15,30,45]){
    const start=T+off*M;
    for(const n of [0,1,90,359-off,360-off,361-off,1440]){
      const at=start+n*M;
      f.now=at+12000;
      f.calls.length=0;
      f.cut=at;
      const history=await load(context(start,at));
      const expected=Array.from({length:n},(_,i)=>row(start+i*M));
      assert.deepEqual(history,{at,quoteAt:at,bars:expected,active:Array(4).fill(row(at)[0])});
      assert.equal(f.calls.length,Math.max(1,Math.ceil((n+off)/360)));
      f.cut=null;
      const live=await load(context(start));
      assert.deepEqual(live,{at,quoteAt:f.now-10,bars:expected,active:row(at)});
      assert.equal(f.calls.at(-1).latest,'1');
    }
  }
  assert(f.peak<=3);
});
test('Only closed pages are reused. The live tail is checked again after every refresh',async t=>{
  const f=mock(t),ctx=context(T+45*M);
  const initial=await load(ctx);
  assert.equal(ctx.pages.length,2);
  f.calls.length=0;
  f.now+=M;
  const next=await load(ctx);
  assert.equal(next.bars.length,initial.bars.length+1);
  assert.deepEqual(next.bars.at(-1),initial.active);
  assert.equal(f.calls.length,1);
  assert.equal(+f.calls[0].from,T+720*M);
  const prior=ctx.last;
  for(const patch of [r=>r.quoteAt-=500,r=>r.bars[5][1]++,r=>r.active[2]++]){
    f.patch=patch;
    await assert.rejects(load(ctx));
    assert.equal(ctx.last,prior);
  }
  f.now+=M;
  f.patch=r=>r.bars.at(-1)[1]--;
  await assert.rejects(load(ctx));
  assert.equal(ctx.last,prior);
});
test('Bad market, gap, OHLC, seam, and stale or future timestamps reject the entire batch',async t=>{
  const f=mock(t);
  for(const patch of [
    r=>r.market='Spot',r=>r.symbol='BTCUSDT',r=>r.interval='15m',r=>r.t+=M,
    r=>r.timestamps[1]+=M,r=>r.bars.pop(),r=>r.bars[1][1]=1,r=>r.bars[1][0]+=0.5,
    r=>{if(r.t===T)r.open++},r=>{if(r.active)r.open++},r=>{if(r.active)r.quoteAt=r.at-1},
    r=>{if(r.active)r.quoteAt=f.now+5001},r=>{if(r.active)r.served++},
    r=>{if(r.active)f.now=r.at+M+12000},r=>{if(!r.active)r.quoteAt=r.at}
  ]){
    const ctx=context();
    f.patch=patch;
    await assert.rejects(load(ctx));
    assert.deepEqual(ctx,context());
  }
});
test('Reject stale contexts, misaligned cursors, and excessive age before making requests',async t=>{
  const f=mock(t),ctx=context();
  await load(ctx);
  f.calls.length=0;
  for(const x of [context(T+M),context(T,T+10),context(T,T-M),context(T,T+900*M),
    {...ctx,t:T+15*M},{...ctx,cursor:T+800*M},{...ctx,pages:[]}])await assert.rejects(load(x));
  await assert.rejects(load(context(T-7*24*60*M)),{code:'history-limit'});
  assert.equal(f.calls.length,0);
});
test('Cancellation or a selection change during a request cannot commit partial pages',async t=>{
  const f=mock(t),ctx=context(),stop=new AbortController();
  f.patch=()=>stop.abort();
  await assert.rejects(load(ctx,stop.signal),{name:'AbortError'});
  assert.deepEqual(ctx,context());
  const calls=f.calls.length;
  await assert.rejects(load(ctx,stop.signal),{name:'AbortError'});
  assert.equal(f.calls.length,calls);
  f.patch=r=>{if(r.active)ctx.t+=15*M};
  await assert.rejects(load(ctx));
  assert.deepEqual(ctx,context(T+15*M));
});
test('A slow response cannot replace a newer snapshot for the same signal',async t=>{
  const f=mock(t),ctx=context();
  let release,started;
  const waiting=new Promise(resolve=>{started=resolve});
  f.patch=async r=>{
    if(!r.active)return;
    started();
    await new Promise(resolve=>{release=resolve});
  };
  const pending=load(ctx);
  await waiting;
  f.patch=()=>{};
  f.now+=2000;
  const fresh=await load(ctx);
  release();
  await assert.rejects(pending);
  assert.equal(ctx.last.quoteAt,fresh.quoteAt);
  assert.equal(ctx.last.bars,fresh.bars);
});
test('Browser export supports seven full days at a 45m offset, with immutable cached bars',async t=>{
  const f=mock(t),ctx=context(T+45*M),week=7*24*60;
  f.now=ctx.t+week*M+12000;
  const sandbox={fetch,Date,URLSearchParams,AbortController,DOMException};
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('./entry-series.js'),'utf8'),sandbox);
  const snap=await sandbox.EntrySeries.load(ctx);
  assert.equal(snap.bars.length,week);
  assert.equal(f.calls.length,29);
  assert.equal(f.peak,3);
  assert.throws(()=>{snap.bars[0][0]=42},TypeError);
  assert.throws(()=>{ctx.pages[0].open=42},TypeError);
  f.now+=M;
  await assert.rejects(sandbox.EntrySeries.load(ctx),{code:'history-limit'});
  assert.equal(f.calls.length,29);
});
test('4h can span four weeks. Only completed blocks for this signal survive reopening',async t=>{
  const f=mock(t),day=1440*M,make=()=>({...context(),tf:'4h'}),seen=[];
  f.now=T+8*day+450*M+12000;
  const first=await load(make(),null,(n,total)=>seen.push([n,total]));
  assert.equal(first.bars.length,8*1440+450);
  assert.deepEqual(seen.at(-1),[33,33]);
  assert.equal(f.calls.length,34);assert.equal(f.peak,3);
  f.calls.length=0;f.now+=M;
  const next=await load(make());
  assert.equal(next.bars.length,first.bars.length+1);
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].latest,'1');
  f.calls.length=0;
  const replay=await load({...make(),cursor:T+8*day});
  assert.equal(replay.bars.length,8*1440);assert.equal(f.calls.length,0);
  assert.deepEqual(replay.active,Array(4).fill(row(T+8*day)[0]));
  const different=await load({...make(),t:T+4*60*M});
  assert.equal(f.calls.length,33);assert.deepEqual(different.bars[0],row(T+4*60*M));
  f.now=T+28*day+12000;
  const edge=await load(make());
  assert.equal(edge.bars.length,28*1440);
  f.now+=M;
  await assert.rejects(load(make()),{code:'history-limit'});
});
