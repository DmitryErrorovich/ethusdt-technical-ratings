const test=require('node:test');
const assert=require('node:assert/strict');
const {price,compare}=require('./touch-data.js');
const hour=3600000,week=168*hour,at=Date.UTC(2026,11,12,15,37);
const anchor=Date.UTC(2026,11,5,15);
function bar(t,ohlc=[100,102,98,100]){
  const [o,h,l,c]=ohlc;
  return {t,o,h,l,c};
}
function sample(candles,options={}){
  return compare({at,quote:100,target:110,stop:95,hours:candles.length,
    hourly:[{b:candles.map((c,i)=>bar(anchor+i*hour,c))}],...options});
}
const wide=[100,112,92,100],safe=[100,104,97,100];

test('the first hit wins, equality counts, and reversing both barriers swaps outcomes',()=>{
  const path=[[100,110,97,105],[105,108,93,97]];
  assert.deepEqual(sample(path).counts,{target:1,stop:0,neither:0,unknown:0});
  assert.equal(sample(path,{target:95,stop:110}).counts.stop,1);
  assert.equal(sample([safe,safe]).counts.neither,1);
  assert.equal(sample([safe,[94,115,91,100]]).counts.stop,1);
  assert.equal(sample([safe,[111,115,91,100]],{target:95,stop:110}).counts.stop,1);
});
test('lower-timeframe order and gaps can resolve a double touch, missing or inconsistent data cannot',()=>{
  const fine=arr=>[{b:arr.map((c,i)=>bar(anchor+i*hour/4,c))}];
  assert.equal(sample([wide],{quarters:fine([safe,[100,112,98,105],[105,106,92,99],[99,101,98,100]])}).counts.target,1);
  assert.equal(sample([wide],{quarters:fine([safe,[94,112,92,105],safe,safe])}).counts.stop,1);
  for(const quarters of [[],fine([wide,safe,safe]),fine([wide,safe,safe,safe]),
      fine([[100,104,94,100],[100,111,98,100],safe,safe]),
      [{...fine([safe,[94,112,92,105],safe,safe])[0],live:true}]]){
    assert.equal(sample([wide],{quarters}).counts.unknown,1);
  }
});
test('matches the UTC hour weekly, scales both levels from each open, excludes incomplete windows and the current week',()=>{
  const older=anchor-week;
  const old={b:[bar(older,[200,220,199,210]),bar(older+hour,[210,222,205,220])]};
  const newest={b:[bar(anchor,wide),bar(anchor+hour,safe)],live:true};
  const current={b:[bar(anchor+week,wide),bar(anchor+week+hour,wide)]};
  const result=sample([safe,safe],{hourly:[current,newest,old]});
  assert.deepEqual(result,{n:1,counts:{target:1,stop:0,neither:0,unknown:0},first:older,last:older});
  assert.equal(sample([safe,safe],{hourly:[old,old]}).n,1);
  const gap={b:[bar(anchor,wide),bar(anchor+2*hour,safe)]};
  assert.equal(sample([safe,safe],{hourly:[gap]}).n,0);
});
test('validates editable decimal prices, opposite sides and complete horizons',()=>{
  assert.equal(price('1433,50'),1433.5);
  for(const text of ['','0x32','1e3','1,2.3','-1'])assert.ok(Number.isNaN(price(text)));
  for(const input of [{target:100},{stop:111},{target:0},{hours:0},{hours:169},{hours:1.5},{quote:NaN}]){
    assert.equal(sample([wide],input),null);
  }
});
test('quote fallback restricts symbols, preserves exchange time and rejects unavailable quotes',async t=>{
  const api=require('./api/quote.js');
  const res={setHeader(){},status(code){this.code=code;return this},end(){},json(body){this.body=body}};
  const tick={symbol:'ETHUSDT',lastPrice:'1474.58',closeTime:at};
  const fetch=t.mock.method(global,'fetch',async()=>({ok:true,json:async()=>tick}));
  await api({method:'GET',query:{symbol:'OTHER'}},res);assert.equal(res.code,400);
  await api({method:'POST',query:{}},res);assert.equal(res.code,405);assert.equal(fetch.mock.callCount(),0);
  await api({method:'GET',query:{symbol:'ETHUSDT'}},res);assert.equal(res.code,200);
  assert.deepEqual(res.body,{price:1474.58,at});
  tick.symbol='BTCUSDT';
  await api({method:'GET',query:{symbol:'ETHUSDT'}},res);assert.equal(res.code,502);
});
