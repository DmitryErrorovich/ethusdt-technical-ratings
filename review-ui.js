// SPDX-License-Identifier: MPL-2.0
'use strict';
// Optional chart inspector. The only chart state it writes is the viewport
// when the user explicitly asks to navigate to a trade.
function createReview(onArchiveReady){
  let enabled=false,selection=null,indices=[],index=-1,scope='';
  const sources={},archives={};
  const dailyCache=new WeakMap();
  const labels=['Все','Совпадает','Нейтрально','Против','С рейтингом'];
  const groupName={All:'Общий рейтинг',MAs:'Средние',Oscillators:'Осцилляторы'};
  const date=t=>new Date(t).toLocaleDateString('ru-RU');
  const stamp=t=>date(t)+' '+clock(t);
  const targetInput=$('reviewTargetPct'),targetValues={};
  let targetFrame=null;
  const situation=createSituation({archiveSeries,getArchive,dailySources});
  const tabs=['reviewOverview','reviewSituation','reviewAfter','reviewAlignment','reviewDeals'];
  let activeTab='reviewOverview',zonesEnabled=false,zones=null;
  let targetNow=null,requestedBars=null,afterKey='';
  function parsePercent(raw){
    const text=typeof raw==='string'?raw.trim():'';
    if(!/^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(text))return NaN;
    const value=Number(text.replace(',','.'));
    return Number.isFinite(value)&&value>0?value:NaN;
  }
  function syncTargetInput(){
    if(targetFrame===tf)return;
    const saved=targetValues[tf]??read('targetPct_'+tf);
    targetInput.value=Number.isFinite(parsePercent(saved))?saved:String(ReviewData.defaultTarget(TR.intervals[tf]));
    targetFrame=tf;
  }
  function archiveSeries(symbol,interval,request=true){
    if(!hosted&&!local)return {short:true};
    const key=symbol+'/'+interval,cache=archives[key]??={models:{}};
    if(!request||cache.series||cache.loading||Date.now()<cache.retry)return cache;
    cache.loading=true;
    const url=(hosted?'/api/history':'/history')+'?'+new URLSearchParams({symbol,interval});
    fetch(url,{cache:'default',signal:AbortSignal.timeout(65000)}).then(async response=>{
      const payload=await response.json();
      if(!response.ok)throw Error(payload.error||'Архив недоступен.');
      const b=payload.b.map(x=>({t:+x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5]}));
      const checked=TR.validate(b),step=TR.intervals[interval];
      if(checked.irregular||checked.step!==step)throw Error('В архиве пропущены свечи.');
      cache.series={b:checked.b,live:!!payload.live,updated:+payload.updated};
      cache.models={};
      cache.error='';
    }).catch(error=>{
      cache.error=error.message;
      cache.retry=Date.now()+60000;
    }).finally(()=>{
      cache.loading=false;
      if(enabled)update();
      onArchiveReady();
    });
    return cache;
  }

  function getArchive(){
    const cache=archiveSeries(market.symbol,tf);
    if(cache.series&&!cache.models[market.group]){
      cache.models[market.group]=TR.analyze(cache.series,market.group,market.tick);
      delete cache.contextScores;
    }
    return cache;
  }

  function archivedRatings(cache){
    if(!cache.series)return null;
    const model=Object.values(cache.models)[0];
    if(model)return model;
    if(!cache.contextScores){
      const {b,live}=cache.series;
      const scores=TR.ratings(live?b.slice(0,-1):b).map(({t,All,MAs,Oscillators})=>({t,All,MAs,Oscillators}));
      cache.contextScores={b,live,scores};
    }
    return cache.contextScores;
  }

  // Load just the necessary BTC interval when inspecting ETH. This cache
  // is private to the panel: it never replaces either chart's model.
  function getSource(key,m){
    const cache=sources[key]??={retry:0};
    const chart=btc.model[key],step=TR.intervals[key];
    if(chart&&(!cache.data||chart.updated>cache.data.updated))cache.data=chart;
    const latest=m.updated-m.updated%step-step;
    if(cache.data?.scores.at(-1)?.t>=latest){
      cache.error='';return cache;
    }
    if(cache.loading||m.cached||document.hidden||Date.now()<Math.max(rateUntil,cache.retry))return cache;
    cache.loading=true;
    const quotes=(endpoint,args)=>{
      if(!enabled||market!==eth)throw Error('Разбор закрыт');
      return query(endpoint,{...args,symbol:btc.symbol});
    };
    TR.sync(quotes,key,cache.data,m.updated).then(ds=>{
      if(hosted&&ds.b.length>3000)ds.b=ds.b.slice(-3000);
      const closed=ds.live?ds.b.slice(0,-1):ds.b;
      cache.data={...ds,scores:TR.ratings(closed)};
      cache.error='';
      // Avoid a request loop if the exchange is late at the hour boundary.
      cache.retry=Date.now()+15000;
    }).catch(e=>{
      cache.error=e.message;
      cache.retry=Date.now()+(enabled&&market===eth?60000:0);
    }).finally(()=>{
      cache.loading=false;
      if(enabled&&market===eth)update();
    });
    return cache;
  }
  function summary(s){
    if(!s.n)return 'Нет похожих закрытых сделок';
    return 'В плюсе '+s.wins+' из '+s.n+' · среднее '+pctText(s.mean)+
      (s.n<30?' · мало данных':'');
  }
  function duration(ms){
    const mins=ms/60000;
    const days=Math.floor(mins/1440),hours=Math.floor(mins%1440/60),rest=mins%60;
    return [days&&days+' д',hours&&hours+' ч',rest&&rest.toLocaleString('ru-RU')+' мин'].filter(Boolean).join(' ')||'0 мин';
  }
  function showRate(prefix,result){
    const {n,hits,ambiguous,low,high}=result;
    $(prefix+'Rate').textContent=n?fmt(low,1)+(ambiguous?'–'+fmt(high,1):'')+'%':'—';
    $(prefix+'Count').textContent=n?'Подтверждено '+hits+' из '+n+
      (ambiguous?' · спорных '+ambiguous:'')+(n<30?' · мало данных':''):'Нет подходящих сделок';
  }
  function showAfter(m){
    const barMs=TR.intervals[tf];
    const source=archives[market.symbol+'/'+tf]?.models[market.group]??m;
    const result=ReviewData.afterEntry(m,index,source,barMs,targetNow.pct,requestedBars);
    if(!result){$('afterPanel').hidden=true;return}
    const {n,max,status,similar,sameAge}=result;
    const slider=$('afterSlider');
    slider.hidden=max<2;
    slider.max=String(Math.max(1,max));
    slider.value=String(Math.max(1,n));
    slider.setAttribute('aria-valuetext',duration(n*barMs));
    $('afterReset').hidden=requestedBars==null||max<2;
    const terminal={
      waiting:'Расчёт появится после закрытия первой свечи.',
      hit:'Цель уже достигнута к этому моменту.',
      closedHit:'Цена достигла цели до выхода.',
      closedMiss:'Цена не достигла цели до выхода.',
      uncertain:'Цель и выход на одной свече. Порядок событий неизвестен.'
    };
    $('afterAge').textContent=status==='waiting'?'Свеча входа':status==='open'||status==='hit'?
      'Через '+duration(n*barMs)+' · свечей '+n:'Сделка закрыта';
    $('afterSample').hidden=status!=='open';
    if(status!=='open'){
      $('afterState').textContent=terminal[status]+(max>1&&n>1?' Перемести ползунок влево, чтобы посмотреть более ранний момент.':'');
      return;
    }
    $('afterState').textContent='На закрытии '+stamp(result.at)+' · движение по сделке '+pctText(result.move)+
      ' · максимум против позиции '+fmt(Math.abs(result.worst),2)+'%'+
      (m.live&&n===max?' · текущая свеча не учтена':'');
    showRate('afterSimilar',similar);
    showRate('afterAll',sameAge);
    $('afterBasis').textContent='В сравнении только сделки, которые к этому моменту оставались открытыми и ещё не достигли цели. '+
      'У похожих сделок движение от входа и максимум против позиции отличаются от выбранных значений не более чем на '+fmt(result.tolerance,1)+' п. п.'+
      (sameAge.ambiguous?' Верхняя граница включает спорные касания.':'')+
      ' Показана историческая частота.';
  }
  function dailySources(){
    const archive=archives[market.symbol+'/4h']?.series;
    return [archive,market.series['4h']].filter(Boolean).flatMap(source=>{
      if(!dailyCache.has(source))dailyCache.set(source,ReviewData.dailyRatingSeries(source));
      return dailyCache.get(source);
    });
  }
  function alignmentRate(target){
    return target?.n?fmt(target.low,1)+(target.ambiguous?'–'+fmt(target.high,1):'')+'%':'—';
  }
  function showDailyAlignment(daily,target,d){
    const {reading,groups,missing}=daily;
    $('dailySymbol').textContent=market.symbol.replace('USDT','')+' · 1 день';
    const label=reading?(reading.direction===1?'▲ Лонг':reading.direction===-1?'▼ Шорт':'● Нейтрально'):'Нет данных';
    $('dailyReading').className=cls(reading?.direction??0);
    $('dailyReading').textContent=label+(reading?' · '+signed(reading.value):'');
    $('dailyClose').textContent=reading?'Закрытие '+new Date(reading.closeTime).toISOString().slice(0,10)+' 00:00 UTC':
      'Для оценки нужны 200 полных дней до входа.';
    $('dailyTable').hidden=!groups;
    if(!groups){
      $('dailyRows').innerHTML='';
      $('dailyCoverage').textContent='Разбивка появится, когда известны направления основных интервалов выбранного входа.';
      return;
    }
    const labels={aligned:'Совпадал со входом',neutral:'Нейтрально',opposed:'Против входа'};
    const current=reading?(reading.direction===0?'neutral':reading.direction===d?'aligned':'opposed'):null;
    $('dailyRows').innerHTML=Object.entries(groups).map(([key,row])=>
      '<tr'+(key===current?' class="currentType"':'')+'><th scope="row">'+labels[key]+'</th>'+
      '<td>'+row.hits+' из '+row.n+(row.ambiguous?' · спорных '+row.ambiguous:'')+'</td>'+
      '<td>'+alignmentRate(row)+'</td></tr>').join('');
    $('dailyCoverage').textContent='Дневной рейтинг известен для '+(target.n-missing)+' из '+target.n+
      ' подходящих сделок.'+(missing?' Без дневного рейтинга — '+missing+'.':'')+
      (Object.values(groups).some(row=>row.n>0&&row.n<30)?' В группах меньше 30 сделок выборка мала.':'')+
      (Object.values(groups).some(row=>row.ambiguous)?' Верхняя граница включает спорные касания.':'');
  }
  function showAlignment(m){
    const step=TR.intervals[tf],time=m.b[index].t;
    const base=archives[market.symbol+'/'+tf],archived=base?.models[market.group];
    const archiveEnd=archived&&archived.b.at(-1).t+(archived.live?0:step);
    const history=archived&&archiveEnd>=time?archived:m;
    const columns=keys.map(frame=>({pair:market,frame,group:market.group,primary:frame===tf}));
    if(market===eth)columns.push({pair:btc,frame:'1h',group:'All'});
    let loading=Object.values(archives).some(c=>c.loading),failed=!!base?.error,peerLoading=false;
    for(const col of columns){
      col.step=TR.intervals[col.frame];
      if(col.primary)continue;
      // Fetch additional archives one at a time and only while this panel is visible.
      const cache=archiveSeries(col.pair.symbol,col.frame,!loading);
      loading||=!!cache.loading;
      failed||=!!cache.error;
      const archive=archivedRatings(cache);
      let chart=col.pair.model[col.frame];
      if(col.pair!==market){
        const peer=archive&&archive.scores.at(-1)?.t>=time-time%col.step-col.step?
          sources[col.frame]:getSource(col.frame,m);
        chart=peer?.data??chart;
        peerLoading=!!peer?.loading;
      }
      col.sources=[archive,chart];
    }
    const {readings,eligible,covered,first,last,target,daily}=ReviewData.alignment(m,index,history,columns,step,targetNow.pct,
      {sources:dailySources(),group:market.group});
    $('alignRows').innerHTML=columns.map(({pair,frame},j)=>{
      const r=readings[j],d=r?.direction;
      const label=r?(d===1?'▲ Лонг':d===-1?'▼ Шорт':'● Нейтрально'):'Нет данных';
      return '<tr><th scope="row">'+pair.symbol.replace('USDT','')+' · '+frames[frame]+'</th>'+
        '<td class="'+cls(d??0)+'">'+label+'</td><td>'+(r?signed(r.value):'—')+'</td></tr>';
    }).join('');
    $('alignTitle').textContent='Цель '+String(targetNow.pct).replace('.',',')+'% до выхода';
    $('alignRate').textContent=alignmentRate(target);
    $('alignCount').textContent=target?'Подходящих сделок '+target.n+
      (target.n?' · достигли цели '+target.hits+' из '+target.n+
        (target.ambiguous?' · спорных '+target.ambiguous:'')+(target.n<30?' · мало данных':''):''):
      'Для выбранного входа пока нет полного набора рейтингов.';
    $('alignCoverage').textContent='Полный набор рейтингов у '+covered+' из '+eligible+' прошлых '+
      (m.rows[index].entry>0?'лонгов':'шортов')+' до этого входа. '+
      (covered?'Доступные входы с '+date(first)+' по '+date(last)+'. ':'')+
      (history===m?'История графика. ':'Расширенная история. ')+
      (loading?'Загружаются архивы.':peerLoading?'Загружается история BTC.':failed?'Часть архивов недоступна. Учтены доступные свечи.':
        archived&&archiveEnd<time?'Архив ещё не охватывает дату входа.':'');
    $('alignRule').textContent='На момент входа · '+stamp(time)+'. Последняя закрытая свеча каждого интервала. '+
      'Выше +0,1 — лонг, ниже −0,1 — шорт, между ними — нейтрально. '+
      (market===eth?'Для ETH используется выбранная группа, для BTC — общий рейтинг.':'Используется выбранная группа рейтинга.')+
      ' Учитывается точное совпадение всех направлений.';
    showDailyAlignment(daily,target,m.rows[index].entry);
  }
  function showExtras(){
    const m=market.model[tf];
    const available=enabled&&index>=0&&targetNow&&m;
    $('reviewZones').hidden=!enabled||index<0;
    $('reviewZones').disabled=!available&&!zonesEnabled;
    zones=available&&zonesEnabled?ReviewData.entryZones(m,index,targetNow.price,market.tick):null;
    $('tradeLevels').hidden=!zones;
    if(zones){
      $('zoneEntry').textContent='Вход '+fmt(zones.open);
      $('zoneTarget').textContent='Цель '+fmt(zones.target);
      $('zoneStop').textContent='Стоп '+fmt(zones.stop);
      $('zoneActivation').textContent='Активация трейлинга '+fmt(zones.activation);
      $('zoneNote').textContent=zones.stop==null?'Недостаточно свечей для ATR.':'В USDT · фиолетовая линия показывает изменение стопа.';
    }
    $('afterPanel').hidden=!available||activeTab!=='reviewAfter';
    if(!$('afterPanel').hidden)showAfter(m);
    $('alignPanel').hidden=!available||activeTab!=='reviewAlignment';
    if(!$('alignPanel').hidden)showAlignment(m);
    if(enabled&&index>=0&&m&&activeTab==='reviewSituation')situation.show(m,index,targetNow);
    else situation.hide();
  }
  function showTarget({target,d},archive){
    targetNow=target;
    showExtras();
    $('reviewTargetResults').hidden=!target;
    targetInput.setAttribute('aria-invalid',String(!target));
    if(!target){
      $('reviewTargetPrice').textContent='';
      const pct=parsePercent(targetInput.value);
      $('reviewTargetError').textContent=!Number.isFinite(pct)?'Введи процент больше нуля, например 1,5.':
        d<0&&pct>100?'Для шорта укажи снижение до 100%.':'Для расчёта укажи меньший процент.';
      return;
    }
    $('reviewTargetError').textContent='';
    const {price,n,hits,ambiguous,medianFrom,medianTo}=target;
    $('reviewTargetPrice').textContent='Цена цели ≈ '+fmt(price)+' USDT';
    showRate('reviewTarget',target);
    if(!n)$('reviewTargetCount').textContent='Пока нет завершённых сделок для сравнения';
    $('reviewTargetTime').textContent=hits?duration(medianFrom)+(medianFrom===medianTo?'':' – '+duration(medianTo)):'—';
    $('reviewTargetTimeNote').textContent=hits?'По подтверждённым касаниям, с точностью свечи':'Нет подтверждённых касаний';
    const sideName=d>0?'лонги':'шорты';
    $('reviewSource').textContent=archive?.models?.[market.group]?'Расширенная история':
      archive?.loading?'История графика · загружается архив':
      archive?.error?'История графика · архив недоступен':'История графика';
    $('reviewTargetBasis').textContent=market.symbol+' · '+frames[tf]+' · '+groupName[market.group]+
      ' · все прошлые '+sideName+', закрытые до этого входа.'+
      (ambiguous?' Диапазон учитывает свечи, где порядок касания и выхода неизвестен.':'')+
      (archive?.models?.[market.group]?
        ' Расширенная история '+(target.sourceFirst==null?'без подходящих сделок':
          date(target.sourceFirst)+' – '+date(target.sourceLast))+'.':
       archive?.loading?' Пока показана история графика. Расширенная история загружается…':
       archive?.error?' Показана история графика. '+archive.error:
       archive?.short?' Показана загруженная история графика.':'');
  }
  function history(data,withPeer){
    const {groups,category,first,last,d}=data;
    const uncovered=groups[0].n-groups[4].n;
    $('reviewSide').textContent=market.symbol+' · '+(d>0?'лонги':'шорты')+' · '+frames[tf];
    $('reviewDates').textContent=first==null?'Нет сделок за период':date(first)+' – '+date(last);
    $('reviewBasis').textContent=withPeer?'Рейтинг BTC':'Тип входа';
    const names=withPeer?labels:EntryStats.names;
    const order=withPeer&&uncovered?[1,2,3,4,0]:[1,2,3,0];
    const result=x=>'<td class="'+cls(x)+'">'+pctText(x)+'</td>';
    $('reviewRows').innerHTML=order.map(id=>{
      const {n,wins,share,mean,median}=groups[id];
      const few=n>0&&n<30;
      return '<tr'+(id===category?' class="currentType"':'')+'><th scope="row">'+names[id]+
        '</th><td>'+(n?fmt(share,1)+'%':'—')+' <small'+(few?' class="exit"':'')+'>'+
        (n?wins+' из '+n+(few?' *':''):'0 сделок')+'</small></td>'+result(mean)+result(median)+'</tr>';
    }).join('');
    $('reviewCoverage').textContent=withPeer&&uncovered?
      'Без рейтинга BTC · '+uncovered+' из '+groups[0].n+'. Эти сделки входят только в строку «Все».':'';
  }
  function update(){
    if(!enabled)return;
    const m=market.model[tf],withPeer=market===eth;
    const id=[market.symbol,tf,market.group,pin?.t,pin?.kind].join('/');
    if(scope!==id){scope=id;selection=null}
    indices=[];
    m?.rows.forEach((row,i)=>{if(row.entry)indices.push(i)});
    if(!indices.length){
      index=-1;
      targetNow=null;showExtras();
      $('reviewBody').hidden=true;
      $('reviewTitle').textContent=m?'В загруженной истории нет входов':'Ожидаем свечи';
      for(const field of ['reviewDirection','reviewFrame','reviewMeta'])$(field).textContent='';
      for(const el of ['reviewPrev','reviewFocus','reviewNext'])$(el).disabled=true;
      return;
    }
    $('reviewBody').hidden=false;
    // An explicit choice follows its timestamp when the history window rolls.
    // Without a selection, follow the latest entry or the Telegram link.
    index=indices.find(i=>m.b[i].t===selection);
    if(index==null&&pin){
      const k=(pin.t-m.b[0].t)/TR.intervals[tf],row=m.rows[k];
      const why={stop:'Стоп',trail:'Трейлинг'}[pin.kind];
      if(why)index=row?.exits.find(e=>e.why===why)?.start;
      else if(row?.entry&&pin.kind===(row.entry>0?'long':'short'))index=k;
    }
    const fallback=index==null&&(pin||selection!=null);
    if(index==null)index=indices.at(-1);
    const keyAtEntry=id+'/'+m.b[index].t;
    if(afterKey!==keyAtEntry){afterKey=keyAtEntry;requestedBars=null}
    $('reviewPrev').disabled=index===indices[0];
    $('reviewNext').disabled=index===indices.at(-1);
    $('reviewFocus').disabled=false;
    const key=tf==='4h'?'4h':'1h';
    const cache=withPeer?getSource(key,m):null;
    const period=$('reviewPeriod').value;
    syncTargetInput();
    const data=ReviewData.review(m,index,cache?.data,withPeer?TR.intervals[key]:0,period,TR.intervals[tf],parsePercent(targetInput.value));
    const archive=getArchive(),archiveModel=archive.models?.[market.group];
    if(archiveModel)data.target=ReviewData.targetFromArchive(archiveModel,m.b[index].t,data.d,
      ReviewData.entryPrice(m,index),TR.intervals[tf],parsePercent(targetInput.value));
    const {d,signal,score,type,peer,category,groups}=data;
    $('reviewDirection').textContent=side(d);
    $('reviewDirection').className=cls(d);
    $('reviewTitle').textContent=market.symbol.replace('USDT','/USDT');
    $('reviewFrame').textContent=frames[tf];
    $('reviewMeta').textContent=(fallback?'Показан последний вход · ':'')+stamp(m.b[index].t)+' · '+
      fmt(m.b[index].o)+' USDT · '+EntryStats.names[type];
    $('reviewRule').className=cls(d);
    $('reviewRule').textContent=groupName[market.group]+' '+signed(signal)+(d>0?' > +0,5':' < −0,5');
    const both=market.group==='All'&&Number.isFinite(score.MAs)&&Number.isFinite(score.Oscillators);
    $('reviewScores').textContent='Средние '+signed(score.MAs)+' · осцилляторы '+signed(score.Oscillators)+
      (both?' · вес по 50%':market.group==='All'?' · неполные данные':' · учтена только выбранная группа');
    const reason=['','До входа позиции не было.',
      'Повтор после '+(m.rows[index-1].exits.at(-1)?.why==='Стоп'?'стопа.':'трейлинга.'),
      'На открытии закрыта противоположная позиция.'][type];
    $('reviewReason').textContent='Свеча '+when(score.t)+' → '+clock(m.b[index].t)+'. '+reason+
      (index<EntryStats.warmup?' Первые 200 свечей · неполная история.':'');
    if(withPeer){
      $('reviewPeer').textContent='BTC · '+frames[key]+' · '+(peer?signed(peer.value)+' · '+labels[category]:
        cache.loading?'загрузка…':'нет данных');
      $('reviewTime').textContent=peer?'Общий рейтинг · '+label(peer.value)+' · закрытие '+stamp(peer.closeTime):
        cache.loading?'Загружаю закрытые свечи BTC.':cache.error||'Нет нужной закрытой свечи или 200 свечей для расчёта.';
    }else{
      $('reviewPeer').textContent='Прошлые входы · '+EntryStats.names[type];
      $('reviewTime').textContent='Тот же тип и направление на BTC · '+frames[tf];
    }
    const range=period==='recent'?'Поздняя половина · ':period==='early'?'Ранняя половина · ':'До входа · ';
    $('reviewSample').textContent=category?range+summary(groups[category]):'Без рейтинга BTC группа не определена.';
    showTarget(data,archive);
    history(data,withPeer);
  }
  function select(i,center){
    const m=market.model[tf];
    if(!enabled||!m?.rows[i]?.entry)return;
    selection=m.b[i].t;
    if(center){
      const v=market.state[tf];
      v.offset=m.b.length-1-i-Math.floor(v.size/2);
    }
    hover=null;update();draw();
  }
  $('review').onclick=()=>{
    enabled=!enabled;
    $('review').setAttribute('aria-expanded',String(enabled));
    $('reviewPanel').hidden=!enabled;
    selection=null;index=-1;hover=null;
    if(!enabled){targetNow=null;requestedBars=null;showExtras()}
    update();draw();
  };
  $('reviewZones').onclick=()=>{
    zonesEnabled=!zonesEnabled;
    $('reviewZones').setAttribute('aria-pressed',String(zonesEnabled));
    showExtras();
    if(zones&&geom&&(index<geom.start||index>geom.end))select(index,true);
    else draw();
  };
  function activateTab(id){
    if(id===activeTab)return;
    activeTab=id;
    for(const tab of tabs){
      const button=$(tab),selected=tab===id;
      button.setAttribute('aria-selected',String(selected));
      button.tabIndex=selected?0:-1;
      $(button.getAttribute('aria-controls')).hidden=!selected;
    }
    $('reviewTargetControls').hidden=id==='reviewDeals'||id==='reviewSituation';
    showExtras();
  }
  for(const [i,tab] of tabs.entries()){
    $(tab).onclick=()=>activateTab(tab);
    $(tab).onkeydown=e=>{
      const next={ArrowLeft:(i+tabs.length-1)%tabs.length,ArrowRight:(i+1)%tabs.length,
        Home:0,End:tabs.length-1}[e.key];
      if(next==null||e.altKey||e.ctrlKey||e.metaKey)return;
      e.preventDefault();
      activateTab(tabs[next]);$(tabs[next]).focus();
    };
  }
  $('afterSlider').oninput=()=>{
    requestedBars=Number($('afterSlider').value);
    showAfter(market.model[tf]);
  };
  $('afterReset').onclick=()=>{requestedBars=null;showAfter(market.model[tf])};
  $('reviewPeriod').onchange=update;
  targetInput.oninput=()=>{
    const m=market.model[tf];
    if(!enabled||index<0||!m)return;
    const pct=parsePercent(targetInput.value),archive=getArchive(),archiveModel=archive.models?.[market.group];
    const target=archiveModel?ReviewData.targetFromArchive(archiveModel,m.b[index].t,m.rows[index].entry,
      ReviewData.entryPrice(m,index),TR.intervals[tf],pct):
      ReviewData.targetForEntry(m,index,TR.intervals[tf],pct);
    showTarget({target,d:m.rows[index].entry},archive);
    if(zonesEnabled)draw();
    if(target){
      targetValues[tf]=targetInput.value.trim();
      save('targetPct_'+tf,targetValues[tf]);
    }
  };
  $('reviewPrev').onclick=()=>select(indices[indices.indexOf(index)-1],true);
  $('reviewNext').onclick=()=>select(indices[indices.indexOf(index)+1],true);
  $('reviewFocus').onclick=()=>select(index,true);
  return {archiveSeries,getArchive,update,select,planEdited:situation.planEdited,get index(){return index},get zones(){return zones}};
}
