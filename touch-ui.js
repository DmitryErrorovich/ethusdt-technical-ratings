// SPDX-License-Identifier: MPL-2.0
'use strict';
function createTouchPanel(archiveSeries,getArchive,onEdit){
  const button=$('touchToggle'),panel=$('touchPanel'),goal=$('touchTarget'),stop=$('touchStop'),term=$('touchHours');
  const drafts=new Map(),quotes=new Map();
  let activeSymbol=null,plan=null,open=false;
  const signalPanel=createSignalNowPanel(archiveSeries,getArchive,update);
  function validQuote(q){
    return q&&Number.isFinite(q.price)&&q.price>0&&Number.isFinite(q.at)&&
      Date.now()-q.at<90000&&q.at<=Date.now()+5000;
  }
  function currentQuote(){
    const symbol=market.symbol;
    const fresh=keys.filter(k=>!market.errors[k]&&!market.series[k]?.cached)
      .map(k=>market.series[k]).filter(ds=>ds?.b.length)
      .map(ds=>({at:ds.updated,price:ds.b.at(-1).c})).filter(validQuote)
      .sort((a,b)=>b.at-a.at)[0];
    const state=quotes.get(symbol)??{};
    if(fresh&&(!validQuote(state.quote)||fresh.at>=state.quote.at))return fresh;
    if(hosted&&!fresh&&!state.pending&&!(Date.now()<state.retry)){
      quotes.set(symbol,state);
      state.pending=true;
      fetch('/api/quote?symbol='+symbol,{signal:AbortSignal.timeout(11000),cache:'no-store'})
        .then(async r=>{if(!r.ok)throw Error();const q=await r.json();if(!validQuote(q))throw Error();state.quote=q;})
        .catch(()=>{}).finally(()=>{
          state.retry=Date.now()+30000;state.pending=false;
          if(!panel.hidden&&market.symbol===symbol){update();draw()}
        });
    }
    return validQuote(state.quote)?state.quote:fresh;
  }
  function update(){
    if(!open)return;
    const symbol=market.symbol;
    if(activeSymbol!==symbol){
      const draft=drafts.get(symbol);
      goal.value=draft?.goal??'';stop.value=draft?.stop??'';term.value=draft?.term??'24';
      activeSymbol=symbol;
    }
    const q=currentQuote();
    plan=null;
    $('touchResults').hidden=true;
    $('touchReference').textContent=q?symbol+' · '+fmt(q.price)+' USDT · '+when(q.at):symbol+' · нет свежей цены';
    const note=$('touchNote');
    const target=TouchStudy.price(goal.value),risk=TouchStudy.price(stop.value),hours=Number(term.value);
    signalPanel.update(q,target,risk,hours);
    if(!q){note.textContent='Для расчёта нужна свежая спотовая цена Binance.';return}
    if(!goal.value.trim()||!stop.value.trim()){note.textContent='Введи цены цели и стопа в USDT.';return}
    if(![target,risk].every(x=>Number.isFinite(x)&&x>0)||!(Math.min(target,risk)<q.price&&q.price<Math.max(target,risk))){
      note.textContent='Цель и стоп должны быть положительными и по разные стороны текущей цены.';return;
    }
    plan={target,stop:risk};
    const hourly=archiveSeries(symbol,'1h');
    let fine=archiveSeries(symbol,'15m',false);
    const result=TouchStudy.compare({quote:q.price,at:q.at,target,stop:risk,hours,
      hourly:[hourly.series,market.series['1h']],quarters:[fine.series,market.series['15m']]});
    if(!result)return;
    if(result.counts.unknown&&!hourly.loading&&!fine.series)fine=archiveSeries(symbol,'15m');
    $('touchDistance').textContent=side(target>q.price?1:-1)+' · цель '+signed((target/q.price-1)*100,2)+
      '% · стоп '+signed((risk/q.price-1)*100,2)+'%';
    $('touchResults').hidden=false;
    for(const [key,n] of Object.entries(result.counts)){
      $('touchN'+key).textContent=result.n?n+' из '+result.n:'—';
      $('touchP'+key).textContent=result.n?fmt(100*n/result.n,1)+'%':'—';
    }
    const range=result.n?' · '+new Date(result.first).toLocaleDateString('ru-RU')+' – '+new Date(result.last).toLocaleDateString('ru-RU'):'';
    const hour=new Date(q.at).getUTCHours();
    note.textContent='Полных периодов '+result.n+range+'. Старт раз в неделю в тот же день недели в '+
      String(hour).padStart(2,'0')+':00 UTC. '+(hourly.loading||fine.loading?'Загружается архив. ':
      hourly.error||fine.error?'Часть архива недоступна. ':'')+
      (result.n>0&&result.n<30?'Мало наблюдений. ':'')+
      'Обе границы в одном часе уточняются по доступным свечам 15 мин. Если порядок установить нельзя, случай остаётся в общей выборке.';
  }
  button.onclick=()=>{
    open=!open;
    panel.hidden=!open;button.setAttribute('aria-expanded',String(open));
    if(open)update();else plan=null;
    draw();
  };
  function edit(){
    drafts.set(market.symbol,{goal:goal.value,stop:stop.value,term:term.value});
    onEdit?.();
    update();draw();
  }
  goal.oninput=stop.oninput=term.onchange=edit;
  return {update,get plan(){return plan},draft(symbol){
    const value=drafts.get(symbol);
    return value?{...value}:null;
  }};
}
