// SPDX-License-Identifier: MPL-2.0
'use strict';
// The lab has its own requests, retry state and journal. Never alter chart
// quotes, its rate-limit state, or the strategy based on a lab result.
function createRiskPanel(){
  const {minute,step,horizon,version}=RiskLab;
  const panel=$('labPanel'),button=$('labToggle'),slider=$('labRange'),entry=$('labEntry');
  const message=$('labMessage'),result=$('labResult'),journal=$('labJournal');
  const labels={goal:'Цель первой',stop:'Стоп первым',neither:'Ни один уровень',unknown:'Порядок неизвестен'};
  const key='ethLab_'+version;
  const ageText=n=>n<60?n+' мин':Math.floor(n/60)+' ч'+(n%60?' '+n%60+' мин':'');
  const pct=v=>fmt(v*100,1)+'%';
  const price=v=>fmt(v/100)+' USDT';
  const text=(id,value)=>{$(id).textContent=value};
  let selected=0,age=null,optionsKey='',active=null,cache=[],pending='',retryAt=0,job=null;
  let ledger=[],writable=true,checking=false;
  text('labVersion','β · '+version);
  function openJournal(){
    try{
      const data=JSON.parse(localStorage.getItem(key)||'[]');
      if(!Array.isArray(data)||data.some(r=>!r||!Number.isSafeInteger(r.t)||!Number.isSafeInteger(r.entry)||
        ![1,-1].includes(r.d)||![r.ref,r.goal,r.stop,r.saved,r.first,r.opposite,r.neither,r.unknown].every(Number.isFinite)))throw Error();
      ledger=data.slice(-720);
    }catch{writable=false}
    showJournal();
  }
  function persist(){
    if(!writable)return;
    try{
      const rows=JSON.parse(localStorage.getItem(key)||'[]');
      const merged=new Map(rows.map(r=>[r.t,r]));
      for(const row of ledger){
        const old=merged.get(row.t);
        if(!old||(!old.outcome&&row.outcome&&old.entry===row.entry&&old.d===row.d))merged.set(row.t,row);
      }
      ledger=Array.from(merged.values()).sort((a,b)=>a.t-b.t).slice(-720);
      localStorage.setItem(key,JSON.stringify(ledger));
    }catch{writable=false}
    showJournal();
  }
  function showJournal(note){
    text('labCount','· '+ledger.length);
    $('labExport').disabled=!ledger.length;
    text('labStorage',!writable?'Хранилище браузера недоступно. Запись отключена.':
      note||(!ledger.length?'Пока нет записей.':'Сохранено в браузере · '+ledger.length+' из 720'));
    if(!journal.open)return;
    const rows=$('labRows');
    rows.replaceChildren();
    for(const row of ledger.slice().reverse()){
      const line=document.createElement('div');line.className='labRecord';
      for(const item of [when(row.t)+' · '+side(row.d),'Ни один · '+pct(row.neither),labels[row.outcome]||'Ждём итог']){
        const field=document.createElement('span');field.textContent=item;line.append(field);
      }
      rows.append(line);
    }
  }
  $('labExport').onclick=()=>{
    if(!ledger.length)return;
    const header='model,symbol,tf,entry_utc,snapshot_utc,recorded_utc,direction,price,target,stop,p_target_first,p_stop_first,p_neither,p_unknown,outcome,at_utc';
    const iso=t=>new Date(t).toISOString();
    const lines=ledger.map(r=>[version,'ETHUSDT','1h',iso(r.entry),iso(r.t),iso(r.saved),r.d===1?'LONG':'SHORT',
      r.ref/100,r.goal/100,r.stop/100,r.first,r.opposite,r.neither,r.unknown,
      Object.hasOwn(labels,r.outcome)?r.outcome:'pending',r.at?iso(r.at):''].join(','));
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([[header,...lines].join('\r\n')],{type:'text/csv;charset=utf-8'}));
    a.download='ETHUSDT-1h-'+version+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  async function load(start,end,signal){
    const pages=[];
    for(let to=end;to>=start;){
      const limit=Math.min(1000,1+(to-start)/minute);
      const params=new URLSearchParams({symbol:'ETHUSDT',interval:'1m',endTime:to+minute-1,limit});
      let page;
      for(const base of hosts){
        try{
          const res=await fetch(base+'/api/v3/klines?'+params,{credentials:'omit',cache:'no-store',
            signal:AbortSignal.any?AbortSignal.any([signal,AbortSignal.timeout(13000)]):signal});
          if(!res.ok){
            if(res.status===429||res.status===418)retryAt=Date.now()+300000;
            throw Error();
          }
          page=RiskLab.parse(await res.json(),to-(limit-1)*minute,to);
          break;
        }catch(e){if(signal.aborted||Date.now()<retryAt)throw e}
      }
      if(!page)throw Error();
      pages.unshift(page);to-=limit*minute;
    }
    return pages.flat();
  }
  // Resolve only actual saved forecasts, never backfill missed predictions.
  async function settle(){
    if(!journal.open||!active||checking||!writable||Date.now()<retryAt)return;
    const {now}=active,signal=job.signal;
    let todo=ledger.filter(r=>!r.outcome&&r.t+horizon<=now);
    if(!todo.length)return;
    checking=true;
    try{
      while(todo.length&&journal.open&&!signal.aborted){
        const start=todo[0].t,chunk=todo.filter(r=>r.t<=start+640*minute);
        const end=chunk.at(-1).t+horizon-minute;
        showJournal('Сверяем итоги с Binance…');
        const b=cache[0]?.t<=start&&cache.at(-1)?.t>end?cache:await load(start,end,signal);
        if(signal.aborted)return;
        for(const row of chunk)Object.assign(row,RiskLab.resolve(b,row,now));
        persist();todo=todo.slice(chunk.length);
      }
    }catch{if(!signal.aborted)showJournal('Часть итогов пока недоступна. Открой журнал позже.')}
    finally{checking=false}
  }
  journal.ontoggle=()=>{showJournal();if(journal.open)settle()};
  function display(){
    const {t,d,now,last,latest,ended}=active;
    const index=Math.min(age??(ended?2:last),last);
    const r=RiskLab.predict(cache,t,d,t+index*step);
    const current=latest&&!ended&&index===last;
    const outcome=RiskLab.resolve(cache,r,now);
    const mode=$('labMode');
    mode.textContent=(current?'Последний снимок':'Архив')+' · '+side(d);
    mode.dataset.now=String(current);
    $('labExpired').hidden=!ended;
    text('labAge',when(r.t)+' · '+(index?'через '+ageText(index*15):'вход'));
    slider.max=last;slider.value=index;slider.disabled=!last;
    slider.setAttribute('aria-valuetext',ageText(index*15)+' после входа');
    text('labRangeEnd',last?'+'+ageText(last*15):'Следующий снимок · '+clock(t+step));
    $('labFollow').hidden=age===null||ended;
    text('labPrice',price(r.ref));
    text('labChange','По сигналу '+signed(r.move,2)+'% с входа');
    text('labMotion',Math.abs(r.ret15)<.1?'Почти без движения':r.ret15>0?'По сигналу':'Против сигнала');
    text('labVol','Волатильность '+(r.ratio>1?'растёт':'не растёт')+' · ×'+fmt(r.ratio,2));
    text('labWindow',when(r.t)+' → '+when(r.t+horizon)+' · от цены снимка');
    text('labGoal',price(r.goal));text('labStop',price(r.stop));
    text('labPGoal',pct(r.first));text('labPStop',pct(r.opposite));text('labPQuiet',pct(r.neither));
    const segments=$('labBar').children;
    [r.first,r.opposite,r.neither,r.unknown].forEach((value,i)=>segments[i].style.width=value*100+'%');
    $('labUnknown').hidden=!r.unknown;
    text('labUnknown','Порядок касаний неизвестен · '+pct(r.unknown));
    $('labWarning').hidden=r.neither<.40;
    $('labFact').hidden=!outcome&&current;
    text('labFact',outcome?'Факт · '+labels[outcome.outcome]+' · '+when(outcome.at):'Итог появится после '+when(r.t+horizon));
    result.hidden=false;message.hidden=true;
    // A replay of an old quarter must never become a forward observation.
    const saved=Date.now();
    if(current&&age===null&&!document.hidden&&writable&&now>=r.t&&now-r.t<minute&&saved>=r.t&&saved-r.t<minute&&
       !ledger.some(item=>item.t===r.t)){
      const {entry,ref,goal,stop,first,opposite,neither,unknown}=r;
      ledger.push({entry,d,t:r.t,ref,goal,stop,first,opposite,neither,unknown,saved});persist();
    }
    if(journal.open)settle();
  }
  function note(s,retry=false){
    result.hidden=true;message.hidden=false;
    text('labStatus',s);$('labRetry').hidden=!retry;
  }
  function cancel(){
    job?.abort();job=null;pending='';cache=[];active=null;
  }
  function close(){
    journal.open=false;
    cancel();panel.hidden=true;button.setAttribute('aria-expanded','false');
    selected=0;age=null;
  }
  function update(){
    if(panel.hidden)return;
    if(market!==eth){close();return}
    const m=eth.model['1h'];
    const eligible=tf==='1h'&&eth.group==='All';
    $('labSwitch').hidden=tf==='1h'||eth.group!=='All';
    if(!eligible||!m||m.cached||eth.errors['1h']||!m.live||Date.now()-m.updated>90000||m.updated>Date.now()+30000){
      cancel();$('labInputs').hidden=true;
      note(!eligible?(eth.group!=='All'?'Выбери «Все индикаторы» и интервал 1 час.':'Лаборатория работает на часовом графике ETH.'):
        'Ждём свежие часовые свечи ETHUSDT.');return;
    }
    const signals=[];
    for(let i=m.rows.length-1;i>=0&&signals.length<40;i--){
      if(m.rows[i].entry)signals.push({t:m.b[i].t,d:m.rows[i].entry,price:m.b[i].o});
    }
    if(!signals.length){cancel();$('labInputs').hidden=true;note('В истории пока нет входов.');return}
    const key=signals.map(s=>s.t+'/'+s.d).join(',');
    if(key!==optionsKey){
      optionsKey=key;entry.replaceChildren();
      for(const [i,s] of signals.entries()){
        const opt=document.createElement('option');
        opt.value=i?String(s.t):'0';opt.textContent=(i?'':'Последний · ')+when(s.t)+' · '+side(s.d)+' · '+fmt(s.price);
        entry.append(opt);
      }
      if(!signals.slice(1).some(s=>s.t===selected)){selected=0;age=null}
    }
    $('labInputs').hidden=false;entry.value=String(selected);$('labLast').hidden=!selected;
    const {t,d,price:fill}=signals.find(s=>s.t===selected)||signals[0];
    const now=m.updated;
    const ended=now>=t+horizon;
    const end=Math.min(Math.floor(now/step)*step,t+2*horizon-step);
    const id=[t,d,end,fill].join('/');
    if(active?.id===id||pending===id)return;
    if(active?.t!==t)age=null;
    const start=t-1441*minute;
    const previous=cache[0]?.t===start&&cache.at(-1).t<end?cache.slice(0,-1):[];
    cancel();
    if(Date.now()<retryAt){note('Минутные данные временно недоступны. Повторим позже.',true);return}
    const signal=(job=new AbortController()).signal;
    pending=id;note('Загружаем минутные свечи ETHUSDT…');
    load(start+previous.length*minute,end,signal).then(fresh=>{
      if(signal.aborted)return;
      if(Date.now()-now>90000)throw Error();
      cache=previous.concat(fresh);
      if(cache[1441]?.o!==Math.round(fill*100))throw Error();
      active={id,t,d,now,last:Math.min(23,(end-t)/step),latest:!selected,ended};
      display();
    }).catch(()=>{
      if(signal.aborted)return;
      active=null;cache=[];retryAt=Math.max(retryAt,Date.now()+30000);
      note('Не удалось сверить минутные свечи Binance. Прогноз недоступен.',true);
    }).finally(()=>{if(!signal.aborted)pending=''});
  }
  button.onclick=()=>{
    if(!panel.hidden){close();return}
    panel.hidden=false;button.setAttribute('aria-expanded','true');
    openJournal();update();
  };
  $('labClose').onclick=()=>{close();button.focus()};
  $('labSwitch').onclick=()=>$('1h').click();
  $('labRetry').onclick=()=>{if(retryAt-Date.now()<=30000)retryAt=0;update()};
  entry.onchange=()=>{selected=Number(entry.value);age=null;update()};
  $('labLast').onclick=()=>{selected=0;age=null;update()};
  slider.oninput=()=>{if(active){age=Number(slider.value);display()}};
  $('labFollow').onclick=()=>{if(active){age=null;display()}};
  // Read-only scenario for the inspector. Never select a lab entry, save
  // a forecast, settle the journal or overwrite the lab's own request.
  async function preview(t,d,fill,end,signal,previous){
    if(Date.now()<retryAt)throw Error();
    const start=t-1441*minute;
    const usable=cache[0]?.t===start&&cache.at(-1)?.t>=end;
    const prefix=previous?.[0]?.t===start&&previous.at(-1)?.t<end?previous.slice(0,-1):[];
    const bars=usable?cache:prefix.concat(await load(start+prefix.length*minute,end,signal));
    if(signal.aborted||bars[1441]?.o!==Math.round(fill*100))throw Error();
    return {bars,forecast:RiskLab.predict(bars,t,d,end)};
  }
  return {update,preview};
}
