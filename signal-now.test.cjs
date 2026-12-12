const test=require('node:test');
const assert=require('node:assert/strict');
const {snapshot,compare}=require('./signal-now.js');
const {warmup}=require('./entry-stats.js');
const q=900000,h=4*q,base=Date.UTC(2025,0,1);
const series=(n,step=q)=>Array.from({length:n},(_,i)=>({t:base+i*step,o:100,c:100,h:100,l:100}));
function modelOf(b,trades){
  return {b,rows:b.map(()=>({})),trades,updated:b.at(-1).t+q-1,live:true,pos:null};
}
function options(b,model,age=2*q){
  const entryAt=b.at(-16).t;
  return {signal:{entryAt,open:100,d:1},quote:100,at:entryAt+age,target:102,stop:98,hours:1,
    model,step:q,sources:{[q]:[{b,live:true}]}};
}
const trade=(start,end,d=1,why='Стоп')=>({start,end,d,why,open:100,close:d===1?98:102});

test('one observation per signal, with matching age, movement, direction, warm-up and pre-signal cutoff',()=>{
  const b=series(300);
  const a=trade(warmup,211),beyond=trade(220,229),early=trade(240,241),reverse=trade(250,260,-1);
  const incomplete=trade(280,289),tooEarly=trade(190,195);
  const m=modelOf(b,[tooEarly,a,beyond,early,reverse,incomplete]);
  b[201].l=97;b[202].h=103; // Immediate stop; from the checkpoint the goal comes first.
  b[220].h=104;b[222].o=101;b[222].h=101; // More than 0.5 percentage points away.
  b[240].l=97;b[280].h=104;
  const r=compare(options(b,m));
  assert.deepEqual(r.immediate,{target:2,stop:2,neither:0,unknown:0,n:4});
  assert.deepEqual(r.delayed,{target:1,stop:0,neither:0,unknown:0,n:1});
  assert.equal(r.alive,2);assert.equal(r.uncertain,0);
});
test('short checkpoints use the live move, the historical checkpoint open and the same percentage distances',()=>{
  const b=series(280),past=trade(210,223,-1);
  past.open=200;b[210]={...b[210],o:200,h:201,l:199,c:200};
  for(let i=211;i<224;i++)Object.assign(b[i],{o:199,h:199,l:199,c:199});
  Object.assign(b[212],{o:198,h:199,l:195,c:196});
  const m=modelOf(b,[past]),opts=options(b,m,2*q+50000);
  Object.assign(opts,{signal:{...opts.signal,d:-1},quote:99,target:98,stop:102});
  const result=compare(opts);
  assert.equal(result.age,2*q);assert.ok(Math.abs(result.move-1)<1e-10);
  assert.equal(result.delayed.target,1);
  assert.equal(compare({...opts,quote:98.4}).delayed.n,0);
  assert.equal(compare({...opts,quote:98.5}).delayed.n,1);
  assert.equal(compare({...opts,signal:{...opts.signal,reason:'Стоп'}}),null);
  assert.equal(compare({...opts,target:101,stop:98}),null);
});
test('survival at hour opens distinguishes reversals, gaps and later stops; mid-bar exit time remains unknown',()=>{
  const big=series(280,h),fine=series(280*4);
  const trades=[trade(200,201),trade(210,211,1,'Разворот'),trade(220,221),trade(230,235)];
  const m=modelOf(big,trades);
  m.rows[220].stop=101;  // next open is below the carried long stop.
  const opts={...options(big,m,h),step:h,sources:{[q]:[{b:fine}],[h]:[{b:big}]}};
  assert.equal(compare(opts).delayed.n,2);
  const r=compare({...opts,at:opts.at+q});
  assert.equal(r.delayed.n,1);assert.equal(r.uncertain,1);
  assert.equal(compare({...opts,at:opts.at+h}).uncertain,0);
});
test('a later strategy exit does not truncate the manual horizon; incomplete windows and ambiguous wicks stay distinct',()=>{
  const b=series(280),m=modelOf(b,[trade(205,205),trade(220,226),trade(235,240)]);
  b[207].h=103;b[220].h=103;b[220].l=97;
  const before=structuredClone(m);
  const opts=options(b,m,0);
  const r=compare(opts);
  assert.deepEqual(r.immediate,{target:1,stop:0,neither:1,unknown:1,n:3});
  assert.deepEqual(r.immediate,r.delayed);
  assert.deepEqual(m,before);
  assert.equal(compare({...opts,sources:{[q]:[{b:b.slice(0,222),live:true}]}}).immediate.n,1);
});
test('snapshot exposes the last entry in each direction and marks provisional intrabar exits',()=>{
  const bars=series(280),m=modelOf(bars,[trade(200,222),trade(245,254,-1,'Разворот'),trade(254,279,1,'Трейлинг')]);
  const s=snapshot(m,q);
  assert.deepEqual(s.signals.map(x=>x.d),[1,-1]);
  assert.equal(s.signals[0].exitUntil,bars[279].t+q);assert.equal(s.signals[0].provisional,true);
  assert.equal(s.signals[1].exitUntil,s.signals[1].exitAt);
  m.pos={start:279,d:-1,open:102};assert.equal(snapshot(m,q).signals[0].reason,undefined);
});
test('state fallback validates the pair, timeframe and group before market access',async()=>{
  const api=require('./api/signal-state.js');
  const res={status(n){this.code=n;return this},end(){}};
  await api({method:'POST'},res);assert.equal(res.code,405);
  for(const query of [{symbol:'SOLUSDT',interval:'15m',group:'All'},{symbol:'BTCUSDT',interval:'1d',group:'All'},
    {symbol:'ETHUSDT',interval:'1h',group:'__proto__'}]){
    await api({method:'GET',query},res);assert.equal(res.code,400);
  }
});
