// SPDX-License-Identifier: MPL-2.0
'use strict';
// An observation is a quote actually shown by this tab. The OHLC history is
// used for boundaries, never to invent fill prices or intermediate observations.
const EntryJournal=((calc,pins)=>{
  const Q=900000,H=4*Q,MAX=12000;
  const within=(p,x)=>p.d*(p.target-x)>0&&p.d*(x-p.stop)>0;
  const stamp=t=>Number.isSafeInteger(t)&&t>0&&t<8e15;
  function valid(p,key,d){
    if(!p||p.version!==1||p.key!==key||p.d!==d||!stamp(p.at)||!stamp(p.until)||
       ![3,6,12,24,48,72,168].includes(p.hours)||p.until!==p.at+p.hours*H||
       !calc.evaluate(p,p.price)?.inside||!(p.high>=p.price&&p.low>0&&p.low<=p.price)||
       !Number.isFinite(p.high)||!Array.isArray(p.samples)||p.samples.length>MAX||
       !p.samples.every((a,i)=>Array.isArray(a)&&stamp(a[0])&&a[0]>=p.at&&a[0]<p.until&&
         (!i||a[0]>p.samples[i-1][0])&&Number.isFinite(a[1])&&within(p,a[1])))return false;
    return !p.fill||(stamp(p.fill.at)&&p.fill.at>=p.at&&p.fill.at<p.until&&
      within(p,p.fill.price)&&!!calc.evaluate(p,p.price,p.fill));
  }
  function capture(plan,key,q,sources,received){
    const t=q.at-q.at%Q;
    const candle=sources.find(s=>s?.live&&s.updated===q.at&&s.b?.at(-1)?.t===t)?.b.at(-1);
    return {...plan,key,version:1,at:q.at,price:q.price,until:q.at+plan.hours*H,
      best:q.price,high:Math.max(q.price,candle?.h??q.high??q.price),
      low:Math.min(q.price,candle?.l??q.low??q.price),samples:[],created:received};
  }
  function advance(p,q,sources,received){
    if(q.at<p.at)return {p,r:{state:'before'}};
    const r=pins.inspect(p,q,sources);
    const last=p.samples.at(-1)?.[0]??0;
    const rewind=q.at<last||q.at<(p.fill?.at??0)||q.at<(p.evidence?.at??0);
    if(!rewind){
      p=pins.remember(p,r,q.at);
      if(r.state==='open'&&!r.gap&&q.at>last&&within(p,q.price)){
        // Preserve the first observation. Never silently slide the window.
        if(p.samples.length<MAX)p={...p,samples:p.samples.concat([[q.at,q.price,received,q.current?1:0]])};
        else if(!p.full)p={...p,full:true};
      }
    }
    const visible={...p,samples:p.samples.filter(a=>a[0]<=q.at)};
    if(p.fill?.at>q.at)delete visible.fill;
    if(p.evidence?.at>q.at)delete visible.evidence;
    return {p,r,rewind,visible};
  }
  function history(p,profile){
    const rows=[];
    let first=null,pass=null,gap=false,prev=null;
    const limit=calc.evaluate(profile,p.price)?.limit;
    for(const [at,price,,live] of p.samples){
      if(p.fill&&at>p.fill.at)break;
      const available=within(p,price)&&limit!==null&&p.d*(price-limit)<=0;
      if(prev!==null&&at-prev>(live?90000:Q))gap=true;
      if(available!==pass){
        const label=available?(first?'Вернулось':'Впервые замечено'):pass?'Утрачено':'Вне условия';
        const event={at,price,label};
        if(!first&&available)first=event;
        rows.push(event);
        pass=available;
      }
      prev=at;
    }
    return {first,rows,gap,pass};
  }
  return {valid,capture,advance,history,within};
})(typeof module==='undefined'?globalThis.EntryPlan:require('./entry-plan.js'),
   typeof module==='undefined'?SituationPin:require('./situation-pin.js'));
if(typeof module!=='undefined')module.exports=EntryJournal;

