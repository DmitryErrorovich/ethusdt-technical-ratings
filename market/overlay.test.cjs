// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const overlay=require('./overlay.js');
const Q=900000,H=4*Q,T=Date.UTC(2025,0,19,10);
function snapshot(t=T,close=322600){
  const frames={};
  for(const n of [1,4,16]){
    const d=n===16?1:-1,guard=d===1?318636:330000,boundary=t-t%(n*Q);
    const confirmed={d,t:boundary,guard,guard_known:T-2*H,anchor:d===1?292000:338000};
    const live={as_of:t,close,age_ms:142*H,next_native_close:boundary+n*Q,
      signed_distance_to_guard_pct:100*d*(close/guard-1),move_from_anchor_pct:10.48,
      current_bar_state:n===16?'returned':'no_breach'};
    frames[n]={confirmed,live,status:'active'};
  }
  return {version:'mi-stage10-v1',symbol:'ETHUSDT',asOf:t,prices:Array(672).fill(close),frames};
}
function chart(t=T,close=322600){
  const bar={t:t-Q,c:close/100};
  return {step:H,quarter:{updated:t,live:true,b:[bar,{t}]},
    m:{updated:t,b:[{t:t-t%H}],rows:[{d:-1}]}};
}
test('real Stage 10 projection passes the display contract',async()=>{
  const {advance}=await import('./refresh.mjs');
  const seed=structuredClone(require('./seed.json')),server=seed.last+672*Q;
  const bars=Array.from({length:672},(_,i)=>[seed.last+i*Q,158000,158002,157999,158001]);
  const {snapshot:s}=advance(seed,{bars,server},[],[]);
  assert.equal(overlay.valid(s,server),true);
});
test('refuse wrong pair, future snapshot, wrong units, inconsistent periods or gap',()=>{
  assert(overlay.valid(snapshot(),T));
  for(const change of [s=>s.symbol='BTCUSDT',s=>s.version='v0',s=>s.frames[16].confirmed.t+=Q,
    s=>s.frames[16].confirmed.guard_known=T,s=>s.frames[4].live.close++,
    s=>s.frames[16].confirmed.guard/=100,s=>s.frames[4].live.signed_distance_to_guard_pct++,
    s=>s.frames[1].live.next_native_close+=Q,s=>s.frames[1].live=null,s=>s.prices.pop(),
    s=>s.prices[s.prices.length-15]=null]){
    const s=snapshot();change(s);assert(!overlay.valid(s,T));
  }
  assert(!overlay.valid(snapshot(T+Q),T));
});
test('suppress the line in history and on missing, stale or mismatched 15m candles',()=>{
  const s=snapshot();
  assert.equal(overlay.issue(s,T,chart()),'');
  const c=chart();c.quarter.live=false;c.quarter.b.pop();
  assert.equal(overlay.issue(s,T,c),'');
  for(const change of [x=>x.m.cached=true,x=>x.failed=true,x=>x.history=true,
    x=>x.quarter.b[0].t-=Q,x=>x.quarter.b[0].c+=.01,x=>x.quarter=null]){
    const x=chart();change(x);assert(overlay.issue(s,T,x));
  }
  assert(overlay.issue(s,T+Q,chart()));assert(overlay.issue(s,T,chart(),true));
});
test('describe closed and intrabar states independently of current strategy position',()=>{
  const f=snapshot().frames[16];
  for(const [state,text] of [['returned',/вернулась/],['beyond',/пока не подтверждён/],
    ['wick_only',/Прокол/],['touch_only',/коснулась/],['no_breach',/ниже/]]){
    f.live.current_bar_state=state;assert.match(overlay.describe(f,16,T),text);
  }
  f.confirmed.close_breach=1;
  assert.match(overlay.describe(f,16,f.confirmed.t),/Слом подтверждён/);
  const s=snapshot();s.frames[16]={confirmed:{t:f.confirmed.t,d:0,close_breach:1},status:'unconfirmed',live:null};
  assert(overlay.valid(s,T));assert.match(overlay.describe(s.frames[16],16,T),/пока не подтверждена/);
  assert.match(overlay.relation({d:-1},4,16,1),/против/);
  assert.match(overlay.relation({d:1},1,16,1),/по направлению/);
  assert.match(overlay.relation({d:0},1,16,1),/вне позиции/);
  assert.match(overlay.relation({d:0,exits:[{why:'Стоп'}]},1,16,1,true),/предварительный выход/);
});
test('guard starts at confirmation, including a sub-hour position inside a 4h chart candle',()=>{
  const ops=[],g=new Proxy({},{get:(_,key)=>(...args)=>ops.push([key,...args])});
  const guard={price:100,known:T+2*H},bounds={left:10,right:230,top:5,bottom:400,dx:40,x:i=>30+i*40,y:p=>p,start:0,begin:T,step:4*H};
  overlay.line(g,guard,bounds);
  assert.deepEqual(ops.find(o=>o[0]==='moveTo'),['moveTo',30,100]);
  overlay.tag(g,guard,{...bounds,occupied:[100,78,122]});
  const label=ops.find(o=>o[0]==='fillText');
  assert.equal(label[1],'100,00');assert(Math.abs(label[3]-100)>=44);
});
function fixture(){
  let t=T,view=chart(),guard,controller;
  const timers=new Map(),requests=[],nodes={},listeners={};let id=0;
  class Clock extends Date{static now(){return t}}
  const node=key=>nodes[key]??={setAttribute(k,v){this[k]=v},querySelector(){return node(key+'b')}};
  const document={hidden:false,getElementById:node,addEventListener(k,f){listeners[k]=f}};
  const ctx=vm.createContext({document,Date:Clock,AbortController,module:{exports:{}},
    fetch:(path,opts)=>new Promise(resolve=>requests.push({path,opts,reply:(data,ok=true)=>resolve({ok,headers:{get:()=>null},json:async()=>({...data,servedAt:t})})})),
    setTimeout(fn,delay){timers.set(++id,{fn,at:t+delay});return id},
    clearTimeout(k){timers.delete(k)}});
  vm.runInContext(fs.readFileSync(__dirname+'/overlay.js','utf8'),ctx);
  const draw=()=>{guard=controller.present(view)};
  controller=ctx.module.exports.create(draw);controller.setPair('ETHUSDT');
  function advance(end){
    while(timers.size){
      const [key,event]=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if(event.at>end)break;
      timers.delete(key);t=event.at;event.fn();
    }
    t=end;
  }
  return {nodes,requests,controller,advance,timers,draw,get guard(){return guard},
    hide(flag){document.hidden=flag;listeners.visibilitychange()},
    update(time){view=chart(time);view.m.updated=view.quarter.updated=t;draw()}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
function january(){
  const s=snapshot(),f=s.frames[16];
  s.prices.splice(-9,9,327606,326405,323850,323016,322190,317343,317394,319840,322600);
  f.live.depth_bounds=[1-30600/60572,1-30600/60572];
  s.journal=[{stream:'strict:16',type:'child_close_beyond',t:T-3*Q}];
  return s;
}
test('Jan 19 10:00 UTC counts actual 15m closes including consecutive ones and uses the unrounded price delta',async()=>{
  const s=january(),f=fixture(),{nodes}=f;
  assert(overlay.valid(s,T));
  assert.deepEqual(overlay.history(s,16).points.map(p=>+p.gap.toFixed(2)),[1.12,-.41,-.39,.38,1.24]);
  nodes.structure.onclick();f.requests[0].reply(s);await settle();
  assert.equal(nodes.msCount.textContent,'2 из 8');
  assert.equal(nodes.msState.textContent,'Выход и возврат');
  assert.equal(nodes.msBreak.textContent,'Нет');
  assert.equal(nodes.msDelta.textContent,'Отдаляется · +0,87 п.п. за 15 мин');
  assert.equal(nodes.msMove.textContent,'+10,48%');
  assert.equal(nodes.msStage.textContent,'Коррекция');
  assert.equal(nodes.msDepth.textContent,'49,48%');
  assert(nodes.msReset.hidden);
  nodes.ms4.onclick();assert.equal(nodes.msCount.textContent,'Пока нет');
  nodes.ms1.onclick();assert.equal(nodes.msCountTitle.textContent,'Цена закрытия');
  nodes.ms16.onclick();assert.equal(nodes.msCount.textContent,'2 из 8');
  assert.equal(f.requests.length,1);
});
test('a new or promoted guard resets the plot and cannot itself cause a price trend',async()=>{
  const s=snapshot(),r=s.frames[4].confirmed;
  Object.assign(r,{guard_known:T,promotion:1});
  const hist=overlay.history(s,4);
  assert.equal(hist.reset,true);assert.equal(hist.delta,null);
  assert.deepEqual(hist.points.slice(0,4).map(p=>p.gap),[null,null,null,null]);
  const f=fixture();
  f.nodes.structure.onclick();f.requests[0].reply(s);await settle();f.nodes.ms4.onclick();
  assert(!f.nodes.msReset.hidden);
  assert.equal(f.nodes.msDelta.textContent,'Новая граница');
  assert(f.nodes.msDot3.hidden);assert(!f.nodes.msDot4.hidden);
  assert.equal(f.nodes.msState.textContent,'Перенос границы');
  const next=snapshot(T+Q);next.frames[4].confirmed.guard_known=T;
  const later=overlay.history(next,4);
  assert.equal(later.points[2].gap,null);
  assert.equal(later.delta,0);assert.equal(later.trend,'Без изменений');
});
test('on a falling structure a higher close reduces the signed gap, equality does not count as a break',()=>{
  const s=snapshot(T+3*Q,330001);
  s.prices.splice(-5,5,331000,331000,330000,329999,330001);
  s.frames[4].live.current_bar_state='beyond';
  const bar=overlay.candle(s,4),h=overlay.history(s,4);
  assert.equal(bar.total,3);assert.equal(bar.beyond,1);
  assert.equal(h.trend,'Выход за границу');assert(h.delta<0);
  assert(h.points[4].gap<0);assert(h.points[2].gap===0);
  s.prices.splice(-2,2,330010,330001);
  assert.equal(overlay.history(s,4).trend,'Приближается');
  s.prices.splice(-2,2,330001,330010);
  assert.equal(overlay.history(s,4).trend,'Дальше за границу');
  s.prices.splice(-2,2,330010,329900);
  assert.equal(overlay.history(s,4).trend,'Возврат');
});
test('native close starts an empty intrabar window, even following a confirmed break',()=>{
  const s=snapshot(T+2*H);
  for(const n of [1,4,16]){
    const r=s.frames[n].confirmed;
    Object.assign(r,{close_breach:1,guard_known:r.t});
    const bar=overlay.candle(s,n);
    assert.equal(bar.total,0);assert.equal(bar.beyond,0);
    assert.equal(bar.closed,'Прежняя пробита');
    assert.equal(overlay.history(s,n).delta,null);
  }
});
test('depth is a fraction of the excursion, keeps ranges and handles a full retracement',()=>{
  const leg=depth_bounds=>overlay.movement({depth_bounds});
  assert.equal(leg([0,0]).stage,'На экстремуме');
  assert.equal(leg([0,.27]).stage,'У экстремума');
  assert.equal(leg([.122,.38]).depth,'12,20–38,00%');
  assert.equal(leg([.401001,.401002]).depth,'40,10–40,11%');
  assert.equal(leg([1,1]).stage,'У начала движения');
  assert.equal(leg([1.13,1.13]).depth,'113,00%');
  for(const b of [undefined,[null,null],[.3,.1],[-1,0],[0,NaN]])assert.equal(leg(b).depth,'—');
});
test('unconfirmed frame hides prior details, without affecting other periods',async()=>{
  const s=january(),f=fixture(),{nodes}=f;
  s.frames[4]={confirmed:{t:T,d:0,close_breach:1},status:'unconfirmed',live:null};
  nodes.structure.onclick();f.requests[0].reply(s);await settle();
  assert(!nodes.msDetail.hidden);
  nodes.ms4.onclick();assert(nodes.msDetail.hidden);assert(!f.guard);
  nodes.ms16.onclick();assert(!nodes.msDetail.hidden);assert(f.guard);
});
test('opt-in only, switch intervals without requests, isolate late ETH responses and pause in background',async()=>{
  const f=fixture(),{nodes,requests,controller}=f;
  assert.equal(requests.length,0);
  nodes.structure.onclick();assert.equal(requests[0].path,'/api/market');
  controller.setPair('BTCUSDT');assert(nodes.structurePanel.hidden);assert(requests[0].opts.signal.aborted);
  requests[0].reply(snapshot());await settle();assert(!f.guard);
  controller.setPair('ETHUSDT');requests[1].reply(snapshot());await settle();
  assert.equal(f.guard.price,3186.36);
  nodes.ms4.onclick();assert.equal(f.guard.price,3300);assert.equal(nodes.msJournal.href,'/market.html#1h');
  f.hide(true);assert.equal(f.timers.size,0);
  f.hide(false);f.draw();assert.equal(requests.length,2);
  nodes.structure.onclick();assert.equal(f.timers.size,0);assert(!f.guard);
});
test('rollover hides the old level and fetches once after the collector, including retries after failure',async()=>{
  const f=fixture(),{nodes,requests}=f;
  nodes.structure.onclick();requests[0].reply(snapshot());await settle();
  f.advance(T+Q+100);assert.equal(requests.length,1);assert(!f.guard);assert.match(nodes.msNotice.textContent,/Ждём/);
  f.advance(T+Q+70100);assert.equal(requests.length,2);
  requests[1].reply(null,false);await settle();assert.match(nodes.msNotice.textContent,/недоступен/);
  f.advance(T+Q+130200);assert.equal(requests.length,3);f.update(T+Q);
  requests[2].reply(snapshot(T+Q));await settle();assert.equal(f.guard.price,3186.36);
  f.advance(T+2*Q+70100);assert.equal(requests.length,4);f.update(T+2*Q);
  requests[3].reply(snapshot(T+Q));await settle();assert(!f.guard);
  f.advance(T+2*Q+100300);assert.equal(requests.length,5);
  requests[4].reply(snapshot(T+2*Q));await settle();assert.equal(f.guard.price,3186.36);
});
