// SPDX-License-Identifier: MPL-2.0
'use strict';
// One denominator policy for both signal panels. Do not mix the weekly
// samples with these buckets or add exits of uncertain timing to n.
const AnalogStats=(()=>{
  function fraction(a,n){
    if(!n)return '—';
    const pct=n>=10?' · '+(100*a/n).toLocaleString('ru-RU',{minimumFractionDigits:1,maximumFractionDigits:1})+'%':'';
    return a+' из '+n+pct;
  }
  function shares({target:a,stop:z,unknown:u,n}){
    return [fraction(a+z+u,n),fraction(a,n),fraction(a,a+z)];
  }
  function rows(immediate,delayed){
    const labels=['Хотя бы один уровень','Цель первой · из всех','Цель первой · порядок известен'];
    const cells=[immediate,delayed].map(b=>b?shares(b):['—','—','—']);
    return labels.map((label,i)=>'<tr><th scope="row">'+label+'</th><td>'+cells[0][i]+
      '</td><td>'+cells[1][i]+'</td></tr>').join('');
  }
  return {fraction,shares,rows};
})();
if(typeof module!=='undefined')module.exports=AnalogStats;
function createSignalNowPanel(archiveSeries,getArchive,refresh){
  const button=$('signalNowToggle'),panel=$('signalNowPanel'),explanation=$('signalNowNote');
  const remote=new Map(),localStates=new WeakMap();
  let enabled=false;
  button.onclick=()=>{
    enabled=!enabled;
    button.setAttribute('aria-expanded',String(enabled));panel.hidden=!enabled;
    if(enabled)refresh();
  };
  function signalState(q){
    const step=TR.intervals[tf], key=[market.symbol,tf,market.group].join('/');
    const fresh=t=>Number.isFinite(t)&&Date.now()-t<90000&&t<=Date.now()+5000&&
      (!q||Math.floor(t/step)===Math.floor(q.at/step));
    const chart=market.model[tf];
    if(chart&&!chart.cached&&!market.errors[tf]&&fresh(chart.updated)){
      if(!localStates.has(chart))localStates.set(chart,SignalNow.snapshot(chart,step));
      return localStates.get(chart);
    }
    const cache=remote.get(key)??{};
    if(hosted&&!cache.loading&&!(Date.now()<cache.retry)){
      remote.set(key,cache);cache.loading=true;
      const params=new URLSearchParams({symbol:market.symbol,interval:tf,group:market.group});
      fetch('/api/signal-state?'+params,{signal:AbortSignal.timeout(30000)})
        .then(async r=>{if(!r.ok)throw Error();const state=await r.json();
          if(!Array.isArray(state.signals)||!Number.isFinite(state.updated))throw Error();
          cache.state=state;
        }).catch(()=>{}).finally(()=>{
          cache.loading=false;cache.retry=Date.now()+20000;
          if(enabled&&key===[market.symbol,tf,market.group].join('/'))refresh();
        });
    }
    return fresh(cache.state?.updated)?cache.state:null;
  }
  function update(q,target,stop,hours){
    if(!enabled)return;
    $('signalNowStats').hidden=true;
    const caption=$('signalNowState'),state=signalState(q),step=TR.intervals[tf];
    const group={All:'все индикаторы',MAs:'скользящие средние',Oscillators:'осцилляторы'}[market.group];
    $('signalNowMarket').textContent=market.symbol+' · '+frames[tf]+' · '+group;
    if(!state){
      caption.textContent='Нет свежего состояния стратегии.';
      explanation.textContent='Расчёт появится после обновления свечей выбранного интервала.';return;
    }
    const direction=q&&[target,stop].every(x=>Number.isFinite(x)&&x>0)&&Math.min(target,stop)<q.price&&q.price<Math.max(target,stop)?
      Math.sign(target-q.price):0;
    const signal=direction?state.signals.find(s=>s.d===direction):state.signals[0];
    if(!signal){
      caption.textContent=direction?'В загруженной истории нет входа в выбранном направлении.':'В загруженной истории нет входов.';
      explanation.textContent='';return;
    }
    const prefix='Последний '+(signal.d===1?'лонг':'шорт')+' · '+when(signal.entryAt)+' · вход '+fmt(signal.open)+' USDT';
    if(signal.reason){
      const time=signal.exitUntil===signal.exitAt?when(signal.exitAt):'свеча '+when(signal.exitAt)+' – '+clock(signal.exitUntil);
      caption.textContent=prefix+' · '+(signal.provisional?'предварительный выход':'закрыт')+' · '+signal.reason+' · '+time+' · '+fmt(signal.exitPrice)+' USDT';
      const other=state.signals.find(s=>!s.reason);
      explanation.textContent=signal.provisional?'Выход по стопу или трейлингу подтвердится после закрытия свечи.':
        other?'Сейчас стратегия держит '+side(other.d)+' с '+when(other.entryAt)+'.':'Сейчас стратегия вне позиции.';
      return;
    }
    caption.textContent=prefix+' · позиция стратегии открыта.';
    if(!q||q.at<signal.entryAt){explanation.textContent='Ожидаем свежую цену для этого входа.';return}
    const elapsed=Math.floor((q.at-signal.entryAt)/60000);
    const ageText=(elapsed>=60?Math.floor(elapsed/60)+' ч ':'')+elapsed%60+' мин';
    const move=100*signal.d*(q.price/signal.open-1);
    caption.textContent+=' Прошло '+ageText+' (полных свечей '+Math.floor((q.at-signal.entryAt)/step)+') · движение по позиции '+signed(move,2)+'%.';
    if(!direction){explanation.textContent='Введи цель и стоп по разные стороны текущей цены. Направление задаёт цель.';return}
    const primary=getArchive(),model=primary.models?.[market.group]??market.model[tf];
    if(!model){explanation.textContent=primary.loading?'Загружается история сигналов.':'Недоступна история для сравнения.';return}
    const extra=[];
    const sources={};
    for(const frame of ['15m','1h','4h']){
      // Finer price history is useful for checkpoints and short horizons.
      // Coarser frames cannot extend the primary signal series on the 15m chart.
      const need=TR.intervals[frame]<step&&!primary.loading&&!extra.some(c=>c.loading);
      const cache=frame===tf?primary:archiveSeries(market.symbol,frame,need);
      if(frame!==tf)extra.push(cache);
      sources[TR.intervals[frame]]=[cache.series,market.series[frame]].filter(Boolean);
    }
    const result=SignalNow.compare({signal,quote:q.price,at:q.at,target,stop,hours,model,step,sources});
    if(!result){explanation.textContent='Для этих уровней расчёт недоступен.';return}
    $('signalNowStats').hidden=false;
    const {immediate,delayed,uncertain,alive}=result;
    const cell=(s,key)=>AnalogStats.fraction(s[key],s.n);
    $('signalNowBasis').textContent='Те же расстояния в % · по '+hours+' ч от каждого входа';
    $('signalNowShares').innerHTML=AnalogStats.rows(immediate,delayed);
    const labels={target:'Сначала цель',stop:'Сначала стоп',neither:'Ни один уровень',unknown:'Порядок неизвестен'};
    $('signalNowRows').innerHTML=Object.entries(labels).map(([key,label])=>
      '<tr><th scope="row">'+label+'</th><td>'+cell(immediate,key)+'</td><td>'+cell(delayed,key)+'</td></tr>').join('');
    $('signalNowCounts').textContent='Сразу по сигналу — '+immediate.n+'. Открыты через '+result.age/60000+
      ' мин — '+alive+'. Из них со сходным движением — '+delayed.n+'.'+
      (delayed.n===0?' Подходящих примеров нет.':delayed.n<30?' Мало похожих примеров.':'')+
      (uncertain?' Не вошли в правую колонку ещё '+uncertain+' с неизвестным временем выхода.':'');
    const loading=primary.loading||extra.some(c=>c.loading);
    explanation.textContent=(loading?'Загружается расширенная история. ':primary.error||extra.some(c=>c.error)?'Использована доступная история. ':'')+
      'Возраст округлён вниз до 15 мин. Допуск движения от входа ±0,5 п. п. '+
      'Обе колонки используют те же процентные расстояния до уровней и полный выбранный срок от своей цены входа. Последующие выходы стратегии не прерывают проверку уровней.';
  }
  return {update};
}