function createEntryLive(){
  const el=id=>document.getElementById('ep'+id);
  const put=(id,t)=>{el(id).textContent=t};
  const hide=(id,v)=>{el(id).hidden=!!v};
  const name=k=>k[0].toUpperCase()+k.slice(1);
  const read=k=>{
    const v=el(name(k)).value.trim().replace(',','.');
    return /^(\d+\.?\d*|\.\d+)$/.test(v)&&v.length<23?Number(v):NaN;
  };
  const optional=['feeTarget','feeStop','slipTarget','slipStop'];
  const costs=['minR','feeIn','feeOut','slipIn','slipOut',...optional];
  const keys=['target','stop','hours','qty','leverage',...costs];
  const setValues=(values,fields=keys)=>fields.forEach(k=>{el(name(k)).value=String(values[k]??'').replace('.',',')});
  const fmt=(n,d=5)=>Number.isFinite(n)?Number(n.toFixed(d)).toLocaleString('ru-RU',{maximumFractionDigits:d}):'—';
  const signed=x=>(x>0?'+':'')+fmt(x);
  const when=t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const duration=ms=>ms<60000?'< 1 мин':Math.floor(ms/3600000)+' ч '+Math.floor(ms/60000)%60+' мин';
  const calc=globalThis.EntryPlan;
  const memory=new Map();
  let active=false,ctx,key,p,q,sources,draftAt,contract,request,expiry,view,bars,barRequest,confirmUntil=0;
  const perp=()=>el('Market').value==='perp';
  const market=()=>perp()?'USD-M':'Spot';
  const web=()=>document.documentElement.hasAttribute('data-cloud');
  const storage=()=>'eth_entry_observed_v1/'+key;
  function restore(){
    let value;
    try{value=memory.has(key)?memory.get(key):JSON.parse(window.sessionStorage.getItem(storage()))}catch{}
    return EntryJournal.valid(value,key,ctx.point.d)?value:null;
  }
  function save(next){
    p=next;
    memory.set(key,p);
    try{
      if(p)window.sessionStorage.setItem(storage(),JSON.stringify(p));
      else window.sessionStorage.removeItem(storage());
      put('Storage',p?'В этой вкладке. Работа в фоне и отправка данных о позиции отключены.':'');
    }catch{put('Storage','Хранилище недоступно. Изменения действуют до перезагрузки.')}
  }
  function cancel(){
    clearTimeout(expiry);
    request?.abort();barRequest?.abort();
    request=barRequest=null;
  }
  function pause(){
    cancel();ctx=q=view=contract=bars=null;
    if(active)hide('Body',true);
  }
  function resetForm(){
    draftAt=null;view=null;confirmUntil=0;
    for(const k of ['Paid','FeePaid','FilledAt'])el(k).value='';
    for(const k of ['Manual','Details','History'])el(k).open=false;
    put('Warning','');put('Storage','');put('Reset','Снять план');
  }
  function unavailable(message,retry=false){
    q=view=null;hide('Body',true);hide('Retry',!retry);
    put('Mode',market());put('Message',message);hide('Message',false);
    put('Source',ctx?signal():'');
  }
  const signal=()=>ctx.symbol+' · '+ctx.tf+' · '+(ctx.point.d>0?'Лонг':'Шорт')+' · сигнал Spot '+when(ctx.point.start);
  const distance=()=>({'15m':.5,'1h':1,'4h':2,'1d':3}[ctx.tf]||1);
  function levels(copy){
    const {d,target,risk}=ctx.point;
    const auto=copy&&!perp()&&target>0&&risk>0;
    const step=sgn=>+((Math.round(q.price*(1+sgn*d*distance()/100)/q.tick)*q.tick).toFixed(8));
    setValues(auto?{target,stop:risk}:{target:step(1),stop:step(-1)},['target','stop']);
    put('Origin',auto?'Копия уровней текущего сценария Spot.':'Пример ±'+fmt(distance())+'% от '+fmt(q.price)+' на '+market()+'.');
    draftAt=q.at;
  }
  function seed(){
    if(p)setValues(p);
    else{
      const fee=perp()?5:ctx.fee??10,slip=perp()?2:ctx.slip??2;
      setValues({hours:ctx.hours,qty:1,minR:ctx.minR||1,leverage:perp()?7:1,
        feeIn:fee,feeOut:fee,slipIn:slip,slipOut:slip},keys.slice(2));
      levels(!perp()&&ctx.point.plan?.now);
    }
    draftAt=q.at;
  }
  function validTime(x){
    return x&&Number.isFinite(x.price)&&x.price>0&&Number.isFinite(x.tick)&&x.tick>0&&
      Number.isSafeInteger(x.at)&&(x.current?x.at<=Date.now()+5000&&x.at>Date.now()-90000:x.at===ctx.point.at);
  }
  function receive(x,collection){
    if(!validTime(x))return unavailable('Нет свежей котировки '+market()+'. Оценка скрыта.',perp());
    q=x;sources=collection;
    if(!draftAt||(!p&&q.at<draftAt))seed();
    clearTimeout(expiry);
    if(q.current)expiry=setTimeout(()=>{if(q===x)unavailable('Котировка устарела. Ждём обновления '+market()+'.',perp())},Math.max(1,x.at+90000-Date.now()));
    draw();
  }
  async function load(ctxNext,force=false){
    ctx=ctxNext;
    if(!active||!ctx)return;
    const next=ctx.key+'/'+el('Market').value;
    if(key!==next){
      cancel();key=next;p=restore();contract=bars=null;
      resetForm();
    }
    const a=ctx.point;
    if(!perp())return receive({...a,tick:ctx.tick},ctx.sources());
    if(!web())return unavailable('USD-M доступен на сайте при подключении к бирже. Цена Spot не используется.');
    const cursor=a.current?'now':a.at;
    const tag=next+'/'+cursor;
    if(!force&&contract?.tag===tag&&(!a.current||Date.now()-contract.time<10000)){
      return receive(contract.quote,contract.sources);
    }
    if(!force&&request?.tag===tag)return;
    request?.abort();
    const req=request=new AbortController();
    req.tag=tag;
    unavailable('Получаем котировку USD-M…');
    const params=new URLSearchParams({symbol:ctx.symbol});
    if(!a.current)params.set('at',a.at);
    if(p&&(a.current||p.at<=a.at))params.set('from',p.at);
    try{
      const res=await fetch('/api/contract?'+params,{signal:req.signal,cache:'no-store'});
      if(!res.ok)throw Error();
      const raw=await res.json();
      if(request!==req)return;
      if(raw.symbol!==ctx.symbol||!raw.b?.length)throw Error();
      const quote={price:raw.price,tick:raw.tick,at:raw.at,current:a.current};
      const data=[{b:raw.b,updated:raw.at,live:a.current}];
      if(!validTime(quote))throw Error();
      contract={tag,quote,sources:data,time:Date.now()};
      receive(quote,data);
    }catch{
      if(request===req){contract=null;unavailable('Цена USD-M недоступна. Spot не подставляется.',true)}
    }finally{if(request===req)request=null}
  }
  function update(data){
    ctx=data;
    if(active)load(data).catch(()=>unavailable('Не удалось обновить расчёт. Проверь данные.',true));
  }
  function renderPath(){
    if(!view?.visible||!q||!el('History').open||!active)return;
    const {visible,r}=view;
    const at=q.at-q.at%300000;
    const tag=key+'/'+at;
    const material=bars?.tag===tag?bars.data:null;
    const target=el('Path');
    target.replaceChildren();
    function line(t){const s=document.createElement('small');s.textContent=t;target.appendChild(s)}
    if(r.gap||r.state!=='open'){
      line('История движения остановлена у границы плана или пропуска данных.');return;
    }
    if(ctx.symbol!=='ETHUSDT'){
      line('Детали отката 4 ч и контроль 5 мин доступны для ETHUSDT.');return;
    }
    const five=material?[{b:material,updated:q.at,live:false}]:[];
    for(const text of globalThis.EntryPath.describe(visible,q,sources,five,r))line(text);
    if(!web()){line('Закрытые свечи 5 мин доступны на сайте.');return}
    if(bars?.tag===tag){if(!material)line('Свечи 5 мин этого рынка недоступны.');return}
    line('Проверяем закрытые свечи 5 мин…');
    if(barRequest?.tag===tag)return;
    barRequest?.abort();
    const req=barRequest=new AbortController();
    req.tag=tag;
    const params=new URLSearchParams({symbol:ctx.symbol,market:el('Market').value,at});
    fetch('/api/entry-bars?'+params,{signal:req.signal,cache:'no-store'}).then(async response=>{
      if(!response.ok)throw Error();
      const raw=await response.json();
      if(raw.symbol!==params.get('symbol')||raw.market!==params.get('market')||raw.at!==at||!Array.isArray(raw.b))throw Error();
      return raw.b;
    }).catch(()=>null).then(data=>{
      if(req!==barRequest)return;
      bars={tag,data};barRequest=null;renderPath();
    });
  }
  function showHistory(visible,profile,z,alternative){
    const journal=EntryJournal.history(visible,profile);
    const {first,rows}=journal;
    put('Interval',(alternative?'Сравнение с другими расходами или порогом. ':'')+
      'С начала наблюдения в этой вкладке. Шаг — полученная котировка или выбранный снимок. '+
      visible.samples.length+' наблюд. '+(journal.gap?'Между отметками были пропуски. ':'')+
      (visible.full?'Предел журнала достигнут. Новые отметки не сохранены. ':'')+
      'Касания проверяются по 15 мин и цене. Исполнение не подтверждено.');
    const list=el('Events');
    list.replaceChildren();
    const event=t=>{const li=document.createElement('li');li.textContent=t;list.appendChild(li)};
    for(const a of rows.slice(-100))event(when(a.at)+' · '+a.label+' · '+fmt(a.price));
    if(rows.length>100)event('Показаны последние 100 изменений.');
    if(visible.fill)event(when(visible.fill.at)+' · '+(visible.fill.manual?'Введено вручную':'Симуляция')+' · '+fmt(visible.fill.price));
    if(first){
      const initial=calc.evaluate(profile,first.price);
      const change=z?' С тех пор результат на цели изменился на '+signed(z.gain-initial.gain)+
        ' USDT, риск на стопе на '+signed(z.risk-initial.risk)+' USDT.':'';
      put('Compare','Первая замеченная цена по условию — '+fmt(first.price)+' · '+when(first.at)+'.'+change);
    }else put('Compare','С начала наблюдения подходящей цены пока не замечено.');
    renderPath();
  }
  function numbers(plan,z,fill){
    const target=el('Numbers');
    target.replaceChildren();
    function row(title,text){
      const line=document.createElement('div'),label=document.createElement('span'),value=document.createElement('strong');
      line.className='siRow';label.textContent=title;value.textContent=text;
      line.append(label,value);target.appendChild(line);
    }
    const cash=n=>signed(n)+' USDT';
    const delta=plan.d*(z.limit-q.price);
    put('MainLabel',fill?(q.current?'Выход сейчас':'Выход на снимке'):'Предел входа · USDT');
    put('Main',fill?cash(z.net):z.limit===null?'Нет цены':(plan.d>0?'≤ ':'≥ ')+fmt(z.limit));
    put('SideLabel','Безубыток выхода · USDT');put('Side',fmt(z.be));
    if(fill){
      put('Explanation','Вход '+fmt(fill.price)+' · '+when(fill.at)+'. Комиссия входа '+fmt(fill.fee,8)+' USDT учтена один раз.');
      if(perp())row('К начальной марже '+fmt(z.margin)+' USDT',signed(z.roi)+'%');
    }else{
      put('Explanation',z.limit===null?'Внутри уровней нет цены с заданным отношением.':
        (delta>=0?'Запас до предела ':'До подходящей цены ')+fmt(Math.abs(delta))+' USDT за единицу.');
      row('Прибыль / риск после расходов',z.ratio===null?'—':fmt(z.ratio,3)+'×');
    }
    row('На цели '+fmt(plan.target),cash(z.gain));
    row('На стопе '+fmt(plan.stop),cash(-z.risk));
    row('Ход цены до цели / стопа',fmt(Math.abs(plan.target-q.price))+' / '+fmt(Math.abs(plan.stop-q.price))+' USDT');
    if(fill){
      row('От выхода по котировке до цели',cash(z.gain-z.net));
      row('От выхода по котировке до стопа',cash(-z.risk-z.net));
    }
  }
  function draw(){
    if(!active||!ctx||!q)return;
    if(!validTime(q))return unavailable('Ждём свежую котировку '+market()+'.',perp());
    view=null;
    const now=Date.now();
    const age=q.current?' · возраст '+Math.max(0,Math.floor((now-q.at)/1000))+' с при расчёте':' · открытие свечи';
    const src=signal()+'\n'+market()+' '+fmt(q.price)+' USDT · '+when(q.at)+age;
    if(p&&q.at<p.at){unavailable('Сценарий ещё не создан на этом снимке. Перейди вперёд по времени.');put('Source',src);return}
    put('Source',src);hide('Body',false);hide('Retry',true);hide('Message',true);
    if(p&&draftAt!==p.at){setValues(p);draftAt=p.at}
    const step=p?EntryJournal.advance(p,q,sources,now):null;
    if(step&&step.p!==p)save(step.p);
    const {visible,r,rewind}=step||{};
    const fill=visible?.fill;
    const done=r&&(r.state!=='open'||r.gap);
    const profile={d:ctx.point.d,tick:p?.tick??q.tick};
    for(const k of keys){
      const locked=(p&&(!costs.includes(k)||fill||done||rewind))||(k==='leverage'&&!perp());
      el(name(k)).disabled=!!locked;
      if(locked&&p)setValues(p,[k]);
      const omitted=optional.includes(k)&&el(name(k)).value.trim()==='';
      profile[k]=locked&&p?p[k]:omitted?undefined:read(k);
    }
    const alternative=!!p&&costs.some(k=>profile[k]!==p[k]);
    const asset=ctx.symbol.replace(/USDT$/,'');
    const z=calc.evaluate(profile,q.price,fill??null);
    const onTick=v=>Math.abs(v/q.tick-Math.round(v/q.tick))<1e-6;
    const valid=!!z&&onTick(profile.target)&&onTick(profile.stop);
    put('Mode',fill?(fill.manual?'Введённая позиция':'Симуляция'):(alternative?'Сравнение':p?'Наблюдение':'Черновик'));
    put('Asset','Объём, '+asset);
    put('Profile',fmt(profile.qty)+' '+asset+(perp()?' ×'+fmt(profile.leverage):'')+
      ' · комиссии '+fmt(profile.feeIn)+' / '+fmt(profile.feeOut)+' б.п. · расходы и порог'+(optional.some(k=>profile[k]!=null)?' · свои условия выхода':''));
    put('Pricing',perp()?'Пример USD-M. Тейкер 5 б.п., мейкер 2 б.п. Лимитное исполнение не гарантировано.':
      'Пример Spot. Для шорта стоимость займа не учитывается.');
    hide('Draft',p);hide('Copy',perp());hide('Reset',!p||rewind);
    hide('Rates',!perp()||fill||done||rewind);hide('Restore',!alternative);
    put('Equal','±'+fmt(distance())+'% от '+market());
    if(p)put('Origin','План от '+when(p.at)+' · '+fmt(p.price)+' до '+when(p.until)+
      (r.remaining?' · осталось '+duration(r.remaining):'')+'.');
    if(perp())put('Origin',el('Origin').textContent.split(' Без финансирования')[0]+' Без финансирования и ликвидации. Процент от начальной маржи.');
    hide('Results',!valid||done||!z?.inside);
    hide('Watch',p);hide('History',!p||!valid);hide('Compare',!p||fill);
    const block=!!(fill||done||alternative||rewind||!valid||!z?.inside);
    hide('Actions',block);hide('Manual',block);
    let status;
    if(done){
      status=r.gap?'История неполная. Порядок касаний неизвестен.':
        r.hit?.kind==='unknown'?'В одной свече достигнуты обе границы. Порядок неизвестен.':
        r.hit?'План завершён · '+(r.hit.kind==='target'?'касание цели':'касание стопа')+' · '+when(r.hit.from)+
          (r.hit.to!==r.hit.from?' – '+when(r.hit.to):'')+'.':'Срок плана истёк.';
      if(r.gap&&q.at>=p.until)status+=' Срок истёк.';
      if(fill?.manual)status+=' Закрытие реальной позиции не подтверждено.';
      if(fill&&!fill.manual&&z&&!r.gap&&['target','stop'].includes(r.hit?.kind)){
        const net=r.hit.kind==='target'?z.gain:-z.risk;
        status+=' Симуляция при исполнении по уровню с расходами '+signed(net)+' USDT.';
      }
    }else if(!valid)status='Проверь уровни, объём, плечо, порог и расходы. Шаг цены '+fmt(q.tick,8)+'.';
    else if(!z.inside)status='Цена уже вне плана. Измени уровни или выбери другую точку.';
    else if(fill)status=(fill.manual?'Введённое исполнение. ':'Смоделированный вход. ')+'Выход оценён после расходов.';
    else status=(alternative?'Другой вариант. Исходный план сохранён. ':'')+
      (z.pass?'Условие выполнено':'Условие не выполнено')+' · минимум '+fmt(profile.minR)+'× после расходов.';
    if(rewind)status+=' Предыдущий снимок, только просмотр.';
    put('Status',status);el('Status').dataset.alert=String(!!(done||!valid||!z?.inside));
    view={visible,r,profile,z,block};
    if(valid&&!done&&z.inside)numbers(profile,z,fill);
    if(visible&&valid)showHistory(visible,profile,done?null:z,alternative);
    if(now>confirmUntil)put('Reset','Снять план');
  }
  function record(mode){
    if(!q||!view||view.block||!validTime(q))return draw();
    // Read restored/autofilled inputs again before accepting a snapshot.
    draw();
    if(!view||view.block)return;
    const {profile,z}=view,now=Date.now();
    let next=p??EntryJournal.capture(profile,key,q,sources,now);
    if(mode!=='watch'){
      const manual=mode==='manual',date=el('FilledAt').value;
      const fill=manual?{price:read('paid'),fee:read('feePaid'),at:date?new Date(date).getTime():q.at,manual:true}:
        {price:z.entry,fee:z.fee,at:q.at,manual:false};
      if(!EntryJournal.within(next,fill.price)||!calc.evaluate(next,q.price,fill)||
         !Number.isSafeInteger(fill.at)||fill.at<next.at||fill.at>q.at||fill.at>=next.until){
        put('Warning','Проверь цену между уровнями, комиссию и время от начала наблюдения до этой котировки.');
        el('Manual').open=true;return;
      }
      next={...next,fill};
    }
    save(next);setValues(next);draftAt=next.at;el('Manual').open=false;
    put('Warning','');draw();
  }
  el('Toggle').onclick=()=>{
    active=!active;
    el('Toggle').setAttribute('aria-pressed',String(active));hide('Live',!active);hide('Standard',active);
    if(!active){cancel();q=view=contract=bars=null;return}
    update(ctx);
  };
  el('Market').onchange=()=>update(ctx);
  el('Retry').onclick=()=>{if(ctx)load(ctx,true).catch(()=>unavailable('Данные недоступны.',true))};
  el('Equal').onclick=()=>{levels(false);draw()};
  el('Copy').onclick=()=>{levels(true);draw()};
  for(const k of keys)el(name(k)).oninput=()=>{
    if((k==='target'||k==='stop')&&!p)put('Origin','Свои уровни '+market()+'.');
    draw();
  };
  el('Taker').onclick=()=>{setValues({feeIn:5,feeOut:5},['feeIn','feeOut']);draw()};
  el('Maker').onclick=()=>{setValues({feeIn:2,feeOut:5},['feeIn','feeOut']);draw()};
  el('Restore').onclick=()=>{if(p){setValues(p);draw()}};
  el('Watch').onclick=()=>record('watch');
  el('Simulate').onclick=()=>record('simulate');
  el('Record').onclick=()=>record('manual');
  el('Reset').onclick=()=>{
    if(!p||!q)return;
    if(Date.now()>confirmUntil){
      confirmUntil=Date.now()+5000;put('Reset','Снять вместе с историей? Нажми ещё раз');return;
    }
    save(null);resetForm();seed();draw();
  };
  el('History').ontoggle=renderPath;
  return {update,pause};
}
