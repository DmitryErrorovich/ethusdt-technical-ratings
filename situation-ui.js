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
  let selected=null,cursor=null,current=null,point=null,timer;
  let job=null,lastBars=null,forecast=null,retry=0;
  let uiDraft=null;
  function cancel(){
    job?.controller.abort();job=null;lastBars=null;forecast=null;retry=0;
    hideEl('siForecast',true);
  }
  function hide(){
    if(!current)return;
    current=null;point=null;clearTimeout(timer);cancel();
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
      selected=key;cursor=null;cancel();
      if(!drafts.has(key)){
        if(drafts.size>=50)drafts.delete(drafts.keys().next().value);
        drafts.set(key,{term:tf==='4h'?'12':'6',amp:{'15m':'0,5','1h':'1','4h':'2'}[tf]});
      }
      uiDraft=drafts.get(key);
      goal.value=uiDraft.goal??'';stop.value=uiDraft.stop??'';
      hours.value=uiDraft.term;amp.value=uiDraft.amp;
    }
    setup();renderPoint();
  }
  function renderPoint(){
    if(!current)return;
    clearTimeout(timer);
    const {m,index}=current,step=TR.intervals[tf];
    point=Situation.checkpoint(m,index,step,cursor,Date.now(),market.errors[tf]);
    if(!point||point.stale){
      hideEl('siContent',true);put('siState','Ждём свежие котировки');put('siTime','Оценка временно скрыта');
      structure?.observe(null);cancel();return;
    }
    hideEl('siContent',false);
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
    point.target=target;
    const {before,now,progress,targetSeen,stopSeen}=plan;
    const compare=(title,a,b)=>'<tr><th scope="row">'+title+'</th><td>'+a+'</td><td>'+b+'</td></tr>';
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
      put('siImmediate','Если сразу по сигналу · '+o.n+' входов за тот же срок. Цель первой — '+o.target+
        ', стоп — '+o.stop+', без касаний — '+o.neither+', спорных — '+o.unknown+'.');
    }
    put('siCount',n+' '+(n%10===1&&n%100!==11?'случай':n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?'случая':'случаев'));
    put('siAnalogLabel','От цены оценки · '+term+' ч · возраст '+clockAge(age));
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
    if(plan.targetSeen)risk.push('Цена уже достигала выбранной цели после сигнала.');
    if(plan.stopSeen)risk.push('Цена уже касалась выбранного стопа после сигнала.');
    if(plan.now&&plan.before){
      const delta=plan.now.ratio-plan.before.ratio;
      if(Math.abs(delta)>=.01)(delta<0?risk:support).push('Отношение потенциала к риску '+(delta<0?'снизилось':'выросло')+
        ' с '+fmt(plan.before.ratio)+'× до '+fmt(plan.now.ratio)+'×.');
    }
    if(!plan.now)risk.push('Цель и стоп не соответствуют цене оценки.');
    else if(plan.now.ratio<1)risk.push('До стопа дальше, чем до цели.');
    if(!support.length)support.push('Явных подтверждений по доступным данным нет.');
    if(!risk.length)risk.push('Направленное преимущество статистически не установлено.');
    put('siFor',d>0?'В пользу лонга':'В пользу шорта');
    const list=items=>items.map(s=>'<li>'+s+'</li>').join('');
    $('siSupport').innerHTML=list(support);$('siRisks').innerHTML=list(risk);
  }
  function edit(){
    if(!current)return;
    Object.assign(uiDraft,{goal:goal.value,stop:stop.value,manual:true,term:hours.value});
    setup();updatePlan();
  }
  goal.oninput=stop.oninput=edit;
  hours.onchange=()=>{uiDraft.term=hours.value;updatePlan()};
  amp.oninput=()=>{uiDraft.amp=amp.value;amplitude()};
  $('siSymmetric').onclick=()=>{
    if(!point||point.stale)return;
    const {d,price}=point;
    const shift=price*({'15m':.005,'1h':.01,'4h':.02}[tf]);
    goal.value=increment(price+d*shift);stop.value=increment(price-d*shift);
    hours.value={'15m':'3','1h':'6','4h':'12'}[tf];
    amp.value={'15m':'0,5','1h':'1','4h':'2'}[tf];uiDraft.amp=amp.value;
    edit();
  };
  $('siImport').onclick=()=>{
    const draft=touchPanel.draft(market.symbol);
    if(!draft)return;
    goal.value=draft.goal;stop.value=draft.stop;hours.value=draft.term;edit();
  };
  $('siReset').onclick=()=>{uiDraft.manual=false;setup();updatePlan()};
  $('siStep').oninput=()=>{cursor=Number($('siStep').value);renderPoint()};
  $('siLive').onclick=()=>{cursor=null;renderPoint()};
  document.addEventListener('visibilitychange',()=>{if(current)renderPoint()});
  return {show,hide,planEdited};
}
