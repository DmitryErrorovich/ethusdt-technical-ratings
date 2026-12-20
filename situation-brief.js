// SPDX-License-Identifier: MPL-2.0
'use strict';
// Isolated from the model, pins, analogue samples and the prospective journal.
function createSituationBrief(){
  const R=SituationRoute,M=60000,Q=15*M;
  const text=(id,x)=>{$(id).textContent=x};
  const hide=(id,v)=>{$(id).hidden=v};
  const money=n=>fmt(n,2), pct=n=>Math.abs(n)>0&&Math.abs(n)<.005?'< 0,01%':fmt(Math.abs(n),2)+'%';
  const portion=x=>fmt(x,1)+'%', width=x=>Math.min(100,Math.max(0,x))+'%';
  const plural=(n,one,two,many)=>n%10===1&&n%100!==11?one:n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?two:many;
  const interval=t=>when(t)+'–'+clock(t+Q);
  const names={wick:'Прокол и возврат',touch:'Касание без прохода',equal:'Закрытие на уровне',
    close:'Закрытие за уровнем',gap:'Закрытие за уровнем с разрывом',return:'Возврат после прохода'};
  let ctx=null,view='',choice=null,request=null,retryAfter=0,mode='';
  const cache=new Map();
  function abort(){
    request?.controller.abort();request=null;
  }
  function clear(){
    abort();ctx=null;choice=null;mode='';view='';
    hide('siBrief',true);tabs();
  }
  function tabs(){
    for(const k of ['Route','Goals']){
      const active=view===k;
      $('si'+k+'Toggle').setAttribute('aria-expanded',String(active));
      hide('si'+k+'View',!active);
    }
    if(view!=='Route')abort();
  }
  for(const k of ['Route','Goals'])$('si'+k+'Toggle').onclick=()=>{
    if(!ctx)return;
    view=view===k?'':k;tabs();renderDrawer();
  };
  $('siGoalBasis').onchange=()=>{if(ctx)renderGoals()};
  $('siMinuteSelect').onchange=()=>{mode=$('siMinuteSelect').value;minutes()};
  $('siMinuteRetry').onclick=()=>{if(Date.now()>=retryAfter)minutes()};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)abort()});
  function description(a,d){
    const tag=a.tags;
    const source=tag.includes('zone')?(d>0?'Сопротивление 1 ч':'Поддержка 1 ч'):'';
    const local=tag.includes('recent')||tag.includes('anchor')?(d>0?'Максимум 1 ч':'Минимум 1 ч'):'';
    return [source,local].filter(Boolean).join(' + ')+(!tag.includes('recent')&&a.fromStart?' при входе':'');
  }
  function react(r){
    if(!r)return 'Неполная история 15 мин';
    if(r.streak>1)return (r.n?'Закрепление · ':'За уровнем · ')+r.streak+' '+plural(r.streak,'свеча','свечи','свечей');
    if(r.streak===1&&r.last?.kind!=='gap')return 'Закрытие за уровнем';
    return r.last?names[r.last.kind]:'Касаний на закрытых 15 мин пока нет';
  }
  function overview(v){
    const {p,route,older,one,motion,goals}=v;
    const {d,price:x,plan}=p, a=route.entries[0];
    const aligned=older===d;
    const chip=v.guardBeyond?'За границей 4 ч':older?(aligned?'4 ч по сигналу':'4 ч против сигнала'):
      p.current?'По свечам':'Снимок в истории';
    text('siBriefChip',chip);
    $('siBriefChip').className=v.guardBeyond?'siCaution':older?(aligned?'siAgree':'siCaution'):'';
    const lines=[];
    if(v.guardBeyond){
      lines.push('Закрытие 15 мин вышло за защитную границу 4 ч. Слом на 4 ч пока не подтверждён.');
    }else if(older){
      const trend=older===1?'восходящая':'нисходящая';
      lines.push('На 4 ч структура '+trend+(one===-older?', на 1 ч движение встречное.':
        one===older?', на 1 ч направление совпадает.':'.'));
    }else if(motion){
      lines.push(motion.move<0?'Последние 15 минут цена шла против сигнала.':
        motion.move===0?'Последнее закрытие 15 мин совпало с предыдущим.':
        motion.label==='Замедление'?'Движение по сигналу замедлилось на 15 мин.':
        motion.label==='Ускорение'?'Движение по сигналу ускорилось на 15 мин.':
        'Последние 15 минут цена двигалась в сторону сигнала.');
    }
    if(!route.valid)lines.push(d>0?'Для лонга нужна цель выше цены оценки.':'Для шорта нужна цель ниже цены оценки.');
    else if(a?.here)lines.push('Цена на уровне '+money(a.level)+'.');
    else if(a?.obstacle){
      const kind=a.tags.includes('zone')?(d>0?'сопротивления':'поддержки'):(d>0?'локального максимума':'локального минимума');
      lines.push('До '+kind+' '+money(a.level)+' осталось '+pct(a.gap)+'.');
    }else if(a?.atGoal)lines.push('Выбранная цель совпадает с часовым уровнем '+money(a.level)+'.');
    else if(a&&!a.ahead)lines.push('Цена уже '+(d>0?'выше':'ниже')+' уровня '+money(a.level)+'.');
    else if(route.now.hours)lines.push('Между ценой и целью нет отмеченных часовых уровней.');
    else lines.push('Для проверки пути к цели не хватает закрытых часовых свечей.');
    const r=route.valid&&a?.r;
    if(r?.streak>0){
      const ended='За уровнем '+(r.streak===1?'закрылась одна свеча 15 мин':
        'подряд '+r.streak+' '+plural(r.streak,'закрытие','закрытия','закрытий')+' по 15 мин');
      lines.push(ended+(a.obstacle?', цена уже вернулась.':'.'));
    }
    else if(r?.last&&a?.obstacle){
      if(r.last.kind==='wick')lines.push('Последняя попытка на 15 мин закончилась проколом и возвратом.');
      else if(r.last.kind==='return')lines.push('После прохода цена вернулась на прежнюю сторону.');
      else if(r.n>1)lines.push('Уровня уже касались повторно.');
    }
    if(goals?.seen)lines.push('Цена уже достигала цели из «Обзора».');
    else if(plan.targetSeen&&route.valid)lines.push('Цена уже достигала выбранной цели.');
    else if(plan.stopSeen&&plan.now)lines.push('После сигнала цена уже касалась выбранного стопа.');
    else if(route.valid&&goals&&Math.abs(goals.old-p.target)<v.tick/2&&goals.now>0)
      lines.push('Пройдено '+portion(goals.now)+' пути до цели из «Обзора».');
    else if(plan.now&&plan.before&&plan.now.ratio<1&&plan.before.ratio>=1&&
        R.farther(d,x,p.target,p.risk))lines.push('Теперь до стопа дальше, чем до цели.');
    text('siBriefText',lines.join(' '));
    text('siRouteHint',!route.valid?'Проверь цель':!route.now.hours?'Мало данных':
      route.count?route.count+' '+plural(route.count,'уровень','уровня','уровней')+' до цели':
      a?.here?'На уровне':a?.atGoal?'На цели':'Нет на пути');
    text('siGoalsHint',!goals?'По сценарию':goals.seen?'Уже касались':
      'До цели обзора '+pct(goals.left));
  }
  function renderGoals(){
    const {p,goals,tick}=ctx;
    const usePlan=$('siGoalBasis').value==='scenario';
    const gain=100*p.d*(p.target-p.price)/p.price;
    const pair=usePlan?R.goals(p,gain,tick):goals;
    const grid=$('siGoalGrid');
    grid.innerHTML='';
    hide('siTravel',!pair);
    text('siGoalNote','');
    if(!pair){
      text('siGoalText',usePlan?'Задай достижимую по направлению сигнала цену цели в сценарии.':
        'Укажи цель в «Обзоре» или выбери расстояние сценария.');
      return;
    }
    const {old,fresh,pct:percent,seen,left,now,best}=pair;
    const box=(label,target,info)=>'<div><small>'+label+'</small><b>'+(target?money(target):'—')+'</b><span>'+info+'</span></div>';
    grid.innerHTML=box('От входа '+money(p.open),old,seen?'Уже касались':pct(left)+' от цены оценки')+
      box('От цены '+money(p.price),fresh,fresh?pct(p.d*100*(fresh-p.price)/p.price)+' от цены оценки':'За пределами цены');
    text('siTravelNow',now<0?'Против сигнала '+portion(-now):'Пройдено '+portion(now));
    text('siTravelPeak','Максимум пути '+portion(best));
    $('siTravelBest').style.width=width(best);
    $('siTravelFill').style.width=width(now);
    let note=seen?(left>0?'После касания цена вернулась. До прежней цели снова '+pct(left)+'.':
      'Цена уже достигала первой цели.'):'До первой цели осталось '+pct(left)+'.';
    if(fresh){
      const delta=p.d*(fresh-old);
      note+=Math.abs(delta)<tick/2?' Обе цены совпадают.':' Новая цель на '+money(Math.abs(delta))+' USDT '+
        (delta>0?'дальше':'ближе')+' по ходу движения.';
    }
    text('siGoalText',note);
    text('siGoalNote',(usePlan?'Текущее расстояние до выбранной цели':'Процент из «Обзора»')+
      ' ('+pct(percent)+') применён к обеим ценам с округлением до шага биржи. '+
      'Путь и касания считаются от входа к первой цели. Срок и исходы сценария ниже не меняются.');
  }
  function renderRoute(){
    const {p,route}=ctx;
    const {entries,valid}=route,d=p.d;
    const a=entries.find(x=>x.level===choice)??entries[0];
    if(choice!==null&&choice!==a?.level){choice=null;mode=''}
    text('siRoadTitle',d>0?'Путь к цели вверх':'Путь к цели вниз');
    text('siRoadStats',valid?'До цели '+pct((p.target-p.price)*100/p.price):'Проверь цену цели');
    hide('siRoadPlot',!valid);
    text('siRoadStart',(p.current?'Сейчас ':'Снимок ')+money(p.price));
    text('siRoadEnd',valid?'Цель '+money(p.target):'');
    $('siRoadDots').innerHTML=entries.filter(x=>x.obstacle).map(x=>
      '<i class="'+(a===x?'chosen':'')+'" style="left:'+width(100*(x.level-p.price)/(p.target-p.price))+'"></i>').join('');
    const list=$('siRoadLevels');
    const html=entries.map((x,j)=>{
      const tag=x.here?'На уровне':x.atGoal?'На цели':x.ahead?'Через '+pct(x.gap):'Позади · '+pct(x.gap);
      return '<button type="button" data-row="'+j+'" aria-pressed="'+(x===a)+'">'+
        '<b>'+money(x.level)+'</b><span>'+description(x,d)+'</span><span>'+tag+'</span></button>';
    }).join('');
    if(list.innerHTML!==html){
      const focused=document.activeElement,idx=focused?.getAttribute?.('data-row');
      list.innerHTML=html;
      if(idx!=null&&list.children?.[idx])list.children[idx].focus({preventScroll:true});
    }
    const note=[];
    if(!route.now.hours)note.push('Не хватает двух последних закрытых часов.');
    else if(!route.now.zones)note.push('Для зоны 1 ч нужна более длинная история.');
    if(!route.before.hours)note.push('Для момента входа часовые уровни недоступны.');
    else if(!route.before.zones)note.push('Зона на момент входа недоступна.');
    if(!entries.length&&route.now.hours)note.push('Среди проверенных уровней нет подходящих. Это не гарантирует свободный путь.');
    text('siRoadNote',note.join(' '));hide('siRoadNote',!note.length);
    hide('siTouchLog',!a);
    if(!a){abort();return}
    const r=a.r;
    text('siTouchTitle',money(a.level)+' · '+react(r));
    text('siTouchFrom','Отсчёт с '+when(a.known));
    let msg='';
    if(r){
      if(r.first!==null)msg='Первое касание в свече '+interval(r.first)+'. ';
      if(r.n>1)msg+='Повторных подходов · '+(r.n-1)+'. ';
      if(r.last&&r.last.t!==r.first)msg+='Последнее событие в свече '+interval(r.last.t)+'.';
      if(!r.bars.length)msg='С начала наблюдения ещё нет закрытых 15 мин.';
      else if(!msg)msg='Проверены закрытия по '+when(r.end)+'.';
    }else msg='Нельзя установить последовательность касаний.';
    text('siTouchFacts',msg);
    const windows=R.windows(p,a);
    const select=$('siMinuteSelect');
    if(!windows.some(w=>w.kind===mode))mode='';
    const options=windows.map(w=>'<option value="'+w.kind+'">'+
      ({closed:'Последняя свеча',event:'У уровня',live:'Текущая свеча'}[w.kind])+' · '+when(w.start)+'</option>').join('');
    if(select.innerHTML!==options)select.innerHTML=options;
    if(windows.length)select.value=mode||windows[0].kind;
    select.hidden=!windows.length;
    minutes();
  }
  $('siRoadLevels').onclick=e=>{
    const i=e.target.closest('button')?.getAttribute('data-row');
    if(!ctx||i==null||!ctx.route.entries[i])return;
    choice=ctx.route.entries[i].level;mode='';renderRoute();
  };
  function minuteMessage(msg,retry=false){
    hide('siMinuteRetry',!retry);text('siMinuteText',msg);
    $('siMinuteStrip').innerHTML='';hide('siMinuteStrip',true);
  }
  function drawMinutes(bars,w,a,d){
    const data=SituationMinute.read({...w,level:a.level,d,bars});
    if(!data){
      minuteMessage('Минутные данные расходятся со свечой 15 мин. Сравнение скрыто.');
      return;
    }
    const {count,beyond,confirmed,passed,firstAt,pierce,touch}=data;
    const label='Минутных закрытий за уровнем — '+beyond+' из '+count+'. ';
    let result=confirmed===null?'Свеча 15 мин ещё открыта.':
      confirmed?'Закрытие 15 мин подтвердило проход.':
      beyond?'К закрытию 15 мин проход не сохранился.':
      pierce?'Был прокол без закрытия за уровнем.':touch?'Было только касание.':'Прохода не было.';
    if(confirmed===null&&!beyond&&pierce)result='Прокол без закрытия за уровнем. '+result;
    if(confirmed===null&&beyond&&!passed)result='По последнему закрытию проход не удержался. '+result;
    if(firstAt)result+=' Первое закрытие за уровнем в '+clock(firstAt)+'.';
    minuteMessage(label+result);
    hide('siMinuteStrip',false);
    $('siMinuteStrip').innerHTML=Array.from({length:15},(_,j)=>{
      const b=bars[j];
      return b?'<i class="'+(d*(b.c-a.level)>0?'beyond':'inside')+'" title="'+clock(b.t+M)+' · '+money(b.c)+'"></i>':'<i></i>';
    }).join('');
  }
  function minutes(){
    if(!ctx||view!=='Route'||document.hidden){abort();return}
    const {p,route,key,symbol}=ctx;
    const a=route.entries.find(x=>x.level===choice)??route.entries[0];
    const windows=R.windows(p,a);
    const w=windows.find(x=>x.kind===mode)??windows[0];
    if(!w){
      abort();minuteMessage(a?.r?'Ждём первую полную минуту.':'Нет непрерывной истории 15 мин.');return;
    }
    const id=[symbol,w.start,w.end].join('/');
    if(request&&request.id!==id)abort();
    if(cache.has(id)){drawMinutes(cache.get(id),w,a,p.d);return}
    if(request)return;
    const until=Math.max(rateUntil,retryAfter);
    if(Date.now()<until){minuteMessage('Запросы минутных свечей на паузе до '+clock(until,true)+'.',true);return}
    minuteMessage('Проверяем закрытые минуты Binance Spot…');
    const req=request={id,controller:new AbortController()};
    SituationMinute.load({symbol,start:w.start,end:w.end,hosts,signal:req.controller.signal}).then(bars=>{
      if(req!==request||key!==ctx?.key)return;
      request=null;
      if(cache.size>=12)cache.delete(cache.keys().next().value);
      cache.set(id,bars);
      minutes();
    }).catch(err=>{
      if(req!==request)return;
      request=null;
      retryAfter=err?.retryAt||Date.now()+15000;
      minuteMessage('Нет проверенных минутных свечей. Повторить можно после '+clock(retryAfter,true)+'.',true);
    });
  }
  function renderDrawer(){
    if(view==='Route')renderRoute();
    if(view==='Goals')renderGoals();
  }
  function show({key,p,pct:percent,tick,hourly,quarters,older,one,motion,symbol,guardBeyond}){
    if(ctx&&ctx.key!==key){clear();$('siGoalBasis').value='overview'}
    const route=R.inspect({p,tick,hourly,quarters});
    if(!route){clear();return}
    ctx={key,p,route,tick,goals:R.goals(p,percent,tick),older,one,motion,symbol,guardBeyond};
    overview(ctx);renderDrawer();hide('siBrief',false);
  }
  return {show,clear};
}
