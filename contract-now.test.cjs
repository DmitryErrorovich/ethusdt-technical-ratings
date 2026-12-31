// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const M=60000,start=Date.UTC(2026,1,1,10),symbol='ETHUSDT';
const query={symbol,from:String(start),minutes:'1'},live={...query,latest:'1'};
function fixture(t){
  delete require.cache[require.resolve('./api/contract.js')];
  const handler=require('./api/contract.js');
  const f={calls:[],clock:start+3*M+10200,quote:{},delay:0,edit:()=>{},status:200};
  t.mock.method(Date,'now',()=>f.clock);
  t.mock.method(global,'fetch',async (url,options)=>{
    const u=new URL(url),q=u.searchParams;
    f.calls.push(u.pathname);
    assert.equal(u.origin,'https://fapi.binance.com');
    assert.equal(options.cache,'no-store');
    assert.equal(options.redirect,'error');
    let data;
    if(u.pathname==='/fapi/v1/exchangeInfo'){
      data={symbols:[{symbol,contractType:'PERPETUAL',status:'TRADING',marginAsset:'USDT',
        quoteAsset:'USDT',filters:[{filterType:'PRICE_FILTER',tickSize:'0.01'}]}]};
    }else if(u.pathname==='/fapi/v1/klines'){
      assert.equal(q.get('interval'),'1m');
      assert.equal(q.get('symbol'),symbol);
      const n=+q.get('limit');
      assert.equal(+q.get('startTime'),start);
      assert(n>=1&&n<=420);
      assert.equal(+q.get('endTime'),start+n*M-1);
      data=Array.from({length:n},(_,i)=>[start+i*M,1800,1802,1799,1801,3,start+(i+1)*M-1]);
      f.edit(data);
    }else{
      assert.equal(u.pathname+u.search,'/fapi/v2/ticker/price?symbol=ETHUSDT');
      if(f.status!==200)return {ok:false,status:f.status};
      data={symbol,price:'1802.45000',time:f.clock-100,...f.quote};
      f.clock+=f.delay;
    }
    return {ok:true,json(){return data}};
  });
  f.run=async (q=live)=>{
    const out={headers:{},setHeader(k,v){this.headers[k]=v},status(code){this.code=code;return this},
      json(value){this.value=value;return this},end(){return this}};
    await handler({query:q,method:'GET'},out);
    assert.equal(out.headers['Cache-Control'],'no-store');
    return out;
  };
  return f;
}
test('Only latest=1 includes a separate developing candle and a fresh trade, even at minute 0 or 419',async t=>{
  const f=fixture(t);
  f.delay=90;
  for(const [n,price,h,l] of [[0,1802.45,180245,179900],[3,1798.51,180200,179851],[419,1800.39,180200,179900]]){
    const at=start+n*M;
    f.clock=at+3000;
    f.quote={price:price.toFixed(2)+'000'};
    const r=await f.run();
    assert.equal(r.code,200);
    assert.deepEqual(r.value,{symbol,market:'USD-M',interval:'1m',t:start,at,asOf:at+3090,served:at+3090,
      bars:Array.from({length:n},()=>[180000,180200,179900,180100]),
      timestamps:Array.from({length:n},(_,i)=>start+i*M),open:180000,
      active:[180000,h,l,Math.round(price*100)],quoteAt:at+2900});
    assert.deepEqual(f.calls.slice(-2),['/fapi/v1/klines','/fapi/v2/ticker/price']);
  }
  assert.equal(f.calls.filter(path=>path.endsWith('price')).length,3);
  f.calls.length=0;
  for(const q of [query,{...query,at:String(start+M)}]){
    const r=await f.run(q);
    assert.equal(r.code,200);
    assert(!('active' in r.value||'quoteAt' in r.value));
  }
  assert.deepEqual(f.calls,['/fapi/v1/klines','/fapi/v1/klines']);
});
test('Reject mixed replay/latest, malformed options and out-of-range windows before fetching',async t=>{
  const f=fixture(t);
  for(const patch of [{at:String(start)},{latest:1},{latest:'0'},{latest:['1']},{latest:'yes'},
    {minutes:undefined},{symbol:'BTCUSDT'},{from:String(start+M)},{foo:'1'}]){
    assert.equal((await f.run({...live,...patch})).code,400);
  }
  for(const clock of [start-1,start+420*M]){
    f.clock=clock;
    assert.equal((await f.run()).code,400);
  }
  assert.equal(f.calls.length,0);
});
test('Reject incomplete or inconsistent current OHLC before requesting the ticker',async t=>{
  const f=fixture(t);
  for(const [k,value] of [[0,start],[1,1802.02],[2,1800.99],[3,1800.01],[4,'1800.001'],[6,0]]){
    f.edit=rows=>{rows.at(-1)[k]=value};
    assert.equal((await f.run()).code,502);
  }
  assert(!f.calls.includes('/fapi/v2/ticker/price'));
});
test('A stale, off-minute, foreign or broken trade cannot fall back to a candle price',async t=>{
  const f=fixture(t),at=start+3*M;
  for(const quote of [{time:at-1},{time:at-M},{time:f.clock+5001},{time:String(f.clock)},
    {time:f.clock-0.1},{symbol:'BTCUSDT'},{price:'1801.011'},{price:0},{price:null}]){
    f.quote=quote;
    const r=await f.run();
    assert.equal(r.code,502);
    assert.deepEqual(Object.keys(r.value),['error']);
  }
  f.quote={time:f.clock+5000};
  assert.equal((await f.run()).code,200);
  f.clock=at+M-500;
  f.quote={time:at+M};
  assert.equal((await f.run()).code,502);
  f.quote={};
  f.delay=500;
  assert.equal((await f.run()).code,502);
  f.clock=at+10000;
  f.delay=-1;
  assert.equal((await f.run()).code,502);
  for(const [code,expected] of [[418,503],[429,503],[500,502]]){
    f.status=code;
    assert.equal((await f.run()).code,expected);
  }
});
