// SPDX-License-Identifier: MPL-2.0
const test=require('node:test');
const assert=require('node:assert/strict');
const {render}=require('./entry-facts-view.js');
const {createMonitor}=require('./entry-observe/site/observe.js');
const flags={repeat09:true,price10:true,retest11:true,post11:true,hold13:true};
function element(){
  return {ownerDocument:{createElement:element},children:[],dataset:{},
    append(node){this.children.push(node)},
    replaceChildren(){this.children.length=0},
    text(){return [this.textContent,...this.children.map(n=>n.text())].filter(Boolean).join(' ').replace(/\s+/g,' ')}
  };
}
function simulate(d,prices,wicks={}){
  const t=Date.UTC(2026,10,1,6),C=prices[0],M=60000;
  const plan={id:'example',signalMarket:'Spot',symbol:'ETHUSDT',kind:'all',interval:'1h',ttl:360,
    t,d,C,tp:C+d*2000,stop:C-d*2000};
  const calc=createMonitor(plan,flags),container=element();
  const bars=prices.map((o,i)=>wicks[i]||[o,o,o,o]);
  return n=>{
    const f={id:plan.id,symbol:plan.symbol,market:'USD-M',interval:'1m',t,d,at:t+n*M,
      bars:bars.slice(0,n),timestamps:bars.slice(0,n).map((_,i)=>t+i*M),open:prices[n]??null};
    const view=calc(f,f.at);
    render(container,view,plan,f);
    const text=container.text();
    assert.doesNotMatch(text,/undefined|null|NaN|Infinity/);
    return text;
  };
}
test('Minute details replace prior states, respecting the first opening and observation clock',()=>{
  const text=simulate(1,[...Array(15).fill(200000),200100,200200,200300,200000,200300,202050],{8:[200000,201100,200000,200000]});
  assert.doesNotMatch(text(14),/прибыль|Выгоднее/);
  assert.match(text(15),/Возврат в центр/);
  assert.match(text(17),/Три шага к цели.*Выгоднее на 0,10%.*Пока нет/);
  assert.match(text(18),/Выгоднее на 0,10%.*На этом открытии.*После улучшения/);
  assert.match(text(19),/Была в \+18 мин.*Сначала возврат к цене серии/);
  assert.doesNotMatch(text(20),/прибыль|Повтор|Выгоднее|После улучшения/);
  assert.match(text(20),/После цели.*При фиксации цели/);
});
test('Short after target keeps the first five minutes and separates an intrabar return from an open',()=>{
  const text=simulate(-1,[200000,...Array(80).fill(197900)],{3:[197900,198050,197850,197900]});
  assert.doesNotMatch(text(5),/Первые 5 мин/);
  assert.match(text(6),/Первые 5 мин.*открытия ниже цели, внутри минуты.*6 из 6/);
  assert.match(text(65),/час завершён.*За час касаний не было.*Первые 15 мин.*Первые 5 мин/);
});
test('A stop, expiry and unavailable observations never reuse the previous target',()=>{
  assert.doesNotMatch(simulate(1,[200000,198000])(1),/При фиксации цели/);
  assert.match(simulate(1,Array(420).fill(200000))(420),/После истечения срока.*час завершён/);
  const c=element();
  render(c,{status:'ended',reason:'awaiting_bar'},{},{});
  assert.match(c.text(),/закрытия минуты/);
  render(c,{status:'unknown'},{},{});
  assert.equal(c.text(),'');
});
