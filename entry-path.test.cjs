// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const {describe}=require('./entry-path.js');
const Q=900000,H=16*Q,F=Q/3,T=10*H,R=T+2*Q;
const bar=(t,o=100,h=101,l=99,c=100)=>({t,o,h,l,c});
const prev=Array.from({length:16},(_,i)=>bar(T-H+i*Q));
const plan={at:T,price:100,d:1,target:120,stop:80,tick:.01,until:T+2*H,samples:[]};
const start=[...prev,bar(T,100,115,99,103),bar(T+Q,103.9,105,103.8,104)];
const a=[...start,bar(R,104,104.5,103.7,104.1)];
const five=[bar(R,104,104.1,103.7,103.85),bar(R+F,103.85,104.1,103.8,104),bar(R+2*F,104,104.5,103.9,104.1)];
const read=(b=a,small=five,at=R+Q,p=plan,r)=>describe(p,{price:100,at,current:false},[{b}],[{b:small}],r).join('\n');
test('UMD exports EntryPath in the browser',()=>{
  const ctx={}; require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('./entry-path.js'),'utf8'),ctx);
  assert.equal(typeof ctx.EntryPath.describe,'function');
});
test('previous 4h reference, breakout close, signed 15m pull and first 5m step',()=>{
  const s=read();
  assert.match(s,/экстремум 105/);assert.match(s,/прокол с возвратом/);
  assert.match(s,/Прокол на 5 мин/);assert.match(s,/\+0,14%/);
  assert.match(s,/касание только тенью/);
  const flip=b=>b.map(({t,o,h,l,c})=>bar(t,200-o,200-l,200-h,200-c));
  const short=read(flip(a),flip(five),R+Q,{...plan,d:-1,target:80,stop:120});
  assert.match(short,/экстремум 95/);assert.match(short,/прокол с возвратом/);
  assert.match(short,/\+0,16%/);assert.match(short,/касание только тенью/);
});
test('equal wick is held, close beyond differs from recovery, missing history remains unknown',()=>{
  assert.match(read([...start,bar(R,104,104.5,103.8,104)],[]),/край удержан/);
  assert.match(read([...start,bar(R,104,104.5,103.7,103.7)],[]),/закрытие за краем/);
  assert.match(read(a,[]),/требуют свечей 5 мин/);
  assert.match(read(a.slice(1)),/полная история/);
  assert.match(read(a,five.slice(1)),/непрерывные/);
  const tie=read(a,[five[0],bar(R+F,103.85,104.6,103.2,104)]);
  assert.match(tie,/Порядок неизвестен/);
});
test('cursor prevents unfinished 15m and future 5m reads',()=>{
  const future=t=>({t,get h(){throw Error('lookahead')}});
  const s=read([...start,future(R)],[five[0],future(R+F)],R+F);
  assert.match(s,/Прокол на 5 мин/);assert.doesNotMatch(s,/Через 5 мин|Через 15 мин/);
  assert.doesNotMatch(read(a,five,R),/Прокол на 5 мин|Через 15 мин/);
});
test('known contacts, expiry, partial history and stored evidence halt observations',()=>{
  for(const s of [read(a,five,R+Q,plan,{gap:true}),read(a,five,R+Q,plan,{state:'hit'}),
    read(a,five,plan.until),read(a,five,R+Q,{...plan,target:115}),
    read(a.filter(b=>b.t!==T)),read(a,five,R+Q,{...plan,samples:[[R,80]]}),
    read(a,five,R+Q,{...plan,evidence:{at:R,hit:{kind:'stop'}}})])assert.match(s,/остановлено/);
  assert.match(read(a,five,R+Q,{...plan,evidence:{at:R+2*Q,hit:{kind:'stop'}}}),/Прокол/);
});
test('PX step uses plan price and observed marks only, exact +15 snapshot',()=>{
  const p={...plan,fill:{at:T,price:98},samples:[[T+1,98.49],[T+2,98.5],[T+Q+2,98.5]]};
  const b=[bar(T,98,101,98,98.2),bar(T+Q,98.2,99,98,98.4)];
  assert.match(read(b,[],T+5,p),/первый замеченный шаг.*98,5/);
  assert.match(read(b,[],T+Q+10,p),/на пороге или дальше/);
  assert.match(read(b,[],T+Q+10,{...p,samples:p.samples.slice(0,2)}),/Сохранение шага неизвестно/);
  assert.doesNotMatch(read(b,[],T+Q+10,{...p,fill:{at:T+2*Q,price:98}}),/от входа/i);
  assert.match(describe({...p,samples:[]},{at:T+Q,price:98.2},[{b}]).join(),/пока не замечен/);
});
test('PX observations never use OHLC instead of quotes, including at the fill timestamp',()=>{
  const p={...plan,fill:{at:T,price:98},samples:[[T,100]]};
  const b=[bar(T,98,101,98,100),bar(T+Q,100,100,98,98.2)];
  const lines=describe(p,{at:R,price:98.2},[{b}]);
  assert.match(lines.join(),/пока не замечен/);
});
