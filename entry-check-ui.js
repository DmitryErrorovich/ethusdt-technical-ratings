// SPDX-License-Identifier: MPL-2.0
'use strict';
// A separate clock and immutable plan. No writes to the strategy, personal plan or journal.
function createEntryCheck(){
  const {Q,N,evaluate}=EntryCheck;
  const get=id=>document.getElementById('ea'+id);
  const text=(id,value)=>{get(id).textContent=value};
  const hide=(id,reason)=>{get(id).hidden=!!reason};
  const number=(x,n=2)=>x.toLocaleString('ru-RU',{minimumFractionDigits:n,maximumFractionDigits:n});
  const px=x=>number(x/100);
  const at=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  const date=t=>new Date(t).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'})+' '+at(t);
  const duration=ms=>{
    const m=Math.ceil(ms/60000);
    return [m>=60?Math.floor(m/60)+' ч':'',m%60?m%60+' мин':''].filter(Boolean).join(' ');
  };
  const label={tp:'цель',sl:'стоп'};
  const ratio=x=>x.goal<=0?'Нет плюса':x.rr<1&&x.rr>=.995?'< 1,00':number(x.rr)+' к 1';
  const event=x=>x.fair?(x.near?'есть 1 к 1, стоп близко':'есть 1 к 1'):'ниже 1 к 1';
  const button=get('Toggle'),trail=get('Trail');
  let active=false,point=null,key=null,full=false,selection=null,request=null,cache=null,timer,pending;
  // Keep the 15m plan independent of the optional detail and its network.
  let facts,renew;
  try {renew=globalThis.EntryRenew?.create(get,()=>point)} catch {}
  try {facts=globalThis.EntryFacts?.create(get,()=>load(true))} catch {}
  function clearFacts(){
    try {renew?.clear()} catch {}
    try {facts?.clear()} catch {}
  }
  const cells=Array.from({length:N-1},(_,index)=>{
    const node=document.createElement('button');
    node.type='button';
    node.onclick=()=>{if(cache&&!node.disabled){selection=index+1;show()}};
    trail.append(node);return node;
  });

  function paint(s,selected){
    const {t,d,step,C,tp,stop,limit,now,quote:x,end,returning:r,live,last}=s;
    const time=i=>at(t+i*Q);
    const open=step>0&&!end,remaining=t+N*Q-s.at;
    const asOf=live?'Котировка '+at(s.at):'Снимок '+time(step);
    text('Source',(full?'Отдельная история 6 ч · ':'')+(d>0?'Лонг':'Шорт')+' · сигнал Spot '+date(t)+' · ETHUSDT USD-M'+(end?'':' · '+asOf));
    hide('Metrics',!open);hide('Notice',true);hide('Center',!r);
    hide('Latest',!selected);hide('Net',!open);hide('Band',!open);
    const head=(mood,title,reason)=>{
      get('Summary').dataset.mood=mood;text('State',title);text('Why',reason);
    };
    text('Time',end?'':'Осталось '+duration(remaining)+' · до '+time(N));
    if(end){
      const what={sl:'Касание стопа',tp:'Цель достигнута',time:'Прошло 6 часов',unknown:'Обе границы за одну свечу'}[end.out];
      const when=end.how==='gap'?'на открытии '+time(end.i):
        end.how==='live'?'в текущей свече с '+time(end.i):
        end.how==='bar'?time(end.i)+'–'+time(end.i+1):time(N);
      head('end','Первый план завершён · '+what.toLowerCase(),when+'. '+
        (end.both?'Порядок касаний неизвестен. ':'')+'Уровни и проверки ниже относятся к первому плану.');
    }else if(!step){
      head('wait','Первая проверка в '+time(1),'Сигнал получен. Ждём открытия следующей свечи 15 мин. Цена в момент сигнала — '+px(C)+' USDT.');
    }else{
      const changed=x.fair!==now.fair;
      const diff=d*(x.p-limit);
      const lost=s.first!==null&&!x.fair;
      const title=x.fair?(x.near?'Есть 1 к 1, но стоп близко':
        (changed||s.regains?'Цена снова подходит':s.first===step?'Цена подходит впервые':'Цена подходит по плану')):
        x.group==='cost'?'Цель не покрывает расходы':x.group==='half'?'Цена не подходит · пройдено полпути или больше':
        lost?'Цена перестала подходить':'Цена пока не подходит';
      const reason=x.fair?'Условие 1 к 1 выполнено. Запас до предела входа '+px(Math.abs(diff))+' USDT.':
        (lost?'Раньше было 1 к 1. ':'')+'Для 1 к 1 нужен '+(d===1?'откат вниз':'возврат вверх')+' на '+px(diff)+' USDT.';
      const clock=step===N-1?' Последнее открытие до срока.':' Следующая проверка в '+time(step+1)+'.';
      head(x.near||['half','cost'].includes(x.group)?'caution':x.fair?'ok':'wait',
        changed&&x.fair&&!x.near?'Цена подходит между проверками':title,reason+clock);
      text('PriceLabel',live?'Сейчас · USDT':'Открытие · USDT');
      text('Price',px(x.p));text('Ratio',ratio(x));text('Room',px(x.room)+' USDT');
      text('Limit',(d===1?'≤ ':'≥ ')+px(limit));
      const notices=[];
      if(x.near)notices.push('До стопа '+number(x.room/x.width)+' размаха предыдущей свечи 15 мин. Запас до стопа мал.');
      if(!x.width)notices.push('Размах прошлой свечи равен нулю. Близость стопа по нему не оценена.');
      if(changed)notices.push('На открытии в '+time(step)+' было '+event(now)+'. Котировка внутри свечи не меняет историю открытий.');
      if(notices.length){hide('Notice',false);text('Notice',notices.join(' '))}
      const a=d===1?stop+x.width+1:Math.max(tp+1,limit),b=d===1?Math.min(tp-1,limit):stop-x.width-1;
      text('Band',!x.width?'':('Размах предыдущих 15 мин — '+px(x.width)+' USDT. '+
        (a<=b?'Диапазон с 1 к 1 и запасом до стопа больше размаха — '+px(a)+'…'+px(b)+' USDT.':
          'Внутри плана нет цены, которая даёт 1 к 1 и больше одного размаха до стопа.')));
      text('Net','На 1 ETH после расходов при касании цели '+(x.goal>0?'+':'')+number(x.goal/100,3)+
        ' USDT, на стопе −'+number(x.risk/100,3)+' USDT. Исполнение по уровню не гарантировано.');
    }
    const left=d===1?stop:tp,right=d===1?tp:stop;
    text('Left',(d===1?'Стоп ':'Цель ')+px(left));
    text('Right',(d===1?'Цель ':'Стоп ')+px(right));
    text('Middle','Старт '+px(C));
    get('Pin').parentElement.classList.toggle('eaShort',d<0);
    const mark=(id,p)=>{hide(id,p==null||p<left||p>right);if(p!=null)get(id).style.left=(100*(p-left)/(right-left))+'%'};
    mark('Pin',end?null:last);mark('LimitMark',open?limit:null);
    hide('Path',!open);
    if(open)text('Path',(x.progress<0?'Против сигнала '+number(100*Math.abs((x.p-C)/(C-stop)),1)+'% пути до стопа':
      'Пройдено '+number(x.progress,1)+'% пути к цели')+' · до цели '+number(100*Math.abs(tp-x.p)/x.p,3)+'% без расходов. Белая точка — цена, мятная черта — предел 1 к 1.');
    if(r){
      text('Return',(r.fresh?'Возврат в центр':'Цена в центре')+' · открытие '+time(step));
      const from=r.side==='both'?'Свеча вышла за оба края. Порядок неизвестен.':
        'Прошлый подход со стороны '+(r.side==='tp'?'цели':'стопа')+' ('+time(r.lastBar)+'–'+time(r.lastBar+1)+').';
      const near=r.nearest==='equal'?'До цели и стопа поровну.':'На открытии ближе '+label[r.nearest]+'.';
      text('Sides',from+' '+near+' Центр '+px(r.low)+'…'+px(r.high)+' USDT.'+
        (live&&(last<r.low||last>r.high)?' Котировка уже за пределами центра.':''));
    }
    cells.forEach((b,j)=>{
      const row=s.trail[j],i=j+1;
      b.disabled=!row;
      b.dataset.kind=row?.fair?(row.near?'near':'fair'):'other';
      b.setAttribute('aria-pressed',String(!!row&&i===step&&!end));
      b.title=time(i)+(row?' · '+px(row.p)+' · '+event(row):' · нет оценки');
      b.setAttribute('aria-label',b.title);
    });
    const first=s.trail[0];
    text('History',!first?(end?'План завершился до первого доступного входа.':'Открытий для проверки пока нет.'):
      'Через 15 мин — '+event(first)+' · '+px(first.p)+' USDT. '+(s.first===null?
        (end?'На открытиях условия 1 к 1 не было.':'На открытиях 1 к 1 пока не было.'):
        'Впервые 1 к 1 в '+time(s.first)+' · потерь '+s.losses+' · возвратов '+s.regains+'.'));
    hide('Message',true);hide('Retry',true);hide('Data',false);
  }

  function cancel(){
    clearFacts();
    clearTimeout(timer);clearTimeout(pending);pending=null;
    request?.abort();request=null;cache=null;
  }
  function message(value,retry=false){
    clearFacts();
    hide('Data',true);text('Message',value);hide('Message',false);hide('Retry',!retry);
    text('Source',point?'Сигнал Spot '+date(point.start)+' · ETHUSDT USD-M':'');
  }
  function show(){
    try{
      if(!cache||Date.now()>=cache.expires){message('Нужна свежая котировка USD-M.',true);return}
      const raw=cache.feed;
      const selected=selection!==null;
      // Rewind the same snapshot with a strict cutoff, including its last opening only.
      const at=selected?raw.t+selection*Q:raw.at;
      const price=selected?raw.b.find(b=>b.t===at)?.o:raw.price;
      const feed={...raw,at,price,live:!selected&&raw.live};
      const state=evaluate(feed);
      paint(state,selected);
      try {
        facts?.show(feed,state,!selected&&!full&&point.current,!!point.closed&&!selected);
      } catch {try {facts?.clear()} catch {}}
      try {
        if(!selected&&!full&&point.current&&!point.closed&&state.end)renew?.show(feed,state);
        else renew?.clear();
      } catch {try {renew?.clear()} catch {}}
    }catch{
      cache=null;selection=null;message('Нет непрерывной истории 15 мин USD-M от сигнала. Оценка скрыта.',true);
    }
  }
  async function load(force=false){
    clearTimeout(pending);pending=null;
    if(!active||!point)return;
    const {start:t,d,at,current}=point;
    const until=t+N*Q;
    hide('Replay',!point.closed||at>=until||Date.now()<until);
    text('Replay',full?'К моменту оценки':'Разобрать все 6 ч');
    const live=current&&at<until&&!full,cursor=full||at>=until?until:at;
    const tag=key+'/'+(live?'live':cursor);
    if(!force&&request?.tag===tag)return;
    if(!force&&cache?.tag===tag&&(!live||Date.now()-cache.time<10000&&Date.now()<cache.expires))return;
    const quiet=cache?.tag===tag&&live&&Date.now()<cache.expires;
    request?.abort();
    if(!quiet){cache=null;clearTimeout(timer);message('Загружаем свечи USD-M…')}
    const req=request=new AbortController();req.tag=tag;
    const params=new URLSearchParams({symbol:'ETHUSDT',from:t});
    if(!live)params.set('at',cursor);
    const timeout=setTimeout(()=>req.abort(),12000);
    try{
      const res=await fetch('/api/contract?'+params,{signal:req.signal,cache:'no-store'});
      if(!res.ok)throw Error();
      const raw=await res.json();
      if(request!==req||req.signal.aborted)throw Error();
      const now=Date.now();
      if(!Number.isSafeInteger(raw.at)||(live?
        (raw.at<=now-90000||raw.at>now+5000||Math.floor(raw.at/Q)!==Math.floor(now/Q)||raw.at>=until):
        raw.at!==cursor))throw Error();
      clearTimeout(timer);
      cache={tag,time:now,expires:Infinity,feed:{symbol:raw.symbol,t,d,live,at:raw.at,price:raw.price,tick:raw.tick,b:raw.b}};
      if(live){
        const expiry=Math.min(raw.at+90000,Math.floor(raw.at/Q)*Q+Q);
        cache.expires=expiry;
        timer=setTimeout(()=>{
          cache=null;message('Время котировки истекло. Ждём свежие данные USD-M.',true);
          if(active&&point?.current&&point.at>Date.now()-90000&&!request)load(true);
        },Math.max(1,expiry-now));
      }
      show();
    }catch{
      if(request===req){
        clearTimeout(timer);cache=null;
        message('Свежие данные USD-M недоступны. Цена Spot не используется.',true);
      }
    }finally{
      clearTimeout(timeout);if(request===req)request=null;
    }
  }
  function pause(){
    cancel();point=null;key=null;selection=null;full=false;
    hide('Check',true);hide('Data',true);
  }
  function update(p,symbol,tf,group){
    if(symbol!=='ETHUSDT'||tf!=='1h'||group!=='All'||!p||p.stale||
       !document.documentElement.hasAttribute('data-cloud'))return pause();
    const id=[p.start,p.d,p.current?'live':Math.min(p.at,p.start+N*Q),p.closed].join('/');
    const scrub=active&&id!==key&&point?.start===p.start&&!p.current;
    if(id!==key){cancel();full=false;selection=null;key=id}
    point=p;hide('Check',false);
    try {renew?.wake()} catch {}
    if(scrub){
      hide('Replay',true);message('Загружаем свечи USD-M…');
      pending=setTimeout(()=>load(),150);
    }else if(!pending)load();
  }
  button.onclick=()=>{
    active=!active;
    button.setAttribute('aria-expanded',String(active));hide('Body',!active);
    if(active)load();
    else{cancel();full=false;selection=null;hide('Data',true)}
  };
  get('Latest').onclick=()=>{selection=null;if(cache)show()};
  get('Replay').onclick=()=>{cancel();full=!full;selection=null;load()};
  get('Retry').onclick=()=>load(true);
  // The multi-interval controller calls the original hourly view only when open.
  if(globalThis.EntryWindow)return globalThis.EntryWindow.create({update,pause,activate(){active=true}});
  return {update,pause};
}
