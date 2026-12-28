// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const Q=900000,last=Date.UTC(2026,1,1,10,15),now=last+110000;
function fixture(t,detail=false){
  delete require.cache[require.resolve('./api/contract.js')];
  const handler=detail?require('./api/entry-bars.js'):require('./api/contract.js');
  const f={calls:[],clock:now,transform:(_path,data)=>data};
  t.mock.method(Date,'now',()=>f.clock);
  t.mock.method(global,'fetch',async(url,opts)=>{
    const u=new URL(url),q=u.searchParams,path=u.pathname;
    f.calls.push(u);
    assert.equal(u.origin,detail&&path.startsWith('/api/')?'https://data-api.binance.vision':'https://fapi.binance.com');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    assert(opts.signal instanceof AbortSignal);
    assert.equal(opts.headers,undefined);
    let data;
    if(path==='/fapi/v1/exchangeInfo'){
      data={symbols:['ETHUSDT','BTCUSDT'].map(symbol=>({
        symbol,contractType:'PERPETUAL',status:'TRADING',marginAsset:'USDT',quoteAsset:'USDT',
        pricePrecision:4,filters:[{filterType:'PRICE_FILTER',tickSize:symbol==='ETHUSDT'?'0.01':'0.10'}]
      }))};
    }else if(path==='/fapi/v1/klines'||(detail&&path==='/api/v3/klines')){
      const step=detail?300000:Q;
      assert.equal(q.get('interval'),detail?'5m':'15m');
      assert(['BTCUSDT','ETHUSDT'].includes(q.get('symbol')));
      data=Array.from({length:+q.get('limit')},(_,i)=>{
        const open=+q.get('startTime')+i*step;
        return [open,'101.20','107','99.00','105.00','10',open+step-1];
      });
    }else if(path==='/fapi/v2/ticker/price'){
      data={symbol:q.get('symbol'),time:f.clock-12,price:'108.10'};
    }else assert.fail('Unexpected endpoint');
    return {ok:!f.status,status:f.status,json:()=>f.transform(path,data)};
  });
  f.run=async(query={symbol:'ETHUSDT'},method='GET')=>{
    const res={headers:{},setHeader(k,v){this.headers[k]=v},status(v){this.code=v;return this},
      json(value){this.value=value;return this},end(){return this}};
    await handler({method,query},res);
    assert.equal(res.headers['Cache-Control'],'no-store');
    assert.equal(res.headers['X-Content-Type-Options'],'nosniff');
    return res;
  };
  return f;
}
test('USD-M snapshots use exchange time, instrument tick and newest trade',async t=>{
  const f=fixture(t),r=await f.run();
  assert.equal(r.code,200);
  assert.deepEqual(r.value,{symbol:'ETHUSDT',at:now-12,price:108.10,tick:.01,b:[
    ...Array.from({length:48},(_,i)=>({t:last+(i-48)*Q,o:101.2,h:107,l:99,c:105})),
    {t:last,o:101.2,h:108.1,l:99,c:108.1}
  ]});
  assert.equal(f.calls.at(-1).pathname,'/fapi/v2/ticker/price');
  f.clock+=1000;
  assert.equal((await f.run()).value.at,now+988);
  assert.equal(f.calls.filter(u=>u.pathname.endsWith('exchangeInfo')).length,1);
  assert.equal(f.calls.filter(u=>u.pathname.endsWith('price')).length,2);
  assert.equal(f.calls.filter(u=>u.pathname.endsWith('klines')).length,2);
  f.clock+=300000;
  await f.run();
  assert.equal(f.calls.filter(u=>u.pathname.endsWith('exchangeInfo')).length,2);
});
test('Window includes at least two prior 4h ranges and caps older plans',async t=>{
  const f=fixture(t),symbol='BTCUSDT';
  for(const [stamp,n] of [[last-1234,49],[last,49],[last-48*Q-1,50],[now-168*3600000,673],[last-1200*Q,700]]){
    const r=await f.run({symbol,from:String(stamp)});
    assert.equal(r.code,200);
    assert.equal(r.value.symbol,symbol);
    assert.equal(r.value.tick,.1);
    assert.equal(r.value.b.length,n);
    assert.equal(r.value.b[0].t,last-(n-1)*Q);
    assert.equal(r.value.b.at(-1).t,last);
  }
});
test('A historical cursor exposes exactly its open, no high, low, close or live ticker',async t=>{
  const f=fixture(t),symbol='ETHUSDT',at=String(last-9600*Q);
  f.transform=(path,data)=>{
    if(path.endsWith('klines')){
      data[data.length-1]=new Proxy(data.at(-1),{get(row,k){
        if(k!=='0'&&k!=='1')throw Error('Future field read');
        return row[k];
      }});
    }
    return data;
  };
  for(const [from,n] of [[undefined,49],[at,49],[String(+at-50*Q+1000),51],[String(+at-720*Q),700]]){
    const r=await f.run({symbol,at,from});
    assert.equal(r.code,200);
    assert.equal(r.value.at,+at);
    assert.equal(r.value.price,101.2);
    assert.equal(r.value.b.length,n);
    assert.deepEqual(r.value.b.at(-1),{t:+at,o:101.2,h:101.2,l:101.2,c:101.2});
    if(n>1)assert.equal(r.value.b.at(-2).c,105);
  }
  assert(!f.calls.some(u=>u.pathname.endsWith('ticker/price')));
  f.transform=(path,data)=>path.endsWith('klines')?data.slice(1):data;
  assert.equal((await f.run({symbol,at})).code,502);
});
test('Reject unsupported methods, pairs, duplicate and injected query values before requests',async t=>{
  const f=fixture(t),symbol='ETHUSDT';
  assert.equal((await f.run({symbol},'POST')).code,405);
  for(const v of [{},{symbol:'ETHUSD_PERP'},{symbol:[symbol]},{symbol:'BTCUSDT&interval=1m'},
    {symbol,url:'https://example.org'},{symbol,from:[String(now)]},{symbol,from:'1e12'},
    {symbol,from:'-100'},{symbol,from:'NaN'},{symbol,from:String(now+5001)},
    {symbol,at:[String(last)]},{symbol,at:String(last-10)},{symbol,at:String(last+Q)},
    {symbol,at:String(last),from:String(last+1)},{symbol,at:''}]){
    assert.equal((await f.run(v)).code,400);
  }
  assert.equal(f.calls.length,0);
});
test('No fallback on halted contract, malformed data, gaps or old or mismatched tickers',async t=>{
  const f=fixture(t);
  for(const change of [m=>m.status='BREAK',m=>m.contractType='CURRENT_QUARTER',
    m=>m.quoteAsset='USDC',m=>m.filters[0].tickSize='0',m=>m.marginAsset='BTC']){
    f.transform=(path,data)=>{if(path.endsWith('exchangeInfo'))change(data.symbols[0]);return data};
    assert.equal((await f.run()).code,502);
  }
  for(const change of [a=>a.pop(),a=>a[1][0]+=Q,a=>a[1][6]++,a=>a[1][4]='9999',
    a=>a[0][3]=0,a=>a[1][1]=true,a=>a[1][4]='Infinity']){
    f.transform=(path,data)=>{if(path.endsWith('klines'))change(data);return data};
    assert.equal((await f.run()).code,502);
  }
  for(const bad of [{symbol:'BTCUSDT'},{time:now-90000},{time:now+5001},{time:now+.3},
    {price:'0'},{price:null},{price:'NaN'},{price:'-5'},{price:'0xa0'}]){
    f.transform=(path,data)=>path.endsWith('price')?{...data,...bad}:data;
    const r=await f.run();
    assert.equal(r.code,502);
    assert.deepEqual(Object.keys(r.value),['error']);
  }
  f.clock=last+5;
  assert.equal((await f.run()).code,502); // Still quoting the prior quarter.
});
test('Rate limits and transport failures fail closed',async t=>{
  const f=fixture(t);
  for(const code of [418,429,451,500]){
    f.status=code;
    assert.equal((await f.run()).code,code===418||code===429?503:502);
  }
  f.status=0;
  f.transform=()=>{throw Error('private upstream detail')};
  const r=await f.run();
  assert.equal(r.code,502);
  assert(!JSON.stringify(r.value).includes('private'));
});
test('5m detail contains only closed candles from the selected market up to the cursor',async t=>{
  const f=fixture(t,true),symbol='ETHUSDT',F=300000;
  for(const [market,base] of [['spot','https://data-api.binance.vision/api/v3/klines'],
    ['perp','https://fapi.binance.com/fapi/v1/klines']]){
    for(const at of [now,Date.UTC(2025,0,1,4),last-1]){
      const r=await f.run({symbol,market,at:String(at)}),end=at-at%F;
      assert.equal(r.code,200);
      const u=f.calls.at(-1);
      assert.equal(u.origin+u.pathname,base);
      assert.deepEqual(Object.fromEntries(u.searchParams),{
        symbol,interval:'5m',startTime:String(end-96*F),endTime:String(end-1),limit:'96'
      });
      assert.deepEqual(r.value,{symbol,market,at,b:
        Array.from({length:96},(_,i)=>({t:end+(i-96)*F,o:101.2,h:107,l:99,c:105}))});
    }
  }
  assert.equal(f.calls.length,6);
});
test('5m rejects missing, future, ambiguous and foreign market parameters',async t=>{
  const f=fixture(t,true),q={symbol:'ETHUSDT',market:'spot',at:String(now)};
  assert.equal((await f.run(q,'POST')).code,405);
  for(const change of [{symbol:'BTCUSDT'},{symbol:['ETHUSDT']},{market:'futures'},{market:['spot']},
    {market:'spot&url=bad'},{market:undefined},{at:undefined},{at:''},{at:[q.at]},{at:String(now+5001)},
    {at:'1e12'},{url:'https://example.org'}]){
    assert.equal((await f.run({...q,...change})).code,400);
  }
  f.clock=last-1;
  assert.equal((await f.run({...q,at:String(last)})).code,400);
  assert.equal(f.calls.length,0);
});
test('5m rejects missing, duplicate, future or malformed bars and does not switch markets on errors',async t=>{
  const f=fixture(t,true),q={symbol:'ETHUSDT',market:'perp',at:String(now)};
  for(const change of [a=>a.pop(),a=>a.push(a.at(-1)),a=>a[6]=a[5],a=>a[1][0]++,a=>a[95][6]++,
    a=>a[7][2]='10',a=>a[0][3]=false,a=>a[3][4]='0',a=>a[16][1]='NaN',a=>a.length=0]){
    f.transform=(_path,data)=>{change(data);return data};
    assert.equal((await f.run(q)).code,502);
  }
  f.status=429;
  assert.equal((await f.run(q)).code,502);
  f.status=0;
  f.transform=()=>{throw Error('timeout')};
  assert.equal((await f.run(q)).code,502);
  assert(f.calls.every(u=>u.origin==='https://fapi.binance.com'));
});
