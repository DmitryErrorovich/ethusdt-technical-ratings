// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const archive=require('./history.cjs');
const TR=require('./core.js');
const handler=require('./api/history.js');

test('archive service enforces the supported pair and timeframe and returns compact bars',async()=>{
  const interval='4h',step=TR.intervals[interval],count=archive.counts[interval];
  const now=Date.UTC(2026,0,1),start=now-(count-1)*step;
  const query=async(name,p)=>{
    if(name==='time')return {serverTime:now+1};
    assert.equal(p.symbol,'ETHUSDT');
    const end=Math.min(now,p.endTime),last=Math.floor((end-start)/step);
    return Array.from({length:Math.min(p.limit,last+1)},(_,j)=>{
      const i=last-Math.min(p.limit,last+1)+1+j,t=start+i*step;
      return [t,100,102,98,101,5,t+step-1];
    });
  };
  const result=await archive.load(query,'ETHUSDT',interval);
  assert.equal(result.b.length,count);
  assert.deepEqual(archive.compact(result).b[0],[start,100,102,98,101,5]);
  await assert.rejects(archive.load(query,'SOLUSDT',interval),/Некорректная/);
  await assert.rejects(archive.load(query,'ETHUSDT','5m'),/Некорректная/);
});

test('history endpoint rejects unsupported requests before contacting Binance',async()=>{
  const response=()=>{
    const r={statusCode:0,body:null,headers:{}};
    r.status=code=>(r.statusCode=code,r);
    r.json=body=>(r.body=body,r);
    r.end=()=>r;
    r.setHeader=(key,value)=>{r.headers[key]=value};
    return r;
  };
  const invalid=response();
  await handler({method:'GET',query:{symbol:'SOLUSDT',interval:'4h'}},invalid);
  assert.equal(invalid.statusCode,400);
  assert.match(invalid.body.error,/Некорректная/);
  const method=response();
  await handler({method:'POST',query:{}},method);
  assert.equal(method.statusCode,405);
});
