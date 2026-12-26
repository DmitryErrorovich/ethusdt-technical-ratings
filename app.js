// SPDX-License-Identifier: MPL-2.0
'use strict';
const $=id=>document.getElementById(id), canvas=$('chart'),ctx=canvas.getContext('2d');
const frames={'15m':'15 мин','1h':'1 час','4h':'4 часа'},keys=Object.keys(frames);
const buy='#54dfb6',sell='#ff8694',exitColor='#fdcc77',line='#26344a',dim='#a0b0c8',accent='#aaa3ff';
const entryColor='#83b9ff';
const fmt=(x,n=2)=>Number.isFinite(x)?x.toLocaleString('ru-RU',{maximumFractionDigits:n,minimumFractionDigits:n}):'—';
const signed=(x,n=3)=>(x>0?'+':'')+fmt(x,n);
const clock=(t,sec=false)=>new Date(t).toLocaleTimeString('ru-RU',sec?{}:{hour:'2-digit',minute:'2-digit'});
const day=t=>new Date(t).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'});
const when=t=>day(t)+' '+clock(t);
const side=d=>d>0?'Лонг':d<0?'Шорт':'Вне позиции';
const cls=d=>d>0?'buy':d<0?'sell':'flat';
const label=x=>!Number.isFinite(x)?'Нет рейтинга':x>.5?'Сильная покупка':x>.1?'Покупка':x<-.5?'Сильная продажа':x<-.1?'Продажа':'Нейтрально';
function save(k,v){try{localStorage.setItem('eth3_'+k,JSON.stringify(v))}catch{}}
function read(k){try{return JSON.parse(localStorage.getItem('eth3_'+k))}catch{return null}}
let pin=SignalLink.parse(location.hash,TR.intervals),recenter=!!pin;
let tf=keys.includes(read('tf'))?read('tf'):'15m';
function makeMarket(symbol,prefix){
  const state=Object.fromEntries(keys.map(k=>[k,{size:innerWidth<640?45:122,offset:0}]));
  const stored=read(prefix+'group');
  const group=['All','MAs','Oscillators'].includes(stored)?stored:'All';
  const tick=Number(read(prefix+'tick'))||.01;
  return {symbol,prefix,state,group,tick,meta:false,series:{},model:{},errors:{},lastUpdate:0,loading:false};
}
const eth=makeMarket('ETHUSDT',''),btc=makeMarket('BTCUSDT','btc_');
if(pin){tf=pin.tf;eth.group=pin.group}
let market=eth,hover=null,drag=null,geom=null,timer,rateUntil=0;
const local=location.origin==='http://127.0.0.1:8765';
const hosted=document.documentElement?.dataset.cloud;
const hosts=local?['']:['https://data-api.binance.vision','https://api.binance.com'];
let host=0;
async function query(endpoint,params={}){
  for(let attempt=0;attempt<hosts.length;attempt++){
    const index=(host+attempt)%hosts.length;
    const control=new AbortController(),timeout=setTimeout(()=>control.abort(),13000);
    try{
      const res=await fetch(hosts[index]+'/api/v3/'+endpoint+'?'+new URLSearchParams(params),{
        signal:control.signal,credentials:'omit',cache:'no-store'});
      if(!res.ok){
        if([429,418].includes(res.status))rateUntil=Date.now()+1000*(Number(res.headers.get('Retry-After'))||300);
        throw Error('Binance вернула HTTP '+res.status+'.');
      }
      const data=await res.json();
      host=index;
      return data;
    } catch(e) {
      if(!(e instanceof TypeError||e.name==='AbortError'))throw e;
      if(attempt===hosts.length-1)throw Error("Нет связи с Binance.");
    } finally { clearTimeout(timeout) }
  }
}
function setSeries(market,k,ds){
  const {series,model,state}=market;
  // Both the Vercel worker and the hosted chart use the most recent 3000 bars.
  if(hosted&&ds.b.length>3000)ds.b=ds.b.slice(-3000);
  const old=series[k],v=state[k];
  if(old&&v.offset>0) v.offset+=(ds.b.at(-1).t-old.b.at(-1).t)/TR.intervals[k];
  series[k]=ds;
  model[k]=TR.analyze(ds,market.group,market.tick);
}
let monitorGroup=null, tgLabel='', tgColor='flat';
function badge(){
  const text=$('telegram');
  text.textContent='Telegram · '+(tgLabel||'настроить');
  text.className=tgColor;
  if(hosted){
    text.textContent='Telegram · '+(hosted==='off'?'настроить':'Vercel · '+hosted);
    text.title='Настройки опубликованной версии. Доставка подтверждается в Telegram.';
  }
  const botGroup=monitorGroup||(hosted!=='off'?hosted:null);
  if(botGroup&&botGroup!==eth.group) {
    text.textContent+=' · другая группа';
    text.className='exit';
  }
}
$('telegram').onclick=()=>{
  $('tgGuide').open=true;
  $('tgGuide').scrollIntoView({block:'center'});
};
// While monitoring, render exactly the server's history, not a separately
// seeded sample. The editable chart filter never reconfigures the bot.
async function shared(force){
  const res=await fetch('/monitor',{cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(!res.ok&&res.status!==404)throw Error('Нет ответа от монитора.');
  const m=res.ok?await res.json():null;
  monitorGroup=m?.group||null;
  if(!m){tgLabel='выключен';tgColor='flat';return false}
  if(m.tick)eth.tick=m.tick;
  const errors=eth.errors=m.errors;
  let ready=0;
  for(const k of keys){
    const ds=m.series[k],prev=eth.series[k];
    if(!ds||errors[k])continue;
    if(Date.now()-ds.received>75000){
      errors[k]='Монитор давно не обновлял котировки.';continue;
    }
    if(force||prev?.cached||ds.received!==prev?.received){
      setSeries(eth,k,ds);
      if(force||!prev||prev.cached||ds.b.at(-1).t!==prev.b.at(-1).t)save(k,ds);
    }
    ready++;
  }
  if(ready)eth.lastUpdate=Date.now();
  const name={All:'все',MAs:'средние',Oscillators:'осцилляторы'}[monitorGroup];
  tgColor=m.sendError||Object.keys(errors).length?'exit':ready===3?'buy':'flat';
  tgLabel=m.sendError?'ошибка доставки':ready+' из 3 · '+name;
  $('telegram').title=m.sendError||'Активные интервалы и группа индикаторов бота';
  return true;
}
async function refresh(force=false){
  clearTimeout(timer);
  // Capture the pair once. Late responses can only update their own history.
  const target=market;
  if(target.loading)return;
  if(Date.now()<rateUntil){timer=setTimeout(refresh,Math.min(180000,rateUntil-Date.now()+100));return;}
  if(document.hidden&&!force)return;
  target.loading=true;
  $('refresh').disabled=true;
  try{
    if(target===eth&&local&&await shared(force))return;
    if(!target.meta){
      const {symbol}=target;
      const data=await query('exchangeInfo',{symbol});
      const value=+data.symbols?.find(s=>s.symbol===symbol)?.filters.find(f=>f.filterType==='PRICE_FILTER')?.tickSize;
      if(!(value>0)||!Number.isFinite(value))throw Error('Не удалось получить шаг цены '+symbol+'.');
      target.tick=value;target.meta=true;save(target.prefix+'tick',value);
    }
    const now=+(await query('time')).serverTime;
    if(!(now>0))throw Error("Не удалось получить время Binance.");
    // Reuse candle validation and pagination without changing the ETH worker.
    const quotes=(endpoint,args)=>query(endpoint,{...args,symbol:target.symbol});
    await Promise.all(keys.map(async k=>{
      try {
        const prev=target.series[k];
        const ds=await TR.sync(quotes,k,force&&target.errors[k]?null:prev,now);
        setSeries(target,k,ds);
        if(!prev||prev.b.at(-1).t!==ds.b.at(-1).t||!target.lastUpdate||force)save(target.prefix+k,ds);
        delete target.errors[k];
        target.lastUpdate=Date.now();
        if(market===target)render();
      }catch(e){target.errors[k]=e.message;}
    }));
  }catch(e){
    for(const k of keys)target.errors[k]=e.message;
    if(local&&target===eth){tgLabel='нет связи';tgColor='exit'}
  }
  finally{
    target.loading=false;
    if(market===target){
      render();
      if(!document.hidden)timer=setTimeout(refresh,target===eth&&monitorGroup?5000:Object.keys(target.errors).length?60000:15000);
    }
  }
}
// Browsers can restore old select values without a change event.
function syncSelectors(){
  if($('pair').value!==market.symbol)$('pair').value=market.symbol;
  if($('group').value!==market.group)$('group').value=market.group;
}
window.addEventListener('pageshow',syncSelectors);
function status(){
  syncSelectors();
  touchPanel.update();
  if(market===eth)badge();
  $('refresh').disabled=market.loading;
  const {series,errors,lastUpdate}=market;
  const ds=series[tf],conn=$('connection'),failed=keys.filter(k=>errors[k]);
  const current=!!ds && !errors[tf] && lastUpdate && Date.now()-lastUpdate<45000 && !ds.cached;
  conn.className='conn '+(current?'buy':ds||failed.length?'exit':'flat');
  conn.textContent=current?'Обновлено '+clock(ds.updated,true):ds?'Снимок '+when(ds.updated):failed.length?'Нет свежих данных':'Подключение…';
  $('error').hidden=!failed.length;
  if(failed.length){
    const message=errors[failed[0]];
    $('error').textContent=failed.map(k=>frames[k]).join(' / ')+' · '+message+
      ' История этих интервалов не обновлена. '+
      (Date.now()<rateUntil?'Повторная попытка после паузы Binance.':
      'Нажми ↻ для повторной загрузки.'+(!hosted&&!local&&message==='Нет связи с Binance.'?' Если браузер блокирует запросы, запусти node start.cjs из архива.':''));
  }
  $('cover').hidden=!!ds;
  $('cover').textContent=errors[tf]?'Нет сохранённых свечей. Для первой загрузки нужен доступ к Binance.':'Загружаю свечи Binance…';
}
for(const key of keys){
  const button=document.createElement('button');
  button.className='frame';
  button.id=key;
  button.onclick=()=>{if(key!==tf)clearPin();tf=key;if(market===eth)save('tf',key);hover=null;drag=null;render()};
  $('frames').append(button);
}
let typesEnabled=false, comparison=null;
let levelsEnabled=false,levelCache=null;
let trendEnabled=false,trendCache=null;
function describeChannel(reading){
  if(reading.breakout)return reading.side>0?'Пробой вверх':'Пробой вниз';
  if(reading.side)return reading.side>0?'Цена выше канала':'Цена ниже канала';
  if(reading.returned)return 'Возврат в канал';
  if(reading.wickUp&&reading.wickDown)return 'Прокол обеих границ тенями · закрытие внутри';
  if(reading.wickUp||reading.wickDown)return (reading.wickUp?'Прокол верхней границы':'Прокол нижней границы')+' тенью · закрытие внутри';
  return 'Закрытие внутри канала';
}
$('trend').onclick=()=>{
  trendEnabled=!trendEnabled;
  $('trend').setAttribute('aria-pressed',String(trendEnabled));
  draw();
};
let figuresEnabled=false,figureCache=null;
$('figureKind').onchange=draw;
$('figures').onclick=()=>{
  figuresEnabled=!figuresEnabled;
  $('figures').setAttribute('aria-pressed',String(figuresEnabled));
  draw();
};
$('levels').onclick=()=>{
  levelsEnabled=!levelsEnabled;
  $('levels').setAttribute('aria-pressed',String(levelsEnabled));
  draw();
};
// The hosted overlay reads the current chart. Never feed structure back into TR.
const structure=hosted && typeof RatingsStructure!=='undefined' ? RatingsStructure.create(draw) : null;
const lab=createRiskPanel();
const review=createReview(()=>touchPanel.update());
const touchPanel=createTouchPanel(review.archiveSeries,review.getArchive,review.planEdited);
const pctText=p=>p==null?'—':signed(p,2)+'%';
function compareEntries(){
  comparison=null;
  if(!typesEnabled)return;
  const m=market.model[tf];
  $('statsRows').innerHTML='';
  $('sampleNote').textContent='';
  if(!m){$('statsPeriod').textContent='Нет свечей для сравнения';return}
  comparison=EntryStats.compare(m,Number($('statsSide').value)||0);
  const date=t=>new Date(t).toLocaleDateString('ru-RU');
  const since=m.b[EntryStats.warmup];
  const range=since?date(since.t)+' – '+date(m.b.at(-1).t):'Недостаточно истории';
  const name={All:'Все индикаторы',MAs:'Скользящие средние',Oscillators:'Осцилляторы'}[market.group];
  $('statsPeriod').textContent=frames[tf]+' · '+name+' · '+range;
  const small=n=>n>0&&n<30;
  const result=p=>'<td class="'+cls(p)+'">'+pctText(p)+'</td>';
  $('statsRows').innerHTML=[1,2,3,0].map(id=>{
    const {n,wins,share,mean,median}=comparison.stats[id];
    const badge=id?'<span class="typeNo">'+id+'</span>':'';
    return '<tr><th scope="row">'+badge+EntryStats.names[id]+'</th><td>'+
      (n?fmt(share,1)+'%':'—')+' <small'+(small(n)?' class="exit"':'')+'>'+
      (n?wins+' из '+n+(small(n)?' *':''):'0 сделок')+'</small></td>'+result(mean)+result(median)+'</tr>';
  }).join('');
  $('sampleNote').textContent=!comparison.stats[0].n?'Нет подтверждённых сделок для сравнения.':
    comparison.stats.some(s=>small(s.n))?'* Мало данных (меньше 30 сделок).':'';
}
$('types').onclick=()=>{
  typesEnabled=!typesEnabled;
  $('types').setAttribute('aria-expanded',String(typesEnabled));
  $('comparison').hidden=!typesEnabled;
  hover=null;compareEntries();draw();
};
$('statsSide').onchange=()=>{compareEntries();draw()};
function render(){
  status();
  compareEntries();
  review.update();
  lab.update();
  structure?.setPair(market.symbol);
  const {model,errors,group}=market;
  for(const k of keys){
    const el=$(k);
    el.setAttribute('aria-pressed',k===tf);
    const m=model[k],s=m?.scores.at(-1),x=s?.[group]??NaN;
    const color=cls(Math.abs(x)>.1?x:0),width=Math.abs(x||0)*50;
    el.innerHTML='<div class="line"><b>'+frames[k]+'</b><span class="score '+color+'">'+signed(x)+'</span></div>'+
      '<div class="meter"><i style="left:25%"></i><i style="left:50%"></i><i style="left:75%"></i>'+
      '<em class="'+color+'" style="left:'+(x<0?50-width:50)+'%;width:'+width+'%"></em></div>'+
      '<div class="line"><span class="'+color+'">'+(s?label(x):errors[k]?'Нет данных':'Загрузка…')+'</span><small>'+
      (s?(errors[k]||m.cached?'Архив · ':'')+when(s.t+TR.intervals[k]):'—')+'</small></div>';
  }
  const m=model[tf];
  $('symbol').textContent=market.symbol+' · '+frames[tf];
  $('price').textContent=fmt(m?.b.at(-1).c);
  const ref=model['15m'];
  const pc=ref&&m&&Math.abs(m.updated-ref.updated)<30000?ref.b.at(-97)?.c:null;
  const change=pc?100*(m.b.at(-1).c/pc-1):NaN;
  $('change').className=cls(change);
  $('change').textContent=pc?signed(change,2)+'% · 24 ч':'';
  if(!m){
    for(const id of ['info','event','status','note'])$(id).textContent='';
    draw();return;
  }
  const row=m.rows.at(-1),pos=m.pos;
  const flag=m.live?'На текущей свече':'На закрытии';
  $('status').innerHTML='<div class="strip"><span class="hint">'+flag+'</span><strong class="'+cls(row.d)+'">'+side(row.d)+'</strong>'+
    (pos?' <span>Вход '+fmt(row.open)+'</span><span>'+(row.active?'Трейлинг ':'Стоп ')+fmt(row.stop)+'</span>'+
      (!row.active?'<small>Активация '+fmt(row.activation)+'</small>':''):
      row.order?'<span>На открытии → '+side(row.order)+'</span>':'')+'</div>';
  const tr=m.trades.at(-1);
  $('event').textContent=tr?'Последний выход · '+tr.why+' · '+when(m.b[tr.end].t)+
    (m.live&&tr.end===m.b.length-1&&tr.why!=='Разворот'?' · предварительно':''):'';
  $('note').textContent='Время '+Intl.DateTimeFormat().resolvedOptions().timeZone+
    ' · Рейтинг по закрытым свечам · На текущей свече выход предварительный · Перетащи график для просмотра истории.';
  draw();
}
function clearPin(){
  if(!pin)return;
  pin=null;
  try{window.history.replaceState(null,'',location.pathname+location.search)}catch{}
}
function focusIndex(m,v){
  $('signalBox').hidden=!pin;
  if(!pin)return -1;
  const kind=pin.kind;
  const prefix=SignalLink.titles[kind]+' · '+when(pin.t);
  const i=m?(pin.t-m.b[0].t)/TR.intervals[tf]:-1;
  if(!m||m.b[i]?.t!==pin.t){
    $('signalBack').hidden=true;
    const loading=!m||pin.t>m.b.at(-1).t;
    $('signalTitle').textContent=prefix+(loading?' · ожидаем свечу':' · свеча вне доступной истории');
    return -1;
  }
  const row=m.rows[i],why={stop:'Стоп',trail:'Трейлинг'}[kind];
  const price=why?row.exits.find(ex=>ex.why===why)?.close:
    row.entry===(kind==='long'?1:-1)?ReviewData.entryPrice(m,i):null;
  const detail=kind==='bar'?'':price!=null?' · '+fmt(price)+' USDT':' · отметки нет в текущем расчёте';
  $('signalTitle').textContent=prefix+detail;
  if(recenter){
    v.offset=m.b.length-1-i-Math.floor(v.size/2);
    recenter=false;
  }
  return i;
}
// Only the displayed, still active triangle at the chart's closed-bar cutoff.
function trianglePhase(shape,bars,k,tick){
  if(!Array.isArray(bars)||!shape?.upper||!shape.lower||shape.breakIndex!==null||shape.direction!==0||
      !Number.isInteger(k)||k<0||k>=bars.length||!Number.isFinite(tick)||tick<=0||
      !Number.isInteger(shape.confirmed)||shape.confirmed>k)return '';
  const {upper,lower}=shape,a=Math.min(upper.i,lower.i),step=TR.intervals['15m'];
  if(![upper,lower].every(q=>Number.isInteger(q.i)&&q.i>=0&&q.i<shape.confirmed&&
      Number.isFinite(q.price)&&q.price>0&&Number.isFinite(q.slope))||
      upper.i===lower.i||upper.slope>=lower.slope)return '';
  for(let i=a;i<=k;i++){
    const v=bars[i];
    if(!v||!Number.isSafeInteger(v.t)||v.t%step||(i>a&&v.t!==bars[i-1].t+step)||
        ![v.o,v.h,v.l,v.c].every(x=>Number.isFinite(x)&&x>0)||
        v.l>Math.min(v.o,v.c)||v.h<Math.max(v.o,v.c))return '';
  }
  const hi=Triangles.value(upper,k),lo=Triangles.value(lower,k),p=bars[k].c;
  const start=Triangles.value(upper,a)-Triangles.value(lower,a),width=hi-lo;
  if(![start,width,hi,lo].every(Number.isFinite)||lo<=0||width<=2*tick||
      start<=width||p<lo||p>hi)return '';
  const percent=x=>x>0&&100*x/p<.0005?'<0,001%':fmt(100*x/p,3)+'%';
  const phase=100*(1-width/start);
  return 'Путь к расчётной вершине '+(phase>=99.95?'>99,9':fmt(phase,1))+'% · ширина '+percent(width)+
    ' · до верха '+percent(hi-p)+' · до низа '+percent(p-lo);
}

function draw(){
  const m=market.model[tf],v=market.state[tf],W=canvas.clientWidth,H=canvas.clientHeight,ratio=devicePixelRatio||1;
  if(canvas.width!==Math.round(W*ratio)||canvas.height!==Math.round(H*ratio)){
    canvas.width=Math.round(W*ratio);canvas.height=Math.round(H*ratio);
  }
  const g=ctx;
  g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,W,H);
  $('hover').hidden=true;
  const focus=focusIndex(m,v);
  $('trendInfo').hidden=!trendEnabled||!m;
  $('levelInfo').hidden=!levelsEnabled||!m;
  $('figureInfo').hidden=!figuresEnabled||!m;
  $('figureControls').hidden=!figuresEnabled||!m;
  if(!m||!W){structure?.present(null);geom=null;return;}
  const b=m.b,last=b.length-1,left=11,right=W-79,top=10,bottom=H-91,vb=H-32;
  const count=Math.min(v.size,b.length);
  v.offset=Math.min(b.length-count,Math.max(0,Math.round(v.offset)));
  const end=last-v.offset, start=end-count+1, dx=(right-left)/(count+3);
  const x=i=>left+(i-start+.5)*dx;
  const pinned=focus>=start&&focus<=end;
  $('signalBack').hidden=focus<0||pinned;
  let zones=[];
  const selected=review.index>=0?review.index:focus;
  const atEntry=selected>=0&&selected<=end;
  const cutoff=atEntry?selected-1:Math.min(end,last-Number(!!m.live));
  let shape=null;
  if(figuresEnabled){
    if(figureCache?.model!==m||figureCache.cutoff!==cutoff){
      figureCache={model:m,cutoff,patterns:Triangles.detect(b,cutoff,market.tick)};
    }
    const patterns=figureCache.patterns,kind=$('figureKind').value||'auto';
    const available=Object.keys(patterns).filter(key=>patterns[key]);
    const newest=available.sort((a,b)=>(patterns[b].breakIndex??patterns[b].confirmed)-
      (patterns[a].breakIndex??patterns[a].confirmed))[0];
    const shown=kind==='auto'?newest:kind;
    shape=patterns[shown];
    const asOf=atEntry?'На открытии '+when(b[selected].t):'По закрытым свечам';
    const status=shape?.breakIndex!=null?
      'пробой '+(shape.direction>0?'вверх':'вниз')+' · свеча '+when(b[shape.breakIndex].t):'формируется';
    const title=shown==='triangle'&&shape?shape.name+' треугольник':shape?.name;
    const other=available.filter(key=>key!==shown).map(key=>key==='triangle'?'Треугольник':patterns[key].name);
    const phase=shown==='triangle'&&market===eth&&tf==='15m'&&!market.errors[tf]&&!m.cached
      ?trianglePhase(shape,b,cutoff,market.tick):'';
    $('figureInfo').textContent=asOf+' · '+(shape?title+' · '+status:
      kind==='auto'?'Фигуры не обнаружены':'Нет фигуры выбранного типа')+
      (other.length?' · Также доступно: '+other.join(', '):'')+(phase?'\n'+phase:'');
  }
  if(levelsEnabled){
    const reference=atEntry?b[selected].o:b[end].c;
    if(levelCache?.model!==m||levelCache.cutoff!==cutoff||levelCache.reference!==reference){
      levelCache={model:m,cutoff,reference,zones:priceZones(b,cutoff,reference,market.tick)};
    }
    zones=levelCache.zones;
    const anchor=atEntry?'На открытии '+when(b[selected].t):'На '+when(b[end].t);
    const labels=zones.map(z=>(z.side==='support'?'Поддержка':'Сопротивление')+' '+
      fmt(z.low)+(z.high>z.low?'–'+fmt(z.high):''));
    $('levelInfo').textContent=anchor+' · '+(labels.join(' · ')||'Нет подтверждённых зон');
  }
  let min=Infinity,max=-Infinity,vmax=1;
  for(let i=start;i<=end;i++){
    min=Math.min(min,b[i].l);max=Math.max(max,b[i].h);vmax=Math.max(vmax,b[i].v);
    const s=m.rows[i].stop;
    if(Number.isFinite(s)){min=Math.min(min,s);max=Math.max(max,s);}
  }
  const plan=review.zones;
  const showPlan=plan&&plan.start<=end&&(plan.end==null||plan.end-Number(plan.exitAtOpen)>=start);
  if(showPlan){
    for(const level of [plan.open,plan.target,plan.stop,plan.activation]){
      if(Number.isFinite(level)){min=Math.min(min,level);max=Math.max(max,level)}
    }
  }
  const guard=structure?.present({
    m,tf,step:TR.intervals[tf],quarter:market.model['15m'],
    failed:!!(market.errors[tf]||market.errors['15m']),
    history:end!==last||!!pin||(review.index>=0&&review.index!==m.pos?.start)
  });
  const study=end===last?touchPanel.plan:null;
  const span=max-min||min*.01;
  if(study){
    const floor=min-span,ceil=max+span;
    for(const level of [study.target,study.stop]){
      if(level>=floor&&level<=ceil){min=Math.min(min,level);max=Math.max(max,level)}
    }
  }
  // Keep the chart legible if the higher-timeframe guard is far outside the viewport.
  if(guard&&guard.price>=min-span*.6&&guard.price<=max+span*.6){
    min=Math.min(min,guard.price);max=Math.max(max,guard.price);
  }
  const pad=(max-min||min*.01)*.135;
  for(const z of zones){min=Math.min(min,z.low);max=Math.max(max,z.high)}
  let trendSegment=null;
  if(trendEnabled){
    if(trendCache?.bars!==b||trendCache.live!==m.live){
      const fit=fitChartTrend(b,m.live);
      trendCache={bars:b,live:m.live,fit};
      if(fit){
        const daily=fit.slope*86400000/TR.intervals[tf];
        const direction=fit.slope===0?'Горизонтальный':fit.slope>0?'Восходящий':'Нисходящий';
        const date=i=>new Date(b[i].t).toLocaleDateString('ru-RU');
        trendCache.caption=direction+' канал · '+signed(daily,2)+' USDT/день · '+
          date(0)+' – '+date(fit.count-1)+' · закрытых свечей '+fit.count+
          ' · Границы ±2σ · □ первое закрытие за границей. Исторические отметки пересчитываются по всему периоду.';
      }
    }
    const fit=trendCache.fit;
    $('trendCaption').textContent=fit?trendCache.caption:
      'Для тренда нужны две закрытые свечи.';
    $('trendReading').textContent='';
    if(fit){
      const from=fit.intercept+fit.slope*start,to=fit.intercept+fit.slope*end;
      trendSegment={from,to,fit};
      min=Math.min(min,from-fit.halfWidth,to-fit.halfWidth);
      max=Math.max(max,from+fit.halfWidth,to+fit.halfWidth);
    }
  }
  max+=pad;min-=pad;
  const y=p=>top+(max-p)*(bottom-top)/(max-min);
  function stroke(a,b,c,d,color,dash=[],width=1){
    g.beginPath();g.setLineDash(dash);g.lineWidth=width;g.moveTo(a,b);g.lineTo(c,d);g.strokeStyle=color;g.stroke();g.setLineDash([]);
  }
  function text(s,x,y,color=dim,size=12,align='left',bold=false){
    g.font=(bold?'bold ':'')+size+'px -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif';
    g.textAlign=align;g.textBaseline='middle';g.fillStyle=color;g.fillText(s,x,y);
  }
  function priceTag(p,yp,color,at=right+2){
    g.fillStyle=color;g.fillRect(at,yp-10,W-right-3,20);
    text(fmt(p),at+37,yp,'#101827',12,'center',true);
  }
  const aim=(max-min)/Math.max(4,Math.floor((bottom-top)/51)),mag=10**Math.floor(Math.log10(aim));
  const step=Math.max(.01,[1,2,2.5,5,10].find(n=>n*mag>=aim)*mag);
  for(let t=Math.ceil(min/step)*step;t<=max;t+=step){
    stroke(left,y(t),right,y(t),line);text(fmt(t),right+8,y(t));
  }
  const gap=Math.max(1,Math.ceil((W<600?98:122)/dx));
  for(let i=end-Math.ceil(39/dx);i>=start+Math.ceil(34/dx);i-=gap){
    stroke(x(i),top,x(i),vb,'#1e2a3c');
    if(!pinned || Math.abs(x(i)-Math.max(left+44,Math.min(x(focus),right-44)))>88)
      text(when(b[i].t),x(i),H-15,dim,11,'center');
  }
  stroke(right,0,right,vb,line);stroke(left,vb,right,vb,line);
  text('Объём',right+8,vb-21,dim,11);
  if(trendSegment){
    const {from,to,fit:{halfWidth}}=trendSegment;
    const x0=x(start),x1=x(end);
    g.beginPath();g.moveTo(x0,y(from+halfWidth));g.lineTo(x1,y(to+halfWidth));
    g.lineTo(x1,y(to-halfWidth));g.lineTo(x0,y(from-halfWidth));g.closePath();
    g.fillStyle='#f4cf670e';g.fill();
    for(const delta of [-halfWidth,halfWidth]){
      stroke(x0,y(from+delta),x1,y(to+delta),'#e3bf65',[],1.5);
    }
    stroke(x0,y(from),x1,y(to),'#f4cf67',[6,4]);
  }
  for(const z of zones){
    const color=z.side==='support'?buy:sell,begin=Math.max(left,x(z.confirmed)+dx/2);
    const center=(y(z.high)+y(z.low))/2,height=Math.max(3,y(z.low)-y(z.high));
    g.fillStyle=color+'30';
    g.fillRect(begin,center-height/2,right-begin,height);
    stroke(begin,center,right,center,color+'ad',[2,3]);
  }
  if(showPlan){
    const from=Math.max(left,x(plan.start)-dx/2);
    const to=plan.end==null?right:Math.min(right,x(plan.end)+(plan.exitAtOpen?-dx/2:dx/2));
    const entryY=y(plan.open);
    function band(level,color){
      if(!Number.isFinite(level))return;
      const edge=y(level);
      g.fillStyle=color+'27';
      g.fillRect(from,Math.min(entryY,edge),to-from,Math.abs(edge-entryY));
      stroke(from,edge,to,edge,color,[],1.5);
    }
    band(plan.target,buy);
    band(plan.stop,sell);
    stroke(from,entryY,to,entryY,entryColor,[],1.5);
    if(Number.isFinite(plan.activation)){
      const activationY=y(plan.activation);
      stroke(from,activationY,to,activationY,exitColor,[6,4],1.6);
    }
  }
  if(pinned){
    const u=x(focus),width=Math.max(8,dx);
    g.fillStyle=exitColor+'30';g.fillRect(u-width/2,top,width,vb-top);
    stroke(u,top,u,vb,exitColor,[2,4]);
    const mid=Math.max(left+44,Math.min(u,right-44));
    g.fillStyle=exitColor;g.fillRect(mid-44,H-27,88,23);
    text(when(pin.t),mid,H-15,'#151c26',11,'center',true);
  }
  if(guard)structure.line(g,guard,{left,right,top,bottom,dx,x,y,start,begin:b[start].t,step:TR.intervals[tf]});
  const body=Math.max(1,Math.min(dx*.74,32));
  for(let i=start;i<=end;i++){
    const bar=b[i],u=x(i),col=bar.o<=bar.c?buy:sell;
    stroke(u,y(bar.h),u,y(bar.l),col);
    const t=Math.min(y(bar.o),y(bar.c)),ht=Math.max(1,Math.abs(y(bar.o)-y(bar.c)));
    g.fillStyle=col;g.fillRect(u-body/2,t,body,ht);
    if(i===last&&m.live&&body>3&&ht>3){
      g.fillStyle='#151f30';g.fillRect(u-body/2+1,t+1,body-2,ht-2);
    }
    const height=Math.max(1,44*bar.v/vmax);
    g.fillStyle=col+'62';g.fillRect(u-body/2,vb-height,body,height);
  }
  if(trendSegment){
    const fit=trendSegment.fit;
    for(let i=start;i<=end&&i<fit.count;i++){
      if(trendChannelAt(fit,b,i).breakout){
        const u=x(i),cy=y(b[i].c);
        g.strokeStyle='#f4cf67';g.lineWidth=2;g.strokeRect(u-3.5,cy-3.5,7,7);
      }
    }
  }
  // A single path preserves dashes even on small bars.
  g.beginPath();
  let connected=false;
  for(let i=start;i<=end;i++){
    const row=m.rows[i],s=row.stop;
    if(!Number.isFinite(s)){connected=false;continue}
    if(connected&&!row.entry)g.lineTo(x(i),y(s));else g.moveTo(x(i),y(s));
    g.lineTo(x(i+1),y(s));connected=true;
  }
  g.setLineDash([5,3]);g.lineWidth=1.6;g.strokeStyle=accent;g.stroke();g.setLineDash([]);
  if(end===last){
    const z=b[last],col=z.c>=z.o?buy:sell;
    stroke(left,y(z.c),right,y(z.c),col+'9e',[3,4]);
    priceTag(z.c,y(z.c),col);
  }
  function marker(coords,color){
    g.beginPath();g.moveTo(...coords[0]);for(const point of coords.slice(1))g.lineTo(...point);
    g.closePath();g.strokeStyle='#0b1019';g.lineWidth=3;g.stroke();g.fillStyle=color;g.fill();
  }
  if(shape){
    const finish=shape.breakIndex??cutoff,color='#6fc5ff';
    g.save();g.beginPath();g.rect(left,top,right-left,bottom-top);g.clip();
    if(shape.points){
      shape.points.forEach((point,j)=>{
        const prev=shape.points[j-1];
        if(prev)stroke(x(prev.i),y(prev.price),x(point.i),y(point.price),color,[],1.6);
        if(j%2===0)text(shape.labels[j/2],x(point.i),y(point.price)+(point.high?-9:9),color,10,'center',true);
      });
    }
    for(const boundary of shape.neck?[shape.neck]:[shape.upper,shape.lower]){
      const begin=Math.max(boundary.i,start);
      if(begin<finish)stroke(x(begin),y(Triangles.value(boundary,begin)),x(finish),
        y(Triangles.value(boundary,finish)),color,shape.neck?[5,3]:[],1.6);
    }
    if(shape.breakIndex!==null&&finish>=start){
      const cy=y(b[finish].c);
      g.beginPath();g.arc(x(finish),cy,5,0,2*Math.PI);g.strokeStyle=color;g.lineWidth=2;g.stroke();
    }
    g.restore();
  }
  const sz=Math.min(7,Math.max(4,dx));
  const hit=hover&&!drag&&hover.x>=0&&hover.x<=right&&hover.y<vb;
  const entries=[];
  for(let k=start;k<=end;k++){
    if(!m.rows[k].entry)continue;
    const price=ReviewData.entryPrice(m,k),level=y(price);
    // A reversal can share the fill price. A re-entry can follow an exit one candle earlier.
    const nearLevel=ex=>Math.abs(y(ex.close)-level)<2*sz+2;
    const inset=m.rows[k].exits.some(nearLevel)?Math.max(sz+2,body/2):body/2;
    const previousExit=k>start&&dx<inset+2*sz+3&&m.rows[k-1].exits.some(nearLevel);
    const edge=previousExit&&x(k)+inset+sz+2<=right?1:-1;
    const tip=Math.max(sz+2,x(k)+edge*inset),base=tip+edge*(sz+1);
    entries.push({i:k,price,tip,base,x:(tip+base)/2,y:level});
  }
  const pointed=hit&&entries.find(p=>Math.abs(hover.x-p.x)<=(sz+3)/2&&Math.abs(hover.y-p.y)<=sz);
  let i=pinned?focus:end;
  if(hit)i=pointed?.i??Math.min(end,start+Math.max(0,Math.floor((hover.x-left)/dx)));
  const active=hit&&m.rows[i].entry?i:selected;
  const guide=active>=0?entries.find(p=>p.i===active):entries.at(-1);
  if(guide){
    // Keep the exact price level even when the last-price or cursor tag occupies the axis.
    const crowded=(end===last&&Math.abs(y(b[last].c)-guide.y)<21)||
      (hit&&Math.abs(hover.y-guide.y)<21);
    const at=crowded?(guide.x>(left+right)/2?left:right-78):right+2;
    stroke(x(guide.i),guide.y,at<guide.x?at+76:at,guide.y,entryColor,[4,3],1.4);
    priceTag(guide.price,guide.y,entryColor,at);
  }
  if(guard)structure.tag(g,guard,{right,top,bottom,y,occupied:[
    y(b[last].c),guide?.y,hit?hover.y:undefined
  ]});
  const targets=review.index>=0?[]:null;
  let lastTypeX=-Infinity;
  for(let i=start;i<=end;i++){
    const e=m.rows[i].entry, u=x(i);
    if(e){
      const tip=e===1?y(b[i].l)+5:y(b[i].h)-5;
      const head=tip+sz*1.25*e,tail=tip+sz*2.7*e,shaft=sz*.4;
      if(targets){
        const cy=(tip+tail)/2;
        targets.push({i,x:u,y:cy});
        if(i===review.index){
          g.beginPath();g.arc(u,cy,sz+5,0,2*Math.PI);
          g.strokeStyle=accent;g.lineWidth=2;g.stroke();
        }
      }
      marker([[u,tip],[u+sz,head],[u+shaft,head],[u+shaft,tail],
        [u-shaft,tail],[u-shaft,head],[u-sz,head]],e===1?buy:sell);
      const item=comparison?.entries.get(i);
      if(item&&u-lastTypeX>=18){
        const cy=Math.max(9,tail+e*10);
        g.beginPath();g.arc(u,cy,8,0,2*Math.PI);g.fillStyle='#32385b';g.fill();
        text(String(item.type),u,cy,'#e2deff',11,'center',true);
        lastTypeX=u;
      }
    }
    for(const ex of m.rows[i].exits){
      const y0=y(ex.close);
      marker([[u,y0-sz],[u+sz,y0],[u,y0+sz],[u-sz,y0]],exitColor);
    }
  }
  for(const p of entries){
    marker([[p.tip,p.y],[p.base,p.y-sz*.85],[p.base,p.y+sz*.85]],entryColor);
    if(targets)targets.push({i:p.i,x:p.x,y:p.y});
  }
  if(study){
    for(const [name,level,color] of [['Цель',study.target,buy],['Стоп',study.stop,sell]]){
      if(level<min||level>max)continue;
      const yy=y(level),from=Math.max(left,right-150);
      stroke(from,yy,right,yy,color,[5,3],1.5);
      text(name+' '+fmt(level),from,Math.max(top+6,yy+(name==='Цель'?-8:8)),color,11,'left',true);
    }
  }
  geom={left,dx,start,end,count,right,targets};
  const bar=b[i],row=m.rows[i],score=m.scores[i];
  const live=i===last&&m.live;
  if(trendSegment){
    const fit=trendSegment.fit,j=Math.min(i,fit.count-1),reading=trendChannelAt(fit,b,j);
    // Chart timestamps label candle opens. Show the instant the close was known.
    const closedAt=when(b[j].t+TR.intervals[tf]);
    $('trendReading').textContent=describeChannel(reading)+' · закрытие '+closedAt+' · границы '+
      fmt(reading.lower)+' – '+fmt(reading.upper)+' USDT'+(live?' · текущая свеча ещё открыта':'');
  }
  const tag=live?(m.cached||market.errors[tf]?'Не закрыта на момент снимка':'Текущая свеча'):'Рейтинг '+signed(row.signal);
  $('info').innerHTML='<span>'+when(bar.t)+'</span>'+
    ['Откр.','Макс.','Мин.','Закр.'].map((s,j)=>'<span>'+((live&&j===3)?'Цена':s)+' '+fmt(bar['ohlc'[j]])+'</span>').join('')+
    '<span class="'+(live?'exit':cls(TR.direction(row.signal)))+'">'+tag+'</span>';
  if(hit){
    stroke(x(i),0,x(i),vb,'#8092ad',[3,4]);
    if(hover.y>top&&hover.y<bottom){
      stroke(left,hover.y,right,hover.y,'#8092ad',[3,4]);
      priceTag(max-(max-min)*(hover.y-top)/(bottom-top),hover.y,'#bccae0');
    }
    const lines=[];
    if(market===btc)lines.push('Объём '+fmt(bar.v,3)+' BTC');
    if(score)lines.push('Средние '+signed(score.MAs)+' · Осц. '+signed(score.Oscillators));
    if(row.entry)lines.push('Вход · '+side(row.entry)+' · '+fmt(ReviewData.entryPrice(m,i)));
    const item=comparison?.entries.get(i);
    if(item){
      lines.push(item.type+' · '+EntryStats.names[item.type]);
      lines.push(item.result!=null?'Результат сделки '+pctText(item.result):
        item.pending?'Выход ещё не подтверждён':'Сделка открыта');
      if(i<EntryStats.warmup)lines.push('Первые 200 свечей · вне таблицы');
    }
    for(const e of row.exits)lines.push(e.why+' · '+fmt(e.close)+(live&&e.why!=='Разворот'?' (предв.)':''));
    if(row.d)lines.push(side(row.d)+' · '+(row.active?'Трейлинг ':'Стоп ')+fmt(row.stop));
    if(row.order)lines.push('Следующее открытие → '+side(row.order));
    if(!lines.length)lines.push('Свеча ещё формируется');
    const tip=$('hover');tip.innerHTML=lines.join('<br>');tip.hidden=false;
    tip.style.left=Math.max(4,Math.min(W-tip.offsetWidth-4,x(i)<W/2?x(i)+16:x(i)-tip.offsetWidth-16))+'px';
    tip.style.top=(hover.y<H/2?H-tip.offsetHeight-38:13)+'px';
  }
}
function zoom(scale,fraction=1){
  if(!geom)return;
  const v=market.state[tf],old=geom.count;
  v.size=Math.min(market.model[tf].b.length,Math.max(18,Math.min(650,Math.round(old*scale))));
  v.offset+=Math.round((old-v.size)*(1-fraction));
  draw();
}
$('more').onclick=()=>zoom(.8);$('less').onclick=()=>zoom(1.25);
$('signalBack').onclick=()=>{hover=null;recenter=true;draw()};
$('signalClose').onclick=()=>{clearPin();review.update();draw()};
$('last').onclick=()=>{clearPin();hover=null;market.state[tf].offset=0;review.update();draw()};
canvas.ondblclick=$('last').onclick;
canvas.addEventListener('wheel',e=>{
  if(!geom)return;
  e.preventDefault();
  if(Math.abs(e.deltaX)>Math.abs(e.deltaY)){
    market.state[tf].offset-=Math.sign(e.deltaX)*Math.ceil(Math.abs(e.deltaX)/geom.dx);draw();
  }else zoom(e.deltaY>0?1.08:1/1.08,Math.max(0,Math.min(1,(e.offsetX-geom.left)/(geom.count*geom.dx))));
},{passive:false});
canvas.onpointerdown=e=>{
  if(!geom)return;
  canvas.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,offset:market.state[tf].offset};canvas.style.cursor='grabbing';
};
let scheduled=0;
canvas.onpointermove=e=>{
  hover={x:e.offsetX,y:e.offsetY};
  if(drag&&geom){
    if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)>5)drag.moved=true;
    if(!geom.targets||drag.moved)market.state[tf].offset=drag.offset+Math.round((e.clientX-drag.x)/geom.dx);
  }
  if(!scheduled)scheduled=requestAnimationFrame(()=>{scheduled=0;draw()});
};
canvas.onpointerup=e=>{
  const tap=drag&&!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<=5;
  drag=null;canvas.style.cursor='crosshair';hover={x:e.offsetX,y:e.offsetY};
  if(tap&&geom?.targets){
    let nearest,limit=e.pointerType==='touch'?23:16;
    for(const t of geom.targets){
      const distance=Math.hypot(t.x-e.offsetX,t.y-e.offsetY);
      if(distance<limit){nearest=t.i;limit=distance}
    }
    if(nearest!=null){review.select(nearest,false);return}
  }
  draw();
};
canvas.onpointercancel=()=>{drag=null;hover=null;canvas.style.cursor='crosshair';draw()};
canvas.onpointerleave=e=>{if(!drag&&e.pointerType==='mouse'){hover=null;draw()}};
window.addEventListener('resize',draw);
window.addEventListener('hashchange',()=>{
  pin=SignalLink.parse(location.hash,TR.intervals);
  hover=null;drag=null;
  if(pin){
    tf=pin.tf;recenter=true;
    if(eth.group!==pin.group){
      eth.group=pin.group;
      $('group').value=eth.group;
      for(const k of keys)if(eth.series[k])setSeries(eth,k,eth.series[k]);
    }
  }
  if(pin&&market!==eth)switchMarket(eth);
  else render();
});
$('refresh').onclick=()=>refresh(true);
$('group').onchange=()=>{
  clearPin();market.group=$('group').value;save(market.prefix+'group',market.group);
  for(const k of keys)if(market.series[k])setSeries(market,k,market.series[k]);
  render();
};
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden){status();if(!market.loading)refresh();}
  else {
    clearTimeout(timer);
    for(const k of keys)if(market.series[k])save(market.prefix+k,market.series[k]);
  }
});
window.addEventListener('online',()=>refresh());
window.addEventListener('offline',()=>{keys.forEach(k=>market.errors[k]='Нет сети.');render()});
function switchMarket(next){
  if(next===btc)clearPin();
  market=next;
  hover=null;drag=null;
  $('viewer').className=market===btc?'bitcoin':'';
  document.title=market===btc?'BTC / USDT · Technical Ratings':'ETH / USDT · Technical Ratings';
  canvas.setAttribute('aria-label','Свечи '+market.symbol+', входы и выходы стратегии');
  for(const k of keys){
    if(market.series[k])continue;
    try{
      const ds=read(market.prefix+k);
      if(ds&&TR.validate(ds.b).step===TR.intervals[k])setSeries(market,k,{...ds,cached:true});
    }catch{}
  }
  render();refresh();
}
$('pair').onchange=()=>switchMarket($('pair').value===btc.symbol?btc:eth);
switchMarket(eth);
setInterval(()=>{if(!document.hidden)status()},8000);
