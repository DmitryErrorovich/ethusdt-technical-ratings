// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const M=60000,start=Date.UTC(2026,1,1,10),symbol='ETHUSDT';
const query={symbol,from:String(start),minutes:'1'};
const cursor=n=>({...query,at:String(start+n*M)});
function fixture(t){
  delete require.cache[require.resolve('./api/contract.js')];
  const handler=require('./api/contract.js');
  const f={calls:[],clock:start+432*M+12456,status:200,mutate:()=>{}};
  t.mock.method(Date,'now',()=>f.clock);
  t.mock.method(global,'fetch',async (url,options)=>{
    const u=new URL(url),q=u.searchParams;
    f.calls.push(u);
    assert.equal(u.origin,'https://fapi.binance.com');
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal instanceof AbortSignal);
    let data;
    if(u.pathname==='/fapi/v1/exchangeInfo'){
      data={symbols:[{symbol,contractType:'PERPETUAL',status:'TRADING',marginAsset:'USDT',
        quoteAsset:'USDT',filters:[{filterType:'PRICE_FILTER',tickSize:'0.01000000'}]}]};
    }else{
      assert.equal(u.pathname,'/fapi/v1/klines');
      assert.equal(q.get('interval'),'1m');
      assert.equal(q.get('symbol'),symbol);
      const n=+q.get('limit'),from=+q.get('startTime');
      assert.equal(from,start);
      assert(n>=1&&n<=420);
      assert.equal(+q.get('endTime'),start+n*M-1);
      data=Array.from({length:n},(_,i)=>{
        const time=start+i*M;
        return [time,(1800+i/100).toFixed(2)+'000000','1810.000','1799.99',1801.25,99,time+M-1];
      });
    }
    return {ok:f.status===200,status:f.status,json(){f.mutate(data);return data}};
  });
  f.run=async (q=query,method='GET')=>{
    const out={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},
      json(value){this.value=value;return this},end(){return this}};
    await handler({query:q,method},out);
    assert.equal(out.headers['Cache-Control'],'no-store');
    assert.equal(out.headers['X-Content-Type-Options'],'nosniff');
    return out;
  };
  return f;
}
function onlyOpen(rows){
  rows[rows.length-1]=new Proxy(rows.at(-1),{get(row,k){
    if(k!=='0'&&k!=='1')throw Error('lookahead');
    return row[k];
  }});
}
test('Minute replay exposes only a chronological prefix in cents and its next open',async t=>{
  const f=fixture(t);
  for(const n of [0,1,5,15,16,359,360,365,419,420]){
    f.mutate=rows=>{if(Array.isArray(rows)&&n<420)onlyOpen(rows)};
    const r=await f.run(cursor(n));
    assert.equal(r.code,200);
    const at=start+n*M;
    assert.deepEqual(r.value,{symbol,market:'USD-M',interval:'1m',t:start,at,asOf:at,served:f.clock,
      bars:Array.from({length:n},(_,i)=>[180000+i,181000,179999,180125]),
      timestamps:Array.from({length:n},(_,i)=>start+i*M),open:n===420?null:180000+n});
    assert.equal(+f.calls.at(-1).searchParams.get('limit'),Math.min(n+1,420));
  }
  assert.equal(f.calls.filter(u=>u.pathname.endsWith('exchangeInfo')).length,1);
});
test('Live snapshot uses the server clock and fails closed at minute rollover',async t=>{
  const f=fixture(t);
  f.clock=start+21*M+20;
  f.mutate=a=>{if(Array.isArray(a)){onlyOpen(a);f.clock+=250}};
  const r=await f.run();
  assert.equal(r.code,200);
  assert.equal(r.value.asOf,start+21*M+270);
  assert.equal(r.value.served,r.value.asOf);
  assert.equal(r.value.at,start+21*M);
  assert.equal(r.value.open,180021);
  assert.equal(r.value.bars.length,21);
  f.clock=start+22*M-10;
  assert.equal((await f.run()).code,502);
  const next=await f.run();
  assert.equal(next.value.open,180022);
  assert.equal(next.value.bars.length,22);
  f.clock=start+420*M;
  assert.equal((await f.run()).code,400);
  f.mutate=()=>{};
  assert.equal((await f.run(cursor(420))).value.open,null);
});
test('Minute mode rejects ambiguous, off-grid, future and out-of-plan inputs before fetching',async t=>{
  const f=fixture(t);
  assert.equal((await f.run(query,'POST')).code,405);
  for(const patch of [{symbol:'BTCUSDT'},{symbol:[symbol]},{symbol:'ETHUSDT&interval=1m'},
     {minutes:'0'},{minutes:1},{minutes:['1']},{minutes:'01'},{minutes:'1m'},
     {from:String(start+M)},{from:[String(start)]},{from:undefined},{from:'1e12'},
     {at:''},{at:[String(start)]},{at:String(start+1)},cursor(-1),cursor(421),
     {interval:'5m'},{url:'https://example.org'},{market:'spot'}]){
    assert.equal((await f.run({...cursor(1),...patch})).code,400);
  }
  f.clock=start-1;
  assert.equal((await f.run()).code,400);
  assert.equal((await f.run(cursor(0))).code,400);
  assert.equal(f.calls.length,0);
});
test('Reject missing bars, wrong timestamps, malformed OHLC, non-cent quotes and a foreign tick',async t=>{
  const f=fixture(t);
  f.mutate=a=>{if(a.symbols)a.symbols[0].filters[0].tickSize='0.1'};
  assert.equal((await f.run(cursor(2))).code,502);
  f.clock+=301000;
  for(const mutate of [a=>a.pop(),a=>a.push(a.at(-1)),a=>a[1]=a[0],a=>a[1][0]++,a=>a[0][6]--,
    a=>a[0][1]='1800.011',a=>a[1][2]='1700',a=>a[1][3]=1802,a=>a[1][4]=false,
    a=>a.at(-1)[0]+=M,a=>a.at(-1)[1]='0',a=>a.at(-1)[1]='100.0000001',a=>a.at(-1)[1]=Infinity,
    a=>a.at(-1)[1]=200001,a=>a.at(-1)[1]='1e3']){
    f.mutate=a=>{if(Array.isArray(a))mutate(a)};
    const r=await f.run(cursor(2));
    assert.equal(r.code,502);
    assert.deepEqual(Object.keys(r.value),['error']);
  }
});
test('Minute history does not substitute other data on API errors',async t=>{
  const f=fixture(t);
  for(const [code,expected] of [[418,503],[429,503],[451,502],[500,502]]){
    f.status=code;
    assert.equal((await f.run(cursor(1))).code,expected);
  }
  f.status=200;
  f.mutate=()=>{throw Error('upstream failure')};
  const r=await f.run(cursor(3));
  assert.equal(r.code,502);
  assert(!JSON.stringify(r.value).includes('upstream'));
});
