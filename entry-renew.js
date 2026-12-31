// SPDX-License-Identifier: MPL-2.0
// Read-only rolling references after Entry 07. No orders, fills or strategy writes.
(function(root){
  'use strict';
  const Plan=typeof module!=='undefined'&&module.exports?require('./entry-plan.js'):root.EntryPlan;
  const M=60000,N=360;
  const check=ok=>{if(!ok)throw Error('Неполный ряд ETHUSDT USD-M')};
  const cents=p=>Number.isSafeInteger(p)&&p>0&&p<=20000000;
  function bar(row){
    check(Array.isArray(row)&&row.length===4&&row.every(cents));
    const [o,h,l,c]=row;
    check(h>=Math.max(o,c)&&l<=Math.min(o,c));
  }
  // Prices in cents. Index i is the opening of minute i, not its close.
  function calculate(state,bars,active){
    const {d,end}=state;
    check((d===1||d===-1)&&end&&Array.isArray(bars));
    bar(active);
    for(const x of state.trail??[]){
      const i=x.i*15;
      check((i===bars.length?active:bars[i])?.[0]===x.p);
    }
    let cycle=0,start=0,C,tp,stop,firstAt=null;
    function anchor(i,o){
      start=i;C=o;
      tp=Math.floor((C*(100+d)+50)/100);
      stop=Math.floor((C*(100-d)+50)/100);
      check(d*(tp-C)>0&&d*(C-stop)>0);
      if(!i)check(C===state.C&&tp===state.tp&&stop===state.stop);
      else cycle++;
    }
    function finish(i,out,how){
      if(cycle)return;
      // The 15m plan remains authoritative. Never rewrite an ambiguous 15m result.
      if(end.how==='time')check(how==='time'&&i===N&&end.out==='time');
      else{
        check(out!=='time'&&(out===end.out||end.both&&end.out==='unknown'));
        if(end.how==='gap')check(how==='gap'&&i===end.i*15);
        else check(['bar','live'].includes(end.how)&&Math.floor(i/15)===end.i&&!(how==='gap'&&i%15===0));
      }
      firstAt=i+Number(how==='bar');
    }
    let next=true;
    for(let i=0;i<=bars.length;i++){
      const row=i===bars.length?active:bars[i];
      bar(row);
      const [o,h,l]=row;
      if(next){anchor(i,o);next=false}
      else if(i-start===N){finish(i,'time','time');anchor(i,o)}
      else if(d*(o-stop)<=0||d*(o-tp)>=0){
        finish(i,d*(o-stop)<=0?'sl':'tp','gap');
        anchor(i,o);
      }
      const hitTp=d===1?h>=tp:l<=tp,hitStop=d===1?l<=stop:h>=stop;
      if(hitTp||hitStop){
        finish(i,hitTp&&hitStop?'unknown':hitTp?'tp':'sl','bar');
        if(i===bars.length)return {status:'waiting',start,cycle,firstAt};
        next=true;
      }
    }
    check(cycle>0);
    const price=active[3];
    const quote=Plan.evaluate({d,target:tp/100,stop:stop/100,tick:.01,minR:1,qty:1,leverage:1,
      feeIn:5,feeOut:5,slipIn:2,slipOut:2},price/100);
    check(quote?.inside&&quote.risk>0&&quote.limit!==null);
    const k=bars.length-bars.length%15,window=bars.slice(k-15,k);
    const width=k?Math.max(...window.map(b=>b[1]))-Math.min(...window.map(b=>b[2])):0;
    return {status:'ready',start,cycle,C,tp,stop,price,quote,firstAt,near:d*(price-stop)<=width};
  }
  // Page by UTC hours. An old signal can be much older than the 6h plan.
  // Cache only complete pages for this one signal. The last page always comes
  // from the exchange, with a timestamped trade and the current minute's range.
  async function load(ctx,signal){
    const t=ctx.state.t,now=Date.now(),count=Math.floor((now-t)/(N*M));
    check(Number.isSafeInteger(count)&&count>=0);
    async function page(index,live){
      const from=t+index*N*M;
      const params=new URLSearchParams({symbol:'ETHUSDT',from,minutes:1});
      if(live)params.set('latest',1);
      else params.set('at',from+N*M);
      const res=await fetch('/api/contract?'+params,{signal,cache:'no-store'});
      check(res.ok);
      const raw=await res.json(),received=Date.now();
      check(!signal.aborted&&raw.symbol==='ETHUSDT'&&raw.market==='USD-M'&&raw.interval==='1m'&&
        raw.t===from&&Number.isSafeInteger(raw.served)&&raw.served<=received+5000&&
        Array.isArray(raw.bars)&&Array.isArray(raw.timestamps)&&raw.bars.length===raw.timestamps.length&&
        raw.at===from+raw.bars.length*M&&raw.timestamps.every((v,i)=>v===from+i*M)&&cents(raw.open));
      raw.bars.forEach(bar);
      if(!live){
        check(raw.bars.length===N&&raw.asOf===raw.at&&raw.served>=raw.at);
      }else{
        bar(raw.active);
        check(raw.bars.length<N&&raw.active[0]===raw.open&&raw.served===raw.asOf&&
          raw.served>=raw.at&&raw.served<raw.at+M&&received>=raw.at&&received<raw.at+M&&
          Number.isSafeInteger(raw.quoteAt)&&raw.quoteAt>=raw.at&&raw.quoteAt<raw.at+M&&
          raw.quoteAt<=raw.served+5000&&raw.quoteAt<=received+5000);
      }
      return raw;
    }
    const pages=ctx.pages.slice();
    let i=pages.length;
    async function worker(){
      while(i<count){
        check(!signal.aborted);
        const index=i++;
        pages[index]=await page(index,false);
      }
    }
    // Only commit a complete batch. Aborted jobs cannot alter a later refresh.
    await Promise.all([worker(),worker(),worker()]);
    check(!signal.aborted);
    const tail=await page(count,true);
    check(!signal.aborted);
    const bars=[];
    let opening=null;
    for(const part of [...pages,tail]){
      check(part.t===t+bars.length*M&&(!opening||opening===(part.bars[0]?.[0]??part.open)));
      bars.push(...part.bars);opening=part.open;
    }
    const last=ctx.last;
    if(last){
      check(tail.quoteAt>=last.quoteAt&&bars.length>=last.bars.length&&
        last.bars.every((b,i)=>b.every((v,j)=>v===bars[i][j])));
      const next=bars[last.bars.length]??tail.active;
      check(last.active[0]===next[0]&&last.active[1]<=next[1]&&last.active[2]>=next[2]);
    }
    // Cross-check each completed 15m interval used by the original plan.
    const host=new Map(ctx.feed.b.map(b=>[b.t,b]));
    for(let i=0;i<Math.min(24,ctx.state.step);i++){
      const group=bars.slice(i*15,i*15+15),b=host.get(t+i*15*M);
      check(group.length===15&&b&&Math.round(100*b.o)===group[0][0]&&Math.round(100*b.c)===group[14][3]&&
        Math.round(100*b.h)===Math.max(...group.map(x=>x[1]))&&Math.round(100*b.l)===Math.min(...group.map(x=>x[2])));
    }
    const result=calculate(ctx.state,bars,tail.active);
    ctx.pages=pages;
    ctx.last={bars,quoteAt:tail.quoteAt,active:tail.active};
    return {result,at:tail.at,quoteAt:tail.quoteAt};
  }
  function create(get,point){
    const el=name=>get('Renew'+name);
    const text=(name,str)=>{el(name).textContent=str};
    const px=x=>x.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
    const stamp=t=>new Date(t).toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
    const clock=t=>new Date(t).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    let ctx=null,job=null,timer,deadline,paused=false;
    const valid=()=>{
      const p=point(),now=Date.now();
      return ctx&&!paused&&!document.hidden&&p?.current&&!p.closed&&!p.stale&&p.start===ctx.state.t&&
        p.d===ctx.state.d&&p.at>now-90000&&p.at<=now+5000;
    };
    function cancel(){
      clearTimeout(timer);clearTimeout(deadline);timer=deadline=null;
      job?.abort();job=null;
    }
    function clear(){
      cancel();ctx=null;el('').hidden=true;el('Numbers').hidden=true;
    }
    function message(value,retry=false){
      el('Numbers').hidden=true;el('Retry').hidden=!retry;
      text('Live','');text('Text',value);el('').dataset.mood='off';
    }
    function paint({result:r,at,quoteAt}){
      const {t,d}=ctx.state;
      if(r.status==='waiting'){
        message('Уровень затронут. Следующий расчёт начнётся на открытии в '+stamp(at+M)+'.');
        return;
      }
      const {start,C,tp,stop,price,quote:q,near}=r;
      const diff=Math.abs(Math.round(q.limit*100)-price)/100;
      const why=q.pass?'Условие 1 к 1 после расходов выполнено.':
        (q.gain<=0?'Цель не покрывает расходы. ':'')+'Для 1 к 1 нужен '+(d===1?'откат вниз':'возврат вверх')+' на '+px(diff)+' USDT.';
      text('Text',why+(near?' Стоп близко. Запас до него не превышает размах прошлой свечи 15 мин.':''));
      el('').dataset.mood=near?'caution':q.pass?'ok':'wait';
      text('Live','USD-M · '+clock(quoteAt));
      text('Price',px(price/100));text('Goal',px(tp/100));text('Stop',px(stop/100));
      text('Ratio',q.gain<=0?'Нет плюса':!q.pass&&q.ratio>=.995?'< 1,00':px(q.ratio)+' к 1');
      text('Limit','Предел для 1 к 1 '+(d===1?'≤ ':'≥ ')+px(q.limit)+' USDT · до стопа '+px(Math.abs(price-stop)/100)+' USDT.');
      text('Base','Старт '+stamp(t+start*M)+' по '+px(C/100)+' USDT · срок до '+stamp(t+(start+N)*M)+'.');
      text('Net','На 1 ETH после расходов при цели '+(q.gain>0?'+':'')+px(q.gain)+' USDT, при стопе −'+px(q.risk)+' USDT.');
      el('Numbers').hidden=false;el('Retry').hidden=true;
    }
    function idle(){
      cancel();
      message(paused?'Обновление на паузе.':'Ждём свежие данные о сигнале 1 ч.');
    }
    async function refresh(){
      if(!ctx||job)return;
      if(!valid()){idle();return}
      clearTimeout(timer);timer=null;
      const req=job=new AbortController();
      const timeout=setTimeout(()=>req.abort(),24000);
      let delay=15000;
      try{
        const data=await load(ctx,req.signal);
        if(job!==req)return;
        if(!valid()){idle();return}
        const until=Math.min(data.at+M,data.quoteAt+M,point().at+90000);
        check(!req.signal.aborted&&until>Date.now());
        clearTimeout(deadline);
        paint(data);
        deadline=setTimeout(()=>{
          if(!ctx||paused)return;
          message('Обновляем котировку USD-M…');
          if(!job){clearTimeout(timer);timer=setTimeout(()=>{timer=null;refresh()},600)}
        },Math.max(1,until-Date.now()));
        delay=Math.min(delay,until-Date.now()+500);
      }catch{
        if(job===req){
          req.abort();clearTimeout(deadline);
          message('Не удалось сверить минутные данные USD-M. Повторим запрос автоматически.',true);
          delay=10000;
        }
      }finally{
        clearTimeout(timeout);
        if(job===req){
          job=null;
          timer=setTimeout(()=>{timer=null;refresh()},Math.max(500,delay));
        }
      }
    }
    function wake(){
      if(!ctx)return;
      if(!valid())idle();
      else if(!job&&!timer)refresh();
    }
    function show(feed,state){
      const id=[state.t,state.d,state.C,state.tp,state.stop,state.end.i,state.end.out].join('/');
      if(ctx?.id!==id){
        clear();ctx={id,feed,state,pages:[]};el('').hidden=false;
        text('Title','Новый вход сейчас · '+(state.d===1?'лонг':'шорт'));
        message('Проверяем цену и новые уровни USD-M…');
      }else Object.assign(ctx,{feed,state});
      wake();
    }
    el('Retry').onclick=()=>{if(ctx&&!job){message('Проверяем цену USD-M…');refresh()}};
    el('Pause').onclick=()=>{
      paused=!paused;text('Pause',paused?'Возобновить':'Пауза');
      if(!paused)message('Обновляем котировку USD-M…');
      wake();
    };
    document.addEventListener('visibilitychange',wake);
    return {clear,show,wake};
  }
  const api=Object.freeze({calculate,create,load});
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.EntryRenew=api;
})(globalThis);
