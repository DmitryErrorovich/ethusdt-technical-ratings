// SPDX-License-Identifier: MPL-2.0
'use strict';
function createSituation({archiveSeries,getArchive,dailySources}){
  const Q=900000,H=4*Q,dayMs=24*H,drafts=new Map();
  const goal=$('siGoal'),stop=$('siStop'),hours=$('siHours'),amp=$('siAmplitude');
  const put=(id,t)=>{$(id).textContent=t};
  const hideEl=(id,hidden)=>{$(id).hidden=hidden};
  const pct=x=>Number.isFinite(x)?fmt(x||0,2)+'%':'—';
  const usd=x=>Number.isFinite(x)?fmt(x):'—';
  const clockAge=ms=>{const n=Math.floor(ms/60000);return (n>=60?Math.floor(n/60)+' ч ':'')+n%60+' мин'};
  const stamp=t=>new Date(t).toLocaleDateString('ru-RU')+' · '+clock(t);
  const row=(name,value)=>'<div class="siRow"><span>'+name+'</span><strong>'+value+'</strong></div>';
  const trend=d=>d>0?'Рост':d<0?'Снижение':'Неясно';
  const colored=(text,d)=>'<span class="'+cls(d)+'">'+text+'</span>';
  const increment=x=>Number.isFinite(x)&&x>0?String(Number((Math.round(x/market.tick)*market.tick).toFixed(8))).replace('.',','):'';
  const brief=createSituationBrief();
  const entryLive=createEntryLive();
  const check=createEntryCheck();
  let selected=null,cursor=null,current=null,point=null,timer;
  let job=null,lastBars=null,forecast=null,retry=0;
  let uiDraft=null;
  const fee=$('siFee'),slip=$('siSlip');
  const compare=(title,a,b)=>'<tr><th scope="row">'+title+'</th><td>'+a+'</td>'+
    (b==null?'':'<td>'+b+'</td>')+'</tr>';
  const smallPct=x=>x>0&&x<.005?'< 0,01%':pct(x);
  const signedPct=x=>!Number.isFinite(x)?'—':(x<0?'−':x>0?'+':'')+smallPct(Math.abs(x));
  const edge=d=>d>0?'максимум':'минимум';
  const beyond=d=>d>0?'выше':'ниже';

  // These distances are from the strategy entry, including the current quote.
  function signalRoom(p,target){
    const {d,price,open,high,low,plan}=p;
    const best=d>0?high:low;
    const a=SituationPath.room(d,price,target,best);
    let note='';
    if(a&&plan.progress!==null){
      const name=edge(d),where='с момента входа';
      if(a.relation==='beyond'){
        const from=best===open?'цены входа':name+'а с момента входа';
        const first=a.toPeak>0?'До '+from+' ('+usd(best)+') '+smallPct(a.toPeak)+'. ':
          (best===open?'Цена на уровне входа. ':'Цена на '+name+'е с момента входа. ');
        note=first+'За этим уровнем до цели ещё '+smallPct(a.extra)+' от цены оценки.';
      }else if(a.relation==='inside')note='Для цели не нужно обновлять '+name+' '+where+' ('+usd(best)+').';
      else if(a.relation==='at')note='Цель совпадает с '+name+'ом '+where+' ('+usd(best)+').';
    }
    put('siRoom',note);hideEl('siRoom',!note);
  }
  // A fixed plan belongs to one fill. Draft edits never write to this store.
  const pins=SituationPin.store(()=>window.sessionStorage);
  let fixedLatest=false;
  const pinKey=()=>[current.key,point.d,point.open].join('/');
  function draftPin(){
    const a=fee.value.trim(),b=slip.value.trim();
    const optional=v=>v?TouchStudy.price(v):null;
    return SituationPin.capture(pinKey(),point,Number(hours.value),optional(a),optional(b),
      market.errors['15m']?null:market.series['15m']);
  }
  function changePin(remove){
    if(!current||!point||point.stale)return;
    if(!remove&&point.current&&Date.now()-point.at>=90000){renderPoint();return}
    const p=remove?null:draftPin();
    if(!remove&&!p)return;
    fixedLatest=false;
    const saved=pins.write(pinKey(),p);
    hideEl('siPinStorage',saved);
    put('siPinStorage',saved?'':remove?'Хранилище недоступно. После перезагрузки может вернуться старый план.':
      'Хранилище недоступно. Снимок сохранён только до перезагрузки.');
    showPin();
  }
  $('siPin').onclick=()=>changePin(false);
  $('siUnpin').onclick=()=>changePin(true);
  $('siFixedLatest').onclick=()=>{fixedLatest=!fixedLatest;showPin()};
  function lastQuote(){
    const m=market.series[tf],last=m?.b.at(-1),at=m?.updated;
    if(!last||m.cached||market.errors[tf]||!m.live||!(at>=last.t&&at<last.t+TR.intervals[tf])||
       Date.now()-at>=90000||at>Date.now()+5000)return null;
    return {current:true,at,price:last.c};
  }
  // Optional read-only check. Never transfer draft edits into the pin or vice versa.
  const quality=$('siQuality'),minRInput=$('siMinR');
  let checkedPin=null;
  function refreshQuality(){
    if(!quality.open||!current||!point||point.stale)return;
    const minR=TouchStudy.price(minRInput.value);
    const valid=Number.isFinite(minR)&&minR>0&&minR<=1e6;
    minRInput.setAttribute('aria-invalid',String(!valid));
    function paint(id,p,q,r){
      const report=(title,note='')=>{put(id,title);put(id+'Note',note)};
      if(!valid)return report('Укажи отношение больше нуля и не выше 1 000 000.');
      if(q.current&&(Date.now()-q.at>=90000||Date.now()+5000<q.at))
        return report('Для пересчёта нужна свежая котировка.');
      if(!r&&!q.plan?.now)return report('Проверь уровни нового сценария.',
        'Цена оценки должна находиться между целью и стопом.');
      try{
        const {d,target,stop}=p;
        const ended=!!r?.hit||r?.state==='expired',gap=!!r?.gap;
        const available=k=>[
          q.current&&(market.errors[k]||market.model[k]?.cached)?null:market.model[k],
          archiveSeries(market.symbol,k,false)?.series
        ].filter(Boolean);
        const route=ended||gap?null:SituationRoute.inspect({
          p:{start:point.start,open:point.open,at:q.at,price:q.price,d,target},
          tick:market.tick,hourly:available('1h'),quarters:available('15m')
        });
        const obstacle=route?.entries.find(v=>v.obstacle)?.level??null;
        const engine=window.Entry19P??globalThis.Entry19P;
        const out=engine.assess({d,C:p.price,entry:q.price,target,stop,
          elapsed:(q.at-p.at)/60000,duration:p.hours*60,ended,gap,tick:market.tick,
          feeBps:p.fee,slipBps:p.slip,minR,obstacle});
        report(out.headline,out.detail);
      }catch{
        report('Оценка временно недоступна.');
      }
    }
    const a=TouchStudy.price(fee.value),b=TouchStudy.price(slip.value);
    const ok=[a,b].every(v=>v>=0&&v<10000);
    paint('siCheckNew',{...point,stop:point.risk,hours:Number(hours.value),
      fee:ok?a:null,slip:ok?b:null},point,null);
    hideEl('siCheckPinGroup',!checkedPin);
    if(checkedPin){
      const {p,q,r}=checkedPin;
      put('siCheckPinLabel','Закреплённый план · '+(q.current?'котировка ':'снимок ')+stamp(q.at));
      paint('siCheckPin',p,q,r);
    }
  }
  quality.ontoggle=refreshQuality;
  minRInput.oninput=refreshQuality;
  function showPin(){
    checkedPin=renderPin();
    refreshQuality();
    if(current&&point&&!point.stale){
      const optional=input=>input.value?.trim()?TouchStudy.price(input.value):null;
      entryLive.update({key:pinKey(),point,tf,symbol:market.symbol,tick:market.tick,
        get hours(){return Number(hours.value)},get fee(){return optional(fee)},
        get slip(){return optional(slip)},get minR(){return optional(minRInput)},
        sources:()=>[market.errors['15m']?null:market.series['15m'],archiveSeries(market.symbol,'15m',false)?.series]});
    }
  }
  function renderPin(){
    if(!current||!point||point.stale)return;
    const key=pinKey(),p=pins.read(key,point),canSave=!!draftPin();
    $('siPin').disabled=!canSave;
    put('siPin',p?'Заменить снимок':'Закрепить сценарий');
    hideEl('siUnpin',!p);hideEl('siFixed',!p);
    put('siPinHint',!canSave?(point.plan.now?'Заполни оба поля расходов или очисти их.':'Для закрепления нужны корректные цель и стоп.'):
      p?'Правки выше не меняют снимок.':'Цена, уровни, срок и расходы сохранятся в этой вкладке.');
    if(!p)return;
    // A closed strategy trade has a historical cursor. Looking beyond it is
    // always explicit and applies to this card only, never to the replay.
    const last=point.closed?lastQuote():null;
    hideEl('siFixedLatest',!last);
    if(!last)fixedLatest=false;
    put('siFixedLatest',fixedLatest?'Вернуться к снимку':'Проверить до последней котировки');
    const q=fixedLatest?last:point;
    const sources=[market.series['15m'],archiveSeries(market.symbol,'15m',false).series];
    const r=SituationPin.inspect(p,q,sources);
    const before=r.state==='before';
    hideEl('siFixedBody',before);hideEl('siFixedTime',before);
    put('siFixedTitle',before?'На этом снимке сценарий ещё не закреплён':'Закреплено · '+side(p.d));
    if(before)return;
    const {at,price:x}=q;
    if(q.current){
      const observed=SituationPin.remember(p,r,at);
      if(observed!==p&&!pins.write(key,observed)){
        put('siPinStorage','Касание сохранено только до перезагрузки.');
        hideEl('siPinStorage',false);
      }
    }
    const interval=e=>day(e.from)+' '+clock(e.from,!!(e.from%60000))+
      (e.from===e.to?'':' – '+clock(e.to,!!(e.to%60000)));
    const duration=r.remaining<60000?'< 1 мин':clockAge(r.remaining).replace(/ 0 мин$/,'');
    const expired=r.state==='expired';
    const active=!expired&&!r.hit;
    put('siFixedTime',expired?'Срок истёк':r.hit?'План завершён':'Осталось '+duration);
    const date=t=>day(t)+' '+clock(t,true);
    put('siFixedDates',date(p.at)+' → '+date(p.until)+' · '+p.hours+' ч');
    const exact=v=>v.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:10});
    put('siFixedPrices','Цель '+exact(p.target)+' · стоп '+exact(p.stop)+' USDT');
    let status='';
    if(r.hit){
      const what=r.hit.kind==='target'?'Цель':r.hit.kind==='stop'?'Стоп':'Оба уровня';
      status=what+(r.gap||r.hit.kind==='unknown'?' · порядок неизвестен':r.hit.kind==='target'?' достигнута первой':' достигнут первым')+' · '+interval(r.hit)+'.';
    }else if(expired)status=r.gap?'Итог по доступным свечам не установлен.':'За весь срок цена не коснулась уровней.';
    else status=at===p.at?'':'По направлению сигнала '+signedPct(100*p.d*(x-p.price)/p.price)+' с момента закрепления.';
    put('siFixedStatus',status);
    hideEl('siFixedStatus',!status);
    const notes=[];
    if(r.gap)notes.push('Не весь путь виден. В данных есть пропуск или часть свечи выходит за срок плана.');
    if(r.track){
      const title='Возврат к '+(p.d>0?'максимуму ':'минимуму ')+usd(p.best);
      if(r.back)notes.push(title+(r.back.unclear?' внутри первой свечи не установлен.':' · '+interval(r.back)+' по закрытой свече 15 мин.'));
      else if(active&&!r.gap)notes.push(title+' по закрытым свечам 15 мин пока не зафиксирован.');
    }
    put('siFixedPath',notes.join(' '));
    const init=SituationPin.compare(p,p.price),now=active?SituationPin.compare(p,x):null;
    hideEl('siFixedAsOf',!active);
    put('siFixedAsOf',q.current?'Сейчас':'Снимок');
    const metric=(label,fn)=>compare(label,fn(init),now?fn(now):null);
    const multiple=v=>Number.isFinite(v)?fmt(v,2)+'×':'—';
    $('siFixedValues').innerHTML=metric('Цена',a=>usd(a.price))+
      metric('До цели',a=>pct(a.geometry?.gain))+metric('До стопа',a=>pct(a.geometry?.risk))+
      metric('Цель / риск',a=>multiple(a.geometry?.ratio))+
      (init.net?metric('С расходами',a=>multiple(a.net?.ratio)):'');
    put('siFixedCosts',init.net?'На сторону · комиссия '+exact(p.fee)+' б.п., проскальзывание '+exact(p.slip)+' б.п.':'Без расходов.');
    put('siFixedNote',(fixedLatest?'До последней цены · '+date(at)+'. ':'')+
      (active?'У аналогов свой срок. Он отсчитывается заново.':'Завершён только этот сценарий. Стратегия рассчитывается отдельно.'));
    return {p,q,r};
  }

  function showCosts(){
    const a=fee.value.trim(),b=slip.value.trim(),f=TouchStudy.price(a),s=TouchStudy.price(b);
    const valid=v=>v>=0&&v<10000;
    const ok=valid(f)&&valid(s);
    fee.setAttribute('aria-invalid',String(!!a&&!valid(f)));
    slip.setAttribute('aria-invalid',String(!!b&&!valid(s)));
    const ready=!!point?.plan&&!!current&&ok;
    const values=z=>ready?SituationPath.net(point.d,z,point.target,point.risk,f,s):null;
    const from=values(point?.open),now=values(point?.price);
    const ratio=r=>Number.isFinite(r?.ratio)?fmt(r.ratio,2)+'×':'—';
    put('siNetCaption',now?'· '+(now.tp>0?'цель / риск '+ratio(now):'у цели нет прибыли'):'');
    put('siCostThen',point?.current?'Сейчас':'Снимок');
    const note=!a&&!b?'':!ok?'Укажи оба значения от 0 до 10 000 б.п. (не включая 10 000).':
      !now?'Уточни цель и стоп относительно цены оценки.':
      now.tp<=0?'Расходы поглощают весь выигрыш у цели.':'';
    put('siCostHint',note);
    hideEl('siCostTable',!from&&!now);
    $('siNet').innerHTML=from||now?
      compare('При цели',signedPct(from?.tp),signedPct(now?.tp))+
      compare('При стопе',signedPct(from?.sl),signedPct(now?.sl))+
      compare('Цель / риск',ratio(from),ratio(now)):'';
    showPin();
  }
  fee.oninput=slip.oninput=()=>{
    if(!current)return;
    Object.assign(uiDraft,{fee:fee.value,slip:slip.value});showCosts();
  };
  $('siClearCosts').onclick=()=>{fee.value=slip.value='';fee.oninput()};

  // One short text line while collapsed. Never compare a long target against
  // a bearish low, or the live price against an unfinished candle's high/low.
  function marketRoom(f,p){
    const m=f.move,d=f.d;
    const status=!m?'Ждём первую закрытую свечу от опоры.':
      m.ageMin===null?'Экстремум ещё не обновлялся.':
      (d>0?'Максимум ':'Минимум ')+usd(m.peak/100)+' · '+
      (m.ageMin?'без обновления '+clockAge(m.ageMin*60000)+'.':'обновлён на последней свече.');
    let note='';
    if(p.d!==d)note='Сигнал направлен против слома.';
    else if(m?.ageMin!=null){
      const x=SituationPath.cents(p.price),target=SituationPath.cents(p.target);
      const a=SituationPath.room(d,x,target,m.peak);
      if(a?.relation==='live')note='Котировка уже за экстремумом закрытых свечей.';
      if(a?.relation==='inside')note='Для цели новый '+edge(d)+' не требуется.';
      if(a?.relation==='at')note='Цель совпадает с этим экстремумом.';
      if(a?.relation==='beyond'){
        const same=SituationPath.cents(d>0?p.high:p.low)===m.peak&&p.plan.progress!==null;
        note=same?'Цель '+beyond(d)+' общего '+edge(d)+'а сигнала и слома.':
          'До цели нужно пройти ещё '+smallPct(a.extra)+' от цены оценки за этот уровень.';
      }
      if(!target&&Number.isFinite(p.target)&&p.target>0)note='Для сравнения укажи цель с шагом 0,01 USDT.';
    }
    return [status,note].filter(Boolean).join(' ');
  }
  function firstReturn({t,test:r,guard}){
    const time=n=>clock(t+n*Q);
    let text='Прежняя граница '+usd(guard/100)+' · ';
    if(r.approach)text+='первый подход в '+time(r.approach)+'. ';
    if(r.confirm)return text+'Отскок подтверждён в '+time(r.confirm)+'.';
    if(r.cancelled)return text+(r.approach?'Ожидание':'ожидание')+' завершено после двух закрытий на линии или за ней со старой стороны.';
    if(r.windowDone)return text+(r.approach?'За 4 ч подтверждения нет.':'за 4 ч подхода после отхода не было.');
    return text+(r.approach?'Пока без подтверждения.':'первого подхода после отхода пока нет.');
  }
  function plotPath(m){
    // Wicks and closes only. No interpolation beyond the latest closed bar.
    const top=m.high,bottom=m.low,n=m.bars.length;
    const y=v=>top===bottom?44:6+76*(top-v)/(top-bottom);
    const x=i=>2+396*(i+.5)/n;
    let wick='',close='M2 '+y(m.P);
    for(const [i,b] of m.bars.entries()){
      wick+='M'+x(i)+' '+y(b.h)+'V'+y(b.l);
      close+='L'+x(i)+' '+y(b.c);
    }
    $('siWalkPlot').innerHTML='<svg viewBox="0 0 400 88" preserveAspectRatio="none" aria-hidden="true">'+
      '<path stroke="#647ca4" stroke-width="2" d="'+wick+'"/>'+
      '<path stroke="#fdcc77" stroke-dasharray="4 4" d="M0 '+y(m.P)+'H400"/>'+
      '<path stroke="#a9c8ff" stroke-width="2" fill="none" d="'+close+'"/></svg>';
  }
  function showBreak(f){
    const el=$('siBreak');
    el.hidden=!f;
    if(!f){el.open=false;el.removeAttribute?.('data-event');return}
    if(el.getAttribute('data-event')!==String(f.t)){
      el.open=false;el.setAttribute('data-event',String(f.t));
    }
    const {move:m,t,d,asOf}=f;
    put('siBreakSide',(d>0?'Вверх':'Вниз')+' · '+clock(t)+' · ETH Spot');
    put('siBreakBrief',marketRoom(f,point));
    put('siBreakTime','Слом '+stamp(t)+' · прошло '+clockAge(asOf-t));
    put('siBreakEnd','На '+clock(asOf)+' до конца окна ещё '+clockAge(f.deadline-asOf));
    hideEl('siBreakMove',!m);
    if(m){
      put('siAnchorLabel','Опора · '+clock(f.anchorAt));put('siAnchor',usd(m.P/100));
      put('siPeakLabel',d>0?'Максимум':'Минимум');put('siBreakPeak',usd(m.peak/100));
      put('siCloseLabel','Закрытие · '+clock(asOf));put('siBreakClose',usd(m.C/100));
      plotPath(m);
      $('siPathLeft').innerHTML=row('По направлению слома',signedPct(m.stepPct))+row('Лучший ход',pct(m.maxPct));
      $('siPathRight').innerHTML=row('Откат от лучшей цены',fmt(m.givebackPp,2)+' п.п.')+row('Размах',pct(m.spanPct));
    }
    put('siBand','Полоса ±0,25% от опоры · '+({
      pending:'закрыто '+(m?.bars.length??0)+' из 8 свечей.',
      stayed:'все восемь закрытий внутри.',
      returned:'цена выходила за пределы и вернулась к восьмому закрытию.',
      outside:'на восьмом закрытии цена была снаружи.'
    })[f.band]);
    put('siReturn',firstReturn(f));
    put('siBreakRef','Закрытие 4 ч при сломе — '+usd(f.close/100)+' USDT. Путь от опоры через 15 мин после слома. '+
      'Сравнение с целью по котировке на '+clock(point.at,true)+'. '+(point.start<t?'Слом произошёл после входа стратегии.':
      point.start>t?'Слом произошёл до входа стратегии.':'Вход совпал по времени со сломом.'));
  }
  function cancel(){
    job?.controller.abort();job=null;lastBars=null;forecast=null;retry=0;
    hideEl('siForecast',true);
  }
  function hide(){
    entryLive.pause();check.pause();
    if(!current)return;
    brief.clear();hideEl('siChanged',true);
    current=null;point=null;fixedLatest=false;clearTimeout(timer);cancel();showBreak(null);
    structure?.observe(null);
  }
  function planEdited(){
    if(!current)return;
    const other=touchPanel.draft(market.symbol);
    hideEl('siImport',!other?.goal||!other?.stop);
  }
  function setup(){
    const {target,initialStop}=current;
    if(!uiDraft.manual){
      goal.value=increment(target?.price);
      stop.value=increment(initialStop);
    }
    put('siSymmetric','±'+({'15m':'0,5','1h':'1','4h':'2'}[tf])+'% от цены');
    planEdited();
    put('siOrigin',uiDraft.manual?'Одинаковые цены для сравнения. Срок отсчитывается заново.':
      'Цель из «Обзора» и начальный стоп стратегии. Цены можно изменить.');
  }
  function show(m,index,target){
    const key=[market.symbol,market.group,tf,m.b[index].t,m.rows[index].entry].join('/');
    const initialStop=ReviewData.entryZones(m,index,target?.price??m.b[index].o,market.tick)?.stop;
    current={key,m,index,target,initialStop};
    if(selected!==key){
      hideEl('siChanged',true);
      selected=key;cursor=null;fixedLatest=false;cancel();
      hideEl('siPinStorage',true);
      if(!drafts.has(key)){
        if(drafts.size>=50)drafts.delete(drafts.keys().next().value);
        drafts.set(key,{term:tf==='4h'?'12':'6',amp:{'15m':'0,5','1h':'1','4h':'2'}[tf]});
      }
      uiDraft=drafts.get(key);
      fee.value=uiDraft.fee??'';slip.value=uiDraft.slip??'';
      $('siCosts').open=false;quality.open=false;showBreak(null);
      goal.value=uiDraft.goal??'';stop.value=uiDraft.stop??'';
      hours.value=uiDraft.term;amp.value=uiDraft.amp;
    }
    setup();renderPoint();
  }
  function renderPoint(){
    if(!current)return;
    clearTimeout(timer);
    const {m,index}=current,step=TR.intervals[tf];
    const previous=point?.price;
    point=Situation.checkpoint(m,index,step,cursor,Date.now(),market.errors[tf]);
    if(previous!==point?.price)hideEl('siChanged',true);
    if(!point||point.stale){
      entryLive.pause();check.pause();
      brief.clear();hideEl('siChanged',true);
      hideEl('siContent',true);put('siState','Ждём свежие котировки');put('siTime','Оценка временно скрыта');
      structure?.observe(null);cancel();showBreak(null);return;
    }
    hideEl('siContent',false);
    check.update(point,market.symbol,tf,market.group);
    const {at,start,current:live,closed,provisional,trade,price,move,peak,pullback,worst,i,max}=point;
    const state=live?'Позиция стратегии открыта':closed?(provisional?'Предварительный выход':'Сделка закрыта')+
      ' · '+trade.why+' · '+usd(trade.close):'История открытой позиции';
    put('siState',state);
    put('siTime',(live?'Обновлено ':'Снимок ')+stamp(at)+' · '+clockAge(at-start)+' от входа');
    hideEl('siReplay',max===0);hideEl('siLive',closed);
    $('siStep').max=String(max);$('siStep').value=String(i-index);
    $('siStep').setAttribute('aria-valuetext',live?'Сейчас':stamp(at));
    $('siLive').disabled=live;
    put('siPriceLabel',live?'Сейчас · USDT':'На снимке · USDT');
    put('siPrice',usd(price));put('siMove',pctText(move||0));$('siMove').className=cls(move);
    put('siPeak',pct(peak));put('siPullback',pct(pullback));put('siWorst',pct(worst));
    put('siPlanTitle',live?'Если войти сейчас':'Сценарий на снимке');
    put('siThen',live?'Сейчас':'Снимок');
    const actual=live?m.pos.stop:i===index?current.initialStop:m.rows[i-1].stop;
    put('siStrategy','Стоп стратегии '+usd(actual)+' USDT · отдельный расчёт.');
    structure?.observe(live&&market===eth?refreshContext:null);
    if(live)timer=setTimeout(renderPoint,Math.min(30000,Math.max(500,90001-(Date.now()-at))));
    updatePlan();
    activity();
  }
  function activity(){
    const {start,d,at,open,current:live}=point;
    if(market!==eth||tf!=='1h'||market.group!=='All'||at-start>=RiskLab.horizon||!live||document.hidden){
      cancel();
      put('siModelLimit',!live?'Снимок в истории. Оценку активности по модели F можно посмотреть в «Лаборатории» для ETH на 1 ч.':
        market!==eth||tf!=='1h'||market.group!=='All'?'Модель F доступна только для ETH на 1 ч в группе «Все индикаторы».':
        at-start>=RiskLab.horizon?'Модель F оценивает сигнал только в первые 6 часов.':'');
      return;
    }
    put('siModelLimit','');
    hideEl('siForecast',false);
    const end=at-at%Q;
    if(forecast?.t===end&&forecast.entry===start&&forecast.d===d){
      const f=forecast;
      put('siForecastNote',(f.neither>=.4?'Возможна низкая активность. ':'')+
        'Оценка амплитуды по минутным свечам. Направление движения не установлено.');
      put('siAny',fmt(100*(1-f.neither),1)+'%');put('siQuiet',fmt(100*f.neither,1)+'%');
      put('siModelTime',when(end)+' · '+usd(f.ref/100)+' USDT');
      const lower=Math.min(f.goal,f.stop)/100,upper=Math.max(f.goal,f.stop)/100;
      put('siModelLevels',usd(lower)+' – '+usd(upper)+' USDT · до '+when(end+RiskLab.horizon)+'. Уровни модели не зависят от плана.');
      hideEl('siForecastValues',false);return;
    }
    hideEl('siForecastValues',true);
    if(job?.end===end)return;
    job?.controller.abort();job=null;
    if(Date.now()<retry){put('siForecastNote','Нет проверенных минутных свечей. Повторим позже.');return}
    const request=job={end,controller:new AbortController()};
    put('siForecastNote','Сверяем минутные свечи Binance…');
    lab.preview(start,d,open,end,request.controller.signal,lastBars).then(({bars,forecast:f})=>{
      if(job!==request)return;
      job=null;lastBars=bars;forecast=f;renderPoint();
    }).catch(()=>{
      if(job!==request)return;
      job=null;retry=Date.now()+60000;
      put('siForecastNote','Нет проверенных минутных свечей. Повторим позже.');
    });
  }
  function updatePlan(){
    if(!point||point.stale)return;
    const target=TouchStudy.price(goal.value),risk=TouchStudy.price(stop.value);
    const {d,price,open}=point;
    const plan=point.plan=Situation.plan(point,target,risk);
    point.target=target;point.risk=risk;
    const {before,now,progress,targetSeen,stopSeen}=plan;
    const ratio=v=>v?fmt(v.ratio,2)+'×':'—';
    $('siComparison').innerHTML=compare('Цена',usd(open),usd(price))+
      compare('До цели',pct(before?.gain),pct(now?.gain))+
      compare('До стопа',pct(before?.risk),pct(now?.risk))+
      compare('Цель / риск',ratio(before),ratio(now));
    const messages=[];
    if(!now)messages.push(d>0?'Для лонга цель выше цены оценки, стоп ниже.':'Для шорта цель ниже цены оценки, стоп выше.');
    else if(!before)messages.push('При исходном входе такая пара уровней не подходила.');
    if((targetSeen||stopSeen)&&now)messages.push('Уровни проверяем заново от цены оценки.');
    put('siAlert',messages.join(' '));hideEl('siAlert',!messages.length);
    hideEl('siProgress',progress===null);
    put('siPart',pct(progress));$('siFill').style.width=Math.max(0,Math.min(progress??0,100))+'%';
    signalRoom(point,target);showCosts();
    refreshContext();
    analogs(target,risk);
  }
  function analogs(target,risk){
    const {plan,d,start,open,at,price}=point;
    const term=Number(hours.value),step=TR.intervals[tf];
    const main=getArchive(),model=main.models?.[market.group]??current.m;
    const sources={},extras=[];
    let loading=!!main.loading;
    for(const frame of keys){
      const fine=TR.intervals[frame]<step;
      const cache=frame===tf?main:archiveSeries(market.symbol,frame,fine&&!loading);
      if(fine){extras.push(cache);loading||=!!cache.loading}
      sources[TR.intervals[frame]]=[cache.series,market.series[frame]].filter(Boolean);
    }
    const observations=[];
    const result=SignalNow.compare({signal:{d,entryAt:start,open},quote:price,at,
      target:plan.now?target:price*(1+d*.01),stop:plan.now?risk:price*(1-d*.01),
      hours:term,model,step,sources,observeDelayed:(bars,anchor)=>observations.push(Situation.amplitude(bars,anchor))});
    const {delayed:data,age,uncertain}=result;
    const n=data.n;
    const small=n<10;
    const originals=plan.before&&at>start?SignalNow.compare({signal:{d,entryAt:start,open},quote:open,
      at:start,target,stop:risk,hours:term,model,step,sources})?.immediate:null;
    const showOriginals=!!originals?.n;
    hideEl('siImmediate',!showOriginals);
    if(showOriginals){
      const o=originals;
      put('siImmediate','Если сразу по сигналу · '+o.n+' входов за '+term+' ч от входа. Цель первой — '+o.target+
        ', стоп — '+o.stop+', без касаний — '+o.neither+', спорных — '+o.unknown+'.');
    }
    put('siCount',n+' '+(n%10===1&&n%100!==11?'случай':n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?'случая':'случаев'));
    put('siSamePrices',!plan.now?'Амплитуда за '+term+' ч от цены оценки':!plan.before?
      'От цены оценки · '+term+' ч. Для исходного входа уровни не подходят.':'Те же цены в USDT · по '+term+' ч от каждого входа');
    put('siAnalogLabel','Возраст для сравнения · '+clockAge(age)+' · новый срок до '+when(at+term*H));
    const base=at===start&&plan.now?result.immediate:originals;
    const showShares=!!(base?.n||(plan.now&&n));
    hideEl('siShares',!showShares);
    hideEl('siAmpBlock',!n);
    put('siShareMoment',point.current?'Сейчас':'Снимок');
    $('siShareRows').innerHTML=showShares?AnalogStats.rows(base,plan.now?data:null):'';
    put('siSharesNote',!plan.now?'Уровни не подходят для цены оценки.':!plan.before?'Уровни не подходят для исходной цены.':
      'Слева все прошлые входы той же стороны. Справа только аналоги по возрасту и движению.'+
      (uncertain?' Ещё '+uncertain+' с неизвестным временем выхода исключены справа.':''));
    const orig=current.target;
    put('siOriginal',orig&&orig.n?'Цель «Обзора» '+pct(orig.pct)+' до выхода стратегии · '+
      fmt(orig.low,1)+(orig.ambiguous?'–'+fmt(orig.high,1):'')+'% ('+orig.hits+' из '+orig.n+
      (orig.ambiguous?', спорных '+orig.ambiguous:'')+').':'');
    hideEl('siOriginal',!orig?.n);
    hideEl('siAnalogData',!n);
    const out=$('siOutcomes'),bar=$('siDistribution');
    bar.hidden=!plan.now||small;bar.innerHTML='';out.innerHTML='';
    if(n&&plan.now){
      for(const [k,text,color] of [['target','Сначала цель','var(--buy)'],['stop','Сначала стоп','var(--sell)'],
        ['neither','Ни один уровень','#8399ba'],['unknown','Порядок неизвестен','var(--exit)']]){
        const count=data[k],share=100*count/n;
        bar.innerHTML+='<i style="background:'+color+';width:'+share+'%"></i>';
        out.innerHTML+=row('<i style="background:'+color+'"></i>'+text,small?count+' из '+n:count+' · '+fmt(share,1)+'%');
      }
    }else if(n)out.textContent='Уточни цены цели и стопа для разбивки исходов.';
    point.observations=observations;amplitude();
    const source=loading?'Загружается архив. ':main.error||extras.some(c=>c.error)?'Часть истории недоступна. ':
      main.models?.[market.group]?'Расширенная история. ':'История графика. ';
    put('siBasis',source+(n===0?'Нет подходящих случаев.':small?'Меньше 10 случаев. Показываем только количество.':n<30?'Мало похожих случаев.':'Это частоты прошлых событий.')+
      (uncertain?' Ещё у '+uncertain+' входов неизвестно время выхода.':''));
  }
  function amplitude(){
    const a=point?.observations;
    if(!a?.length)return;
    const x=TouchStudy.price(amp.value);
    const ok=x>0&&x<=100;
    amp.setAttribute('aria-invalid',String(!ok));
    const hits=a.filter(v=>v+1e-10>=x).length;
    put('siAmplitudeRate',ok?(a.length<10?'':fmt(100*hits/a.length,1)+'% · ')+hits+' из '+a.length:'Допустимо больше 0 и до 100%');
  }
  function refreshContext(){
    if(!point?.plan||!current)return;
    const {m}=current;
    const {at,d,i,current:live,price,plan,target}=point;
    const quarter=market.model['15m'],step=TR.intervals[tf];
    const canUse=k=>!live||(!market.errors[k]&&!market.model[k]?.cached);
    const info=live&&market===eth&&structure?structure.readSnapshot({m,quarter,step,
      failed:!!(market.errors[tf]||market.errors['15m'])}):null;
    const snapshot=info?.snapshot;
    const path=live&&market===eth&&snapshot&&!info.warning?SituationPath.spot({
      symbol:market.symbol,step:market.tick,at,source:'SPOT',live,verified:true,
      snapshot,quarter:quarter?.b
    }):null;
    showBreak(path);
    const support=[],risk=[];
    put('siContextTime',snapshot?'Структура на '+clock(snapshot.asOf):'');
    put('siContextNote',info?.warning??(snapshot?'1Д · дневной рейтинг. Откат измеряется от движения структуры.':
      !live?'В архиве доступны рейтинги на дату снимка. Текущая структура скрыта.':
      'Структура доступна на сайте для ETH. Показаны рейтинги.'));
    const daily=canUse('4h')?dailySources():[];
    const rows=[];
    for(const [k,name,n] of [['day','1Д',0],['4h','4 ч',16],['1h','1 ч',4],['15m','15 мин',1]]){
      const sources=k==='day'?daily:canUse(k)?[market.model[k]]:[];
      const rating=sources.map(s=>ReviewData.closedRating(s,TR.intervals[k]??dayMs,at,market.group)).find(Boolean);
      const frame=snapshot?.frames[n],dir=frame?.confirmed.d;
      const trendName=frame?colored(trend(dir),dir):'—';
      const rate=rating?colored(rating.direction?side(rating.direction):'Нейтр.',rating.direction):'—';
      const depth=frame?.live?RatingsStructure.movement(frame.live).depth:'—';
      rows.push('<tr><th scope="row">'+name+'</th><td>'+rate+'</td><td>'+trendName+'</td><td>'+depth+'</td></tr>');
    }
    $('siFrames').innerHTML=rows.join('');
    const older=snapshot?.frames[16],l=older?.live;
    hideEl('siGuard',!l);
    if(l){
      const r=older.confirmed,gap=l.signed_distance_to_guard_pct;
      const stage=RatingsStructure.movement(l).stage;
      const hist=RatingsStructure.history(snapshot,16);
      put('siGuardPrice',usd(r.guard/100)+' · '+(gap<0?'за уровнем ':'')+pct(Math.abs(gap)));
      put('siGuardMove',stage+' · возраст от экстремума '+clockAge(l.age_ms)+'. '+hist.trend+
        (hist.delta===null?'':(' · '+signed(hist.delta,2)+' п.п. за 15 мин')));
      put('siGuardInfo',RatingsStructure.describe(older,16,snapshot.asOf));
      if(gap<0)risk.push('Закрытие 15 мин за границей 4 ч. Слом пока не подтверждён.');
      else if(gap===0)risk.push('Цена закрытия 15 мин на границе структуры 4 ч.');
      else if(r.d===d)support.push('Направление совпадает со структурой 4 ч.');
      else risk.push('Сигнал направлен против структуры 4 ч.');
      if(snapshot.frames[4].confirmed.d===-d)risk.push('На 1 ч подтверждено встречное движение.');
      if(snapshot.frames[4].confirmed.d===d&&snapshot.frames[4].live.signed_distance_to_guard_pct>0)
        support.push('Структура 1 ч совпадает с сигналом.');
    }
    const motion=canUse('15m')?Situation.recent(quarter,Q,at,d):null;
    const vol=Situation.recent(m,step,at,d)?.volume;
    put('siTf',frames[tf]);
    $('siPulse').innerHTML=row('Темп · 15 мин',motion?motion.label:'—')+
      row('Два закрытия · 15 мин',motion?pctText(motion.prev)+' → '+pctText(motion.move):'—')+
      row('Объём к среднему · '+frames[tf],Number.isFinite(vol)?fmt(vol,2)+'×':'—');
    if(motion?.move<0)risk.push('Последняя закрытая свеча 15 мин направлена против позиции.');
    else if(motion?.move>0){
      if(motion.prev>motion.move)risk.push('Движение по сигналу замедлилось за последние 15 минут.');
      else support.push('Последние 15 минут по сигналу ('+pctText(motion.move)+').');
    }
    const zones=Situation.levels(priceZones(m.b,i-1,price,market.tick,2),price,d,target);
    const names={support:'Поддержка',resistance:'Сопротивление'},seen={};
    $('siZones').innerHTML=zones.map(z=>{
      const name=(seen[z.side]?'След. ':'')+names[z.side].toLowerCase();
      seen[z.side]=true;
      return row(name[0].toUpperCase()+name.slice(1),usd(z.low)+(z.high>z.low?'–'+usd(z.high):'')+' · '+signed(z.gap,2)+'%');
    }).join('');
    put('siZonesNote',zones.length?'Зоны по закрытым свечам до момента оценки.':'Подтверждённых зон на этом интервале нет.');
    const obstacle=zones.find(z=>z.obstacle);
    if(obstacle)risk.push('Ближе цели есть зона '+(d>0?'сопротивления':'поддержки')+' в '+pct(Math.abs(obstacle.gap))+' от цены.');
    if(plan.targetSeen&&plan.stopSeen)risk.push('После сигнала цена достигала обоих уровней. Порядок касаний здесь не определён.');
    else if(plan.targetSeen)risk.push('Цена уже достигала выбранной цели после сигнала.');
    else if(plan.stopSeen)risk.push('Цена уже касалась выбранного стопа после сигнала.');
    if(plan.now&&plan.before){
      const delta=plan.now.ratio-plan.before.ratio;
      if(Math.abs(delta)>=.01)(delta<0?risk:support).push('Отношение потенциала к риску '+(delta<0?'снизилось':'выросло')+
        ' с '+fmt(plan.before.ratio)+'× до '+fmt(plan.now.ratio)+'×.');
    }
    if(!plan.now)risk.push('Цель и стоп не соответствуют цене оценки.');
    else if(SituationRoute.farther(d,price,target,point.risk))risk.push('До стопа дальше, чем до цели.');
    if(!support.length)support.push('Явных подтверждений по доступным данным нет.');
    if(!risk.length)risk.push('Направленное преимущество статистически не установлено.');
    // Use only snapshots already in the chart or its in-memory archive.
    // The optional minute comparison has its own lifecycle and failure handling.
    const available=k=>[canUse(k)?market.model[k]:null,archiveSeries(market.symbol,k,false)?.series].filter(Boolean);
    try{
      brief.show({key:current.key,p:point,pct:current.target?.pct,tick:market.tick,symbol:market.symbol,
        hourly:available('1h'),quarters:available('15m'),motion,
        guardBeyond:l?.signed_distance_to_guard_pct<0,older:older?.confirmed.d,one:snapshot?.frames[4]?.confirmed.d});
    }catch(error){
      brief.clear();console.warn('Сводка ситуации недоступна',error);
    }
    put('siFor',d>0?'В пользу лонга':'В пользу шорта');
    const list=items=>items.map(s=>'<li>'+s+'</li>').join('');
    $('siSupport').innerHTML=list(support);$('siRisks').innerHTML=list(risk);
  }
  // Compare both presets at the same quote. This note belongs to the click,
  // not later changes in the market or in the selected replay checkpoint.
  function remember(){
    return point&&!point.stale?{now:point.plan?.now,hours:hours.value}:null;
  }
  function changes(prev){
    const a=prev?.now,b=point?.plan?.now;
    if(!a||!b||point.stale){hideEl('siChanged',true);return}
    const parts=[];
    if(pct(a.gain)!==pct(b.gain))parts.push('До цели '+pct(a.gain)+' → '+pct(b.gain));
    if(pct(a.risk)!==pct(b.risk))parts.push('До стопа '+pct(a.risk)+' → '+pct(b.risk));
    if(prev.hours!==hours.value)parts.push('Срок '+prev.hours+' → '+hours.value+' ч');
    put('siChanged',parts.join(' · '));
    hideEl('siChanged',!parts.length);
  }
  function edit(){
    hideEl('siChanged',true);
    if(!current)return;
    Object.assign(uiDraft,{goal:goal.value,stop:stop.value,manual:true,term:hours.value});
    setup();updatePlan();
  }
  goal.oninput=stop.oninput=edit;
  hours.onchange=()=>{hideEl('siChanged',true);uiDraft.term=hours.value;updatePlan()};
  amp.oninput=()=>{uiDraft.amp=amp.value;amplitude()};
  $('siSymmetric').onclick=()=>{
    if(!point||point.stale)return;
    const {d,price}=point;
    const prev=remember();
    const shift=price*({'15m':.005,'1h':.01,'4h':.02}[tf]);
    goal.value=increment(price+d*shift);stop.value=increment(price-d*shift);
    hours.value={'15m':'3','1h':'6','4h':'12'}[tf];
    amp.value={'15m':'0,5','1h':'1','4h':'2'}[tf];uiDraft.amp=amp.value;
    edit();changes(prev);
  };
  $('siImport').onclick=()=>{
    const draft=touchPanel.draft(market.symbol);
    if(!draft)return;
    const prev=remember();
    goal.value=draft.goal;stop.value=draft.stop;hours.value=draft.term;edit();changes(prev);
  };
  $('siReset').onclick=()=>{const prev=remember();uiDraft.manual=false;setup();updatePlan();changes(prev)};
  $('siStep').oninput=()=>{hideEl('siChanged',true);fixedLatest=false;cursor=Number($('siStep').value);renderPoint()};
  $('siLive').onclick=()=>{hideEl('siChanged',true);cursor=null;renderPoint()};
  document.addEventListener('visibilitychange',()=>{if(current)renderPoint()});
  return {show,hide,planEdited};
}
