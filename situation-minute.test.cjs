// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {read,load}=require('./situation-minute.js');

const start=Date.UTC(2025,0,1),M=60000,end=start+15*M;
const bars=Array.from({length:15},(_,i)=>({
  t:start+i*M,o:99,h:i===0?100:102,l:98,c:i===1||i===2?101:99,v:.1
}));
const quarter={t:start,o:99,h:102,l:98,c:99,v:1.5};
const full={bars,start,end,level:100,d:1,quarter};
const partial=n=>({...full,bars:bars.slice(0,n),end:start+n*M,quarter:null});
const mirror=b=>({...b,o:200-b.o,h:200-b.l,l:200-b.h,c:200-b.c});

test('one-minute touch, strict penetration, close beyond and return are distinct',()=>{
  assert.deepEqual(read(partial(1)),{count:1,beyond:0,firstAt:null,last:99,
    passed:false,confirmed:null,touch:true,pierce:false});
  assert.equal(read({...partial(1),level:100.01}).touch,false);
  assert.deepEqual(read(partial(3)),{count:3,beyond:2,firstAt:start+2*M,last:101,
    passed:true,confirmed:null,touch:true,pierce:true});
  const wick=read({...partial(3),level:101});
  assert.equal(wick.pierce,true);
  assert.equal(wick.firstAt,null);
  assert.equal(read(partial(4)).passed,false);
  const final=read(full);
  assert.deepEqual(final,{count:15,beyond:2,firstAt:start+2*M,last:99,
    passed:false,confirmed:false,touch:true,pierce:true});
  assert.deepEqual(read({...full,d:-1,bars:bars.map(mirror),quarter:mirror(quarter)}),
    {...final,last:101});
});
test('the first close beyond can be at the exact end of the quarter',()=>{
  const testBars=bars.map((b,i)=>({...b,c:i===14?101:100}));
  const confirmed=read({...full,bars:testBars,quarter:{...quarter,c:101}});
  assert.deepEqual(confirmed,{count:15,beyond:1,firstAt:end,last:101,
    passed:true,confirmed:true,touch:true,pierce:true});
  assert.deepEqual(read({...full,d:-1,bars:testBars.map(mirror),quarter:mirror({...quarter,c:101})}),
    {...confirmed,last:99});
});
test('a complete quarter requires matching OHLC and base volume down to 10^-8',()=>{
  for(const field of ['o','h','l','c','v','t']){
    const changed={...quarter,[field]:quarter[field]+(field==='v'?1e-8:1)};
    assert.equal(read({...full,quarter:changed}),null);
  }
  assert.equal(read({...full,quarter:null}),null);
  assert.equal(read({...partial(14),quarter}),null);
});
test('reject invalid inputs, time gaps, duplicate timestamps, partial and extra minutes',()=>{
  for(const change of [{end:start},{start:start+M},{end:end+M},{end:end-1},{end:end-M},
      {bars:bars.slice(1)},{bars:new Array(15)},{bars:bars.concat(bars[0])},{d:0},{d:'1'},
      {level:'100'},{level:0},{level:Infinity}])assert.equal(read({...full,...change}),null);
  for(const bad of [{t:start},{t:start+3*M},{o:0},{l:-1},{c:103},{h:97},{v:null},{v:-.1},{v:1e-9}]){
    const sample=partial(3);
    sample.bars[1]={...bars[1],...bad};
    assert.equal(read(sample),null);
  }
});

const hosts=['https://data-api.binance.vision','https://api.binance.com'];
const request={symbol:'ETHUSDT',hosts,start,end:start+3*M};
const rows=()=>bars.slice(0,3).map(({t,o,h,l,c,v})=>[
  t,...[o,h,l,c,v].map(x=>x.toFixed(8)),t+M-1,'9.0',2,'0.02','1.98','0'
]);
const ok=data=>({ok:true,status:200,json:async()=>data});
test('one bounded request, exact UTC cutoff, both symbols, validated response',async t=>{
  const mock=t.mock.method(global,'fetch',async()=>ok(rows()));
  for(const symbol of ['ETHUSDT','BTCUSDT']){
    assert.deepEqual(await load({...request,symbol}),bars.slice(0,3));
    const [url,options]=mock.mock.calls.at(-1).arguments;
    const u=new URL(url);
    assert.equal(u.origin+u.pathname,hosts[0]+'/api/v3/klines');
    assert.deepEqual(Object.fromEntries(u.searchParams),{
      symbol,interval:'1m',endTime:String(start+3*M-1),limit:'3'});
    assert.equal(options.credentials,'omit');
    assert.equal(options.cache,'no-store');
  }
  for(const change of [{end:start},{end:end+M},{end:end-1},{symbol:'SOLUSDT'},
      {hosts:[]},{hosts:Array(1)},{hosts:['https://example.invalid']}])await assert.rejects(load({...request,...change}));
  assert.equal(mock.mock.callCount(),2);
});
test('aborted requests stop before fetching or falling back',async t=>{
  const ctrl=new AbortController();
  const mock=t.mock.method(global,'fetch',async(_,options)=>{
    ctrl.abort();
    assert.equal(options.signal.aborted,true);
    return ok(rows());
  });
  for(let i=0;i<2;++i)await assert.rejects(load({...request,signal:ctrl.signal}),{name:'AbortError'});
  assert.equal(mock.mock.callCount(),1);
});
test('timeout stops a stalled source without waiting for a real clock',async t=>{
  let release;
  t.mock.method(global,'setTimeout',(fn,ms)=>{assert.equal(ms,13000);release=fn});
  t.mock.method(global,'fetch',(_,options)=>new Promise((resolve,reject)=>{
    options.signal.addEventListener('abort',()=>reject(options.signal.reason),{once:true});
  }));
  const pending=load({...request,hosts:['']});
  release();
  await assert.rejects(pending);
});
test('secondary source on failure, no partial response or malformed number accepted',async t=>{
  let page=rows();
  const mock=t.mock.method(global,'fetch',async url=>{
    if(url.startsWith(hosts[0]))throw Error('offline');
    return ok(page);
  });
  assert.deepEqual(await load(request),bars.slice(0,3));
  assert.equal(mock.mock.callCount(),2);
  for(const [key,value] of [[0,start+M],[6,start+M],[1,'1e2'],[2,' 100'],[3,'98,00'],
      [4,'99.000000001'],[5,null],[5,true],[5,'-1'],[5,''],[5,Infinity],[5,NaN]]){
    page=rows();page[0][key]=value;
    await assert.rejects(load(request));
  }
  page=rows().slice(1);
  await assert.rejects(load(request));
});
test('rate limit blocks fallback and subsequent requests until retry',async t=>{
  let now=start;
  t.mock.method(Date,'now',()=>now);
  let status=429,wait='120';
  const mock=t.mock.method(global,'fetch',async()=>({ok:false,status,headers:{get:()=>wait}}));
  await assert.rejects(load(request),{retryAt:start+120000});
  now+=119999;
  await assert.rejects(load(request),{retryAt:start+120000});
  assert.equal(mock.mock.callCount(),1);
  now++;status=418;wait=null;
  await assert.rejects(load(request),{retryAt:now+300000});
  assert.equal(mock.mock.callCount(),2);
});
