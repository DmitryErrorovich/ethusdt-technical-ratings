// SPDX-License-Identifier: MPL-2.0
// Passive observations of the EntryCheck plan. The 15m state owns the outcome.
// A minute opening is distinct from a live trade and from the user's own fill.
(function(root){
  'use strict';
  const M=60000,Q=15*M,flags={repeat09:true,price10:true,retest11:true,post11:true,hold13:true};
  const costs={feeInBp:5,feeOutBp:5,slipInBp:2,slipOutBp:2};
  const clock=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const requireMatch=ok=>{if(!ok)throw Error('Несогласованные данные USD-M')};
  function context(feed,state,live,allowHour){
    const {t,d,C,tp,stop,end}=state;
    const id=['ETHUSDT','1h','All',t,d,C,tp,stop].join('/');
    const plan={id,t,d,C,tp,stop,signalMarket:'Spot',symbol:'ETHUSDT',kind:'all',interval:'1h',ttl:360};
    const host={id,status:!end?'open':end.both?'both':end.out};
    if(end?.how==='time')host.finalAt=360;
    if(end?.how==='gap')host.finalAt=end.i*15;
    return {feed,state,plan,host,live,allowHour};
  }
  // Reject data for another quarter, a partial series or a historical cursor
  // accidentally returning a newer bar. Only the opening of the last row is used.
  function reconcile(ctx,raw,at,received){
    const {plan:p,state:s,feed}=ctx;
    requireMatch(raw.t===p.t&&raw.interval==='1m'&&raw.market==='USD-M'&&raw.symbol===p.symbol&&
      Number.isSafeInteger(raw.at)&&Number.isSafeInteger(raw.served)&&Number.isSafeInteger(raw.asOf)&&
      Array.isArray(raw.bars)&&Array.isArray(raw.timestamps)&&raw.bars.length===raw.timestamps.length&&
      raw.at-p.t===raw.bars.length*M&&raw.bars.length<=420&&raw.served>=raw.asOf);
    if(at===null){
      requireMatch(raw.asOf===raw.served&&received>=raw.at&&received<raw.at+M&&raw.served<=received+5000&&
        (!s.live||Math.floor(raw.at/M)===Math.floor(s.at/M)));
    }else requireMatch(raw.at===at&&raw.asOf===at);
    const groups=new Map(feed.b.filter(r=>r.t>=p.t&&r.t<=s.t+s.step*Q).map(r=>[r.t,r]));
    const opening=i=>i===raw.bars.length?raw.open:raw.bars[i]?.[0];
    const equal=(n,cents)=>Number.isInteger(cents)&&Math.abs(n*100-cents)<1e-6;
    for(let i=0;i<Math.min(s.step+1,24);i++){
      const row=groups.get(p.t+i*Q),start=15*i;
      requireMatch(row&&equal(row.o,opening(start)));
      if(i===s.step)break;
      const group=raw.bars.slice(start,start+15);
      requireMatch(group.length===15&&equal(row.c,group[14][3])&&
        equal(row.h,Math.max(...group.map(x=>x[1])))&&equal(row.l,Math.min(...group.map(x=>x[2]))));
    }
    return {...raw,id:p.id,d:p.d};
  }
  function create(get,refresh){
    const slow=get('Repeat08'),minute=get('Minute13'),line=get('Line08'),body=get('MinuteBody');
    const status=get('MinuteStatus'),facts=get('MinuteFacts'),retry=get('MinuteRetry'),hour=get('MinuteHour');
    const nav=get('MinuteNav'),cursor=get('MinuteCursor'),prev=get('PrevMinute'),next=get('NextMinute');
    const memories=new Map();
    let ctx=null,job=null,last=null,record=null,extra=false,timer,timeout;
    const blank=()=>{facts.replaceChildren();nav.hidden=retry.hidden=hour.hidden=true;status.textContent=''};
    function cancel(){
      clearTimeout(timer);clearTimeout(timeout);
      job?.abort();job=null;last=null;blank();
    }
    function clear(){
      ctx=null;extra=false;cancel();record=null;
      body.hidden=line.hidden=true;line.textContent='';
    }
    function coarse(){
      const hint=ctx&&slow.checked&&!minute.checked&&root.EntryRepeat08?.read({
        market:'USD-M',enabled:true,feed:ctx.feed,state:ctx.state,now:Date.now()
      });
      line.textContent=ctx&&slow.checked&&!minute.checked?
        hint?.text||root.EntryRepeatHistory?.describe(ctx.feed,ctx.state)||
        'На выбранном открытии нового повторного подхода не отмечено.':'';
      line.hidden=!line.textContent;
    }
    function warn(message){
      blank();status.textContent=message;retry.hidden=false;
    }
    function saved(id){
      if(memories.has(id))return memories.get(id);
      try {return JSON.parse(root.sessionStorage.getItem('entry-facts/v1/'+id))} catch {return null}
    }
    function remember(locked){
      memories.set(locked.id,locked);
      if(memories.size>48)memories.delete(memories.keys().next().value);
      try {root.sessionStorage.setItem('entry-facts/v1/'+locked.id,JSON.stringify(locked))} catch {}
    }
    function display(v,f,index=null){
      const {plan,live,allowHour}=ctx;
      const end=v.after?.done?v.after.end:f.bars.length;
      const start=v.locked?.finalAt??15;
      blank();
      const history=!live||!!v.after?.done;
      if(history&&end>start){
        nav.hidden=false;
        const i=Math.max(start,Math.min(end,index??last.cursor??end));
        cursor.min=start;cursor.max=end;cursor.value=last.cursor=i;
        cursor.setAttribute('aria-valuetext','+'+i+' мин от сигнала');
        prev.disabled=i<=start;next.disabled=i>=end;
        if(i<end){
          // Rebuild a strictly shorter prefix. A completed plan can only
          // rewind to the first known result, never to a new entry.
          const at=plan.t+i*M;
          const prefix={...f,bars:f.bars.slice(0,i),open:f.bars[i][0],at,asOf:at,timestamps:f.timestamps.slice(0,i)};
          const slice=root.EntryObserver.createMonitor(plan,flags,costs,v.locked??null)(prefix,at);
          requireMatch(slice.status===v.status);
          v=slice;f=prefix;
        }
      }
      const elapsed=v.after?.done?v.after.end:f.bars.length;
      const stamp=clock(plan.t+elapsed*M);
      const begin=plan.t+start*M;
      const day=new Date(begin).toLocaleDateString('ru-RU',{day:'2-digit',month:'2-digit'});
      status.textContent=v.after?
        'История цены после первого плана · '+day+' · '+clock(begin)+'–'+stamp+
        (v.after.done?' · итог часа':history?' · просмотр':' · наблюдение идёт'):
        (live?'USD-M · 1 мин':'История USD-M · 1 мин')+' · '+stamp+(live?' · получено '+clock(last.received):'');
      root.EntryFactsView.render(facts,v,plan,f);
      if(!live&&allowHour&&v.after){
        const until=plan.t+v.after.end*M;
        hour.hidden=!extra&&(last.view.after.done||until>Date.now());
        hour.textContent=extra?'К моменту оценки':'Показать час после плана';
      }
    }
    function schedule(){
      clearTimeout(timer);
      if(!ctx?.live||last?.view?.after?.done||!minute.checked)return;
      const until=last?.view?.validUntil??(Math.floor(Date.now()/M)+1)*M;
      timer=setTimeout(()=>{
        if(!ctx?.live||!minute.checked)return;
        last=null;blank();status.textContent='Обновляем минуту…';
        // Validate the host again before showing another opening.
        if(!document.hidden)refresh();
        else warn('Вкладка была неактивна. Нужна свежая проверка.');
      },Math.max(1,until-Date.now()));
    }
    function accept(raw,at,received){
      const f=reconcile(ctx,raw,at,received),{plan,host,state,live}=ctx;
      const v=record.run(f,raw.asOf,host);
      if(v.status==='unknown'||v.status==='off')throw Error('Минутный расчёт недоступен');
      if(v.locked){
        const end=state.end;
        requireMatch(end&&v.locked.final===host.status&&
          (host.finalAt!==undefined?v.locked.finalAt===host.finalAt:
            v.locked.finalAt>end.i*15&&v.locked.finalAt<=(end.i+1)*15));
        if(live)remember(v.locked);
      }
      last={f,view:v,received,tag:record.tag};
      display(v,f);schedule();
    }
    async function request(){
      if(!ctx||!minute.checked)return;
      const {plan:p,live,state,host}=ctx;
      const now=Date.now(),max=p.t+420*M;
      let at=live?(now>=max?max:null):state.at;
      if(extra&&last?.view?.after)at=p.t+last.view.after.end*M;
      const period=at??Math.floor(now/M)*M;
      const tag=[p.id,period,live,host.status,extra].join('|');
      if(live&&state.live&&Math.floor(state.at/M)!==Math.floor(now/M)){
        cancel();warn('Ждём котировку текущей минуты.');schedule();return;
      }
      if(job?.tag===tag)return;
      if(last?.tag===tag||live&&last?.view?.after?.done&&last.view.locked.id===p.id&&host.status===last.view.locked.final){
        display(last.view,last.f);return;
      }
      cancel();
      if(!record||record.id!==p.id||record.live!==live||!live&&period<record.period){
        record={id:p.id,live,run:root.EntryObserver.createLiveMonitor(p,flags,costs,live?saved(p.id):null)};
      }
      record.tag=tag;record.period=period;
      const req=job=new AbortController();req.tag=tag;
      const params=new URLSearchParams({symbol:p.symbol,from:p.t,minutes:1});
      if(at!==null)params.set('at',at);
      status.textContent='Сверяем минутные свечи USD-M…';
      timeout=setTimeout(()=>req.abort(),9000);
      try{
        const res=await fetch('/api/contract?'+params,{signal:req.signal,cache:'no-store'});
        if(!res.ok)throw Error();
        const raw=await res.json();
        if(job!==req)return;
        if(req.signal.aborted)throw Error();
        accept(raw,at,Date.now());
      }catch{
        if(job===req){
          last=null;extra=false;
          warn('Минутные данные USD-M недоступны или расходятся со снимком. Оценка 15 мин сохранена.');
          schedule();
        }
      }finally{
        if(job===req){job=null;clearTimeout(timeout)}
      }
    }
    function redraw(){
      if(!ctx)return;
      coarse();body.hidden=!minute.checked;
      if(!minute.checked){cancel();extra=false;record=null;return}
      request().catch(()=>{if(ctx&&minute.checked)warn('Минутная оценка недоступна.')});
    }
    function show(feed,state,live,allowHour){
      const next=context(feed,state,live,allowHour);
      if(ctx&&(next.plan.id!==ctx.plan.id||next.live!==ctx.live||(!live&&next.state.at!==ctx.state.at)))clear();
      ctx=next;redraw();
    }
    function move(index){
      if(nav.hidden||!ctx||!last||(ctx.live&&!last.view.after?.done)||!minute.checked)return;
      try {display(last.view,last.f,index)}
      catch {warn('Нет доступных данных на этой минуте.')}
    }
    cursor.oninput=()=>move(Number(cursor.value));
    prev.onclick=()=>move(Number(cursor.value)-1);
    next.onclick=()=>move(Number(cursor.value)+1);
    slow.checked=minute.checked=false;
    slow.onchange=()=>{if(slow.checked)minute.checked=false;redraw()};
    minute.onchange=()=>{if(minute.checked)slow.checked=false;redraw()};
    hour.onclick=()=>{if(!ctx||hour.hidden)return;extra=!extra;redraw()};
    retry.onclick=()=>{if(ctx?.live)refresh();else redraw()};
    return {show,clear};
  }
  root.EntryFacts=Object.freeze({create,context,reconcile});
})(globalThis);
