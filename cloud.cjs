// SPDX-License-Identifier: MPL-2.0
'use strict';
const TR=require('./core.js');
const {notification,binance}=require('./monitor.cjs');
const {button}=require('./links.js');
const {client,groups}=require('./telegram.cjs');
const quarter=TR.intervals['15m'];
const topic='eth-watch';
const intervals=Object.entries(TR.intervals);

function settings(env){
  if(env.VERCEL_ENV!=='production')return null;
  const token=env.TELEGRAM_BOT_TOKEN?.trim();
  const id=env.TELEGRAM_CHAT_ID?.trim();
  if(!token&&!id)return null;
  if(!token||!id||!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id))||Number(id)<=0){
    throw Error('Нужны TELEGRAM_BOT_TOKEN и положительный TELEGRAM_CHAT_ID личного чата.');
  }
  client(token); // Validate without sending anything, including during build.
  const group=env.RATING_GROUP?.trim()||'All';
  if(!Object.hasOwn(groups,group))throw Error('RATING_GROUP должен быть All, MAs или Oscillators.');
  return {token,chat:Number(id),group};
}

// A single schedule seeds overlapping windows. A quarter-hour which
// coincides with a 1h/4h open gets independent jobs for each timeframe.
// Deduplication keys are stable even across repeated scheduler deliveries.
function plan(now,built){
  const jobs=[];
  if(now>=built && now-built<2*3600000){
    jobs.push({payload:{kind:'ready'},key:'ready-'+built,at:now,ttl:10800});
  }
  const start=Math.floor(now/quarter)*quarter;
  for(let t=start;t<=start+3*quarter;t+=quarter){
    if(t<built)continue;
    intervals.forEach(([tf,step],i)=>{
      if(t%step===0){
        jobs.push({payload:{kind:'check',tf,t},key:tf+'-'+t,at:t+5000+i*4000,ttl:5400});
      }
    });
  }
  return jobs;
}
async function market(query,tf,expected){
  const [info,time]=await Promise.all([query('exchangeInfo',{symbol:'ETHUSDT'}),query('time')]);
  const tick=Number(info.symbols?.find(s=>s.symbol==='ETHUSDT')?.filters?.find(f=>f.filterType==='PRICE_FILTER')?.tickSize);
  const now=Number(time.serverTime);
  if(!(tick>0)||!Number.isFinite(tick)||!Number.isSafeInteger(now))throw Error('Неполные метаданные Binance.');
  if(expected!=null && now>=expected+quarter)return null;
  const ds=await TR.sync(query,tf,null,now);
  if(!ds.live||ds.b.length<201||(expected!=null&&ds.b.at(-1).t!==expected)){
    throw Error('Свеча Binance ещё не доступна.');
  }
  return {ds,tick};
}

// Only the private queue can invoke the handler. Never accept recipients,
// tokens, request URLs or Telegram text supplied in a queue message.
function consumer({env,built,send,clock=Date.now,query=binance,connect=client,log=console.log}){
  return async message=>{
    const cfg=settings(env);
    if(!cfg)return;
    const now=clock();
    if(message?.name==='eth-candles'&&message.source==='static'){
      const scheduled=Date.parse(message.scheduledAt);
      if(!Number.isFinite(scheduled)||now-scheduled>3600000)return;
      for(const job of plan(now,built)){
        await send(topic,job.payload,{idempotencyKey:job.key,retentionSeconds:job.ttl,
          delaySeconds:Math.max(0,Math.ceil((job.at-clock())/1000))});
      }
      log('ETHUSDT · проверки запланированы.');
      return;
    }
    const tell=(text,reply_markup)=>connect(cfg.token)('sendMessage',{chat_id:cfg.chat,text,reply_markup});
    if(message?.kind==='ready'){
      if(now-built>=3*3600000)return;
      const [closed]=await Promise.all(intervals.map(async ([tf])=>{
        const {ds,tick}=await market(query,tf);
        if(!Number.isFinite(TR.analyze(ds,cfg.group,tick).scores.at(-1)?.[cfg.group])){
          throw Error('Не рассчитан рейтинг '+tf);
        }
        return ds.b.at(-2).t;
      }));
      await tell('✅ ETHUSDT · Vercel подключён\nПолучены свечи Binance Spot. Монитор отслеживает 15 мин, 1 ч и 4 ч. '+groups[cfg.group]+'.\nОповещения о входах, выходах и разворотах включены.',
        {inline_keyboard:[[button('15m',cfg.group,'bar',closed,'Открыть график')]]});
      log('Самопроверка пройдена · Telegram принял сообщение.');
      return;
    }
    if(message?.kind!=='check')throw Error('Неизвестная задача.');
    const {tf,t}=message;
    if(!Object.hasOwn(TR.intervals,tf)||!Number.isSafeInteger(t)||t%TR.intervals[tf])throw Error('Некорректная свеча.');
    if(t<built||now-t>=quarter)return;
    if(t>now)throw Error('Свеча ещё не открылась.');
    const result=await market(query,tf,t);
    if(!result)return;
    const {ds,tick}=result;
    const m=TR.analyze(ds,cfg.group,tick);
    const signal=notification(tf,m,t-TR.intervals[tf],cfg.group,tick,'Europe/Bucharest');
    if(signal&&clock()-t<quarter){
      await tell(signal.text,signal.reply_markup);
      log(tf+' · сигнал отправлен');
    }else log(tf+' · проверено');
  };
}

function retry(error,{deliveryCount}){
  console.error('ETHUSDT · '+error.message);
  if(deliveryCount>=6||[400,401,403,404].includes(error.code))return {acknowledge:true};
  return {afterSeconds:Math.max(Math.min(120,5*2**deliveryCount),Math.ceil((error.wait||0)/1000))};
}
module.exports={settings,plan,consumer,retry};
