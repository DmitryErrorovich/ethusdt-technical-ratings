// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const {describe}=require('./entry-repeat-history.js');
const {evaluate,Q}=require('./entry-check.js');
const bridge=require('./entry-observe/site/bridge08.js');
const retest=require('./entry-observe/retest08.js');
const t=Date.UTC(2026,11,30,6);
const time=i=>new Date(t+i*Q).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function snapshot(n,prices={},wicks={},d=1){
  const b=Array.from({length:25},(_,i)=>{
    const o=prices[i]??2000;
    return {t:t+i*Q,o,h:o,l:o,c:o,...wicks[i]};
  });
  const feed={t,d,symbol:'ETHUSDT',tick:.01,price:b[n].o,at:t+n*Q,b,live:false};
  const state=evaluate(feed);
  return {feed,state,text:describe(feed,state),hint:bridge.read({feed,state,enabled:true,market:'USD-M'},retest)};
}
test('first return from the stop, opposite exit, then TP: distinguish the first two checks from the later plan result',()=>{
  const w={5:{l:1989},6:{l:1988},12:{h:2011},20:{h:2013},21:{h:2022}};
  const p={6:1989};
  const before=snapshot(12,p,w);
  assert.match(before.text,/Ждём повторный подход к стопу/);
  const event=snapshot(13,p,w);
  assert.equal(event.hint,null);
  assert.ok(event.text.includes(time(7))&&event.text.includes(time(13)));
  assert.match(event.text,/выход к цели. Повтор к стопу не засчитан/);
  const closed=snapshot(24,p,w);
  assert.equal(closed.state.end.out,'tp');
  assert.equal(closed.text,event.text);
  assert.match(snapshot(24,p,w,-1).text,/выход к стопу. Повтор к цели не засчитан/);
});
test('a same-side repeat is rendered once by 08 on its opening, then explained as a past event',()=>{
  for(const [p,status,label] of [[2011,'active','оставалась'],[2000,'back','вернулась'],[1989,'cross','противоположного']]){
    const w={0:{h:2014},1:{h:2015},4:{l:1979}};
    const check=snapshot(2,{2:p},w);
    assert.equal(check.hint.event.status,status);
    assert.equal(check.text,'');
    for(const n of [3,5,24]){
      const old=snapshot(n,{2:p},w);
      assert.ok(old.text.includes('Повтор к цели отмечен в '+time(2))&&old.text.includes(label));
    }
  }
});
test('waiting, early settlement, timeout and ambiguous edges remain distinct',()=>{
  assert.match(snapshot(0).text,/Первая проверка/);
  assert.match(snapshot(1,{}, {0:{h:2025}}).text,/до первой проверки/);
  assert.match(snapshot(1,{1:2020}).text,/до первой проверки/);
  assert.match(snapshot(2).text,/Пока нет выхода/);
  assert.match(snapshot(1,{1:2014},{0:{h:2013}}).text,/Ждём возврат/);
  assert.match(snapshot(21).text,/Окно поиска закрыто/);
  assert.match(snapshot(24).text,/возврата в центр не зафиксировано/);
  assert.match(snapshot(1,{}, {0:{l:1981,h:2019}}).text,/оба края/);
  assert.match(snapshot(2,{}, {0:{h:2015},1:{h:2016,l:1988}}).text,/Порядок неизвестен/);
  assert.match(snapshot(2,{}, {0:{h:2013},1:{h:2022}}).text,/До завершения/);
  assert.match(snapshot(2,{2:2022},{0:{h:2013}}).text,/До завершения/);
});
test('replay reads the selected opening only, ignores later ranges and rejects inconsistent prefixes',()=>{
  const {feed,state,text}=snapshot(2,{}, {0:{h:2015},2:{h:2024},3:{l:1976}});
  assert.equal(state.end,null);
  for(const k of ['h','l','c'])Object.defineProperty(feed.b[2],k,{get(){throw Error('future')}});
  assert.equal(describe(feed,state),text);
  assert.ok(text.includes('Ждём'));
  assert.equal(describe({...feed,t:t+Q},state),'');
  assert.equal(describe({...feed,b:feed.b.slice(0,2)},state),'');
  assert.equal(describe(null,null),'');
});
