// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const a=require('node:assert/strict');
const TR=require('./core.js');
const {notification}=require('./monitor.cjs');
const {parse,button}=require('./links.js');

const t=Date.UTC(2026,0,1),step=TR.intervals['4h'];
const bar=(o,h=o,l=o,c=o)=>({o,h,l,c,v:1});
function signal(prices,rating){
  const b=prices.map((p,i)=>({...p,t:t+i*step}));
  const scores=b.slice(0,-1).map((_,i)=>({All:rating[i],n:i+1}));
  const vol=scores.map(()=>1);
  const model={b,vol,scores,updated:b.at(-1).t+1000,live:true,...TR.simulate(b,scores,vol)};
  return notification('4h',model,b.at(-2).t,'All',0.01,'Europe/Bucharest');
}
function link(event,index=0){
  const b=event.reply_markup.inline_keyboard[0][index],url=new URL(b.url);
  a.equal(url.origin,'https://ethusdt-technical-ratings.vercel.app');
  return parse(url.hash,TR.intervals);
}
test('A stop in the entry candle is only announced when it closes, not 4h stale',()=>{
  const bars=[bar(100),bar(100,101,96,98)];
  const first=signal(bars,[0.7]);
  a.doesNotMatch(first.text,/ВЫХОД/);
  a.equal(link(first).kind,'long');
  bars.push(bar(98));
  const done=signal(bars,[.7,0]);
  a.match(done.text,/ВЫХОД ИЗ ЛОНГА/);
  a.match(done.text,/-3,00%/);
  a.match(done.text,/0 мин — 4 ч/);
  a.equal(done.t,t+step*2);
  a.deepEqual(link(done),{tf:'4h',group:'All',kind:'stop',t:t+step});
  a.equal(signal([...bars,bar(98)],[.7,0,0]),null);
});
test('Short trailing profit and same-side re-entry have distinct links in one message',()=>{
  const done=signal([bar(100),bar(100,101,94,98),bar(98)],[-.6,-.7]);
  a.match(done.text,/Трейлинг/);
  a.match(done.text,/\+4,00%/);
  a.equal(link(done).kind,'trail');
  a.equal(link(done,1).kind,'short');
  a.equal(link(done,1).t-link(done).t,step);
});
test('Reversal reports the closed position at the new open only once',()=>{
  const bars=[bar(100),bar(100),bar(102)];
  const done=signal(bars,[1,-1]);
  a.match(done.text,/ВЫХОД ИЗ ЛОНГА/);
  a.match(done.text,/\+2,00%/);
  a.match(done.text,/Длительность 4 ч\n/);
  a.equal(link(done).kind,'short');
  a.equal(done.reply_markup.inline_keyboard[0].length,1);
  a.equal(signal([...bars,bar(103)],[1,-1,0]),null);
});
test('Reversal and stop in one candle: only the stop is confirmed at its close',()=>{
  const done=signal([bar(100),bar(100),bar(101,110,99,106),bar(106)],[1,-1,0]);
  a.match(done.text,/ВЫХОД ИЗ ШОРТА/);
  a.doesNotMatch(done.text,/Разворот/);
  a.equal(link(done).kind,'stop');
});
test('Signal links preserve timeframe, filter and time; invalid fragments ignored',()=>{
  for(const tf of Object.keys(TR.intervals)){
    const hash=new URL(button(tf,'MAs','long',t).url).hash;
    a.deepEqual(parse(hash,TR.intervals),{tf,group:'MAs',kind:'long',t});
    for(const invalid of ['',hash.replace('MAs','__proto__'),hash.replace(tf,'1d'),
      hash.replace('long','<script>'),hash.replace(t,t+1),hash+'x'.repeat(200)])
      a.equal(parse(invalid,TR.intervals),null);
  }
});
