const test=require('node:test');
const assert=require('node:assert/strict');
const seed=require('./market/seed.json');
const Q=900000;
const mockBar=(t,p)=>[t,p,p+1,p-1,p];
const binance=([t,o,h,l,c])=>[t,...[o,h,l,c].map(x=>(x/100).toFixed(8)),'0',t+Q-1];
function series(n){
  return Array.from({length:n},(_,i)=>mockBar(seed.last+i*Q,seed.last_bar[4]+i));
}
function source(n,changed=false){
  const serverTime=seed.last+n*Q+19000;
  const rows=[seed.last_bar,...series(n)].map(binance);
  if(changed)rows[0][1]=rows[0][2];
  return {clock:()=>serverTime,query:async path=>{
    if(path==='time')return {serverTime};
    const args=new URLSearchParams(path.split('?')[1]);
    assert.equal(args.get('symbol'),'ETHUSDT');assert.equal(args.get('interval'),'15m');
    assert(Number(args.get('limit'))<=1000);
    return rows.filter(x=>x[0]>=Number(args.get('startTime'))&&x[0]<=Number(args.get('endTime')));
  }};
}
test('Stage 10 fixture, strict boundaries, integer ticks and sealed quarter-hours',async()=>{
  const {validate,feed,view}=await import('./market/engine.mjs');
  const {cents}=await import('./market/refresh.mjs');
  const s=validate(structuredClone(seed));
  const before=view(s)['strict:16'];
  assert.equal(before.confirmed.guard,175522);
  assert.equal(before.confirmed.d,-1);
  assert.equal(cents('1665.49000000'),166549);
  assert.throws(()=>cents('11.010001'));
  const [b,k]=series(2);
  assert.throws(()=>feed(s,b,b[0]+Q-1),/unclosed/);
  assert.throws(()=>feed(s,k,k[0]+Q),/gap/);
  feed(s,b,b[0]+Q);
  assert.deepEqual(feed(s,b,b[0]+Q),[]);
  assert.deepEqual(view(s)['strict:16'].confirmed,before.confirmed);
  assert.throws(()=>feed(s,mockBar(b[0],100),b[0]+Q),/revision/);
});
test('ordered backfill verifies overlap and refuses missing or revised rows',async()=>{
  const {collect}=await import('./market/refresh.mjs');
  const {query,clock}=source(1400);
  assert.deepEqual((await collect(seed,query,clock)).bars,series(1400));
  const other=source(1,true);
  await assert.rejects(collect(seed,other.query,other.clock),/revision/);
  await assert.rejects(collect(seed,async path=>path==='time'?query(path):(await query(path)).slice(1),clock),/incomplete/);
  await assert.rejects(collect(seed,query,()=>0),/clock/);
});
test('database restore must agree with candle ledger and yields the same projection after restart',async()=>{
  const {advance,restore}=await import('./market/refresh.mjs');
  const s=restore(null,seed,[]),bars=series(690),server=seed.last+690*Q;
  const one=advance(s,{bars,server},[],[]);
  const mid=restore(null,seed,[]);
  const first=advance(mid,{bars:bars.slice(0,680),server},[],[]);
  const record={watermark:String(mid.last),checkpoint:mid,checksum:first.checksum};
  const recent=bars.slice(8,680);
  for(const broken of [null,{...record,watermark:0},{...record,checksum:'x'}])
    assert.throws(()=>restore(broken,seed,recent));
  assert.throws(()=>restore(record,seed,recent.slice(1)));
  const resumed=restore(structuredClone(record),seed,recent);
  const two=advance(resumed,{bars:bars.slice(680),server},recent,first.snapshot.journal);
  assert.equal(one.checksum,two.checksum);
  assert.deepEqual(one.snapshot,two.snapshot);
  assert.deepEqual(one.events,[...first.events,...two.events]);
  assert.equal(two.snapshot.prices.length,672);
  assert(two.snapshot.journal.every(e=>e.stream.startsWith('strict:')&&e.t>server-96*Q));
});
test('public market API isolates internal fields, rejects POST and handles unavailable data',async t=>{
  const handler=require('./api/market.js');
  const {advance}=await import('./market/refresh.mjs');
  const bars=series(672),server=seed.last+672*Q;
  const {snapshot}=advance(structuredClone(seed),{bars,server},[],[]);
  const res={headers:{},setHeader(k,v){this.headers[k]=v},status(k){this.code=k;return this},end(){},json(x){this.body=x}};
  const original=global.fetch;
  t.after(()=>{global.fetch=original});
  global.fetch=async (url,opts)=>{
    assert.equal(url,'https://jgxsobezqhqxcbcpzbrj.supabase.co/functions/v1/eth-structure');
    assert.equal(opts.headers['x-region'],'eu-west-1');
    return {ok:true,json:async()=>({...snapshot,checkpoint:'private'})};
  };
  await handler({method:'POST'},res);assert.equal(res.code,405);
  await handler({method:'GET'},res);assert.equal(res.code,200);
  assert.equal(res.body.checkpoint,undefined);assert.equal(res.body.asOf,server);
  global.fetch=async()=>({ok:false});
  await handler({method:'GET'},res);assert.equal(res.code,503);
});
