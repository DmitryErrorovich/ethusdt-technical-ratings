// SPDX-License-Identifier: MPL-2.0
'use strict';
const TR = require('./core.js');
const {button}=require('./links.js');
const {groups} = require('./telegram.cjs');
const labels={'15m':'15 мин','1h':'1 час','4h':'4 часа'};
const keys=Object.keys(labels);
const maxDelay=15*60*1000;
const price=x=>x.toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:4});
const stamp=(t,timeZone)=>new Date(t).toLocaleString('ru-RU',{timeZone,timeZoneName:'short'});

// A chart triangle is a fill at the next open, derived solely from a closed bar.
// Never use intrabar exits or current (unconfirmed) ratings to decide on a send.
function entry(tf,m,previous,group,tick,timeZone) {
  const i=m.b.length-1, t=m.b[i].t, d=m.rows[i].entry;
  if(previous==null||previous>=t||!d||m.updated-t>=maxDelay||!m.live)return null;
  const score=m.scores[i-1][group], open=m.b[i].o;
  const stop=Math.round((open-d*3*m.vol[i-1])/tick)*tick;
  const reversal=m.rows[i-1].d===-d;
  const side=d===1?'🟢 ЛОНГ':'🔴 ШОРТ';
  const rating=(score>=0?'+':'')+score.toFixed(3).replace('.',',');
  const text=[side+' · ETHUSDT · '+labels[tf],
    (reversal?'Разворот':'Вход')+' в симуляции · Binance Spot',
    stamp(t,timeZone),
    'Рейтинг на закрытии '+rating+' · '+groups[group],
    'Цена открытия '+price(open)+' USDT',
    'Начальный стоп '+price(stop)+' USDT'].join('\n');
  return {t,text};
}

function duration(ms) {
  const minutes=Math.round(ms/60000);
  return [Math.floor(minutes/1440)+' д',Math.floor(minutes%1440/60)+' ч',minutes%60+' мин']
    .filter(x=>!x.startsWith('0 ')).join(' ')||'0 мин';
}

function exitText(tf,m,trade,timeZone) {
  const t=m.b[trade.end].t,elapsed=t-m.b[trade.start].t;
  const reversal=trade.why==='Разворот';
  // OHLC gives a window, not the exact time the stop was hit.
  const span=reversal?duration(elapsed):duration(elapsed)+' — '+duration(elapsed+TR.intervals[tf]);
  const pct=(trade.close-trade.open)/trade.open*trade.d*100;
  const result=(pct>0?'+':'')+price(pct)+'%';
  return ['◆ ВЫХОД ИЗ '+(trade.d>0?'ЛОНГА':'ШОРТА')+' · ETHUSDT · '+labels[tf],
    trade.why+' · симуляция Binance Spot',
    (reversal?'Время выхода ':'Открытие свечи выхода ')+stamp(t,timeZone),
    'Вход '+price(trade.open)+' → выход '+price(trade.close)+' USDT',
    'Результат позиции '+result+' без комиссии',
    'Длительность '+span].join('\n');
}

// One notification per open. Stops on the previous bar become final now;
// reversals fill on the new open and must not be announced again next time.
function notification(tf,m,previous,group,tick,timeZone){
  const i=m.b.length-1, t=m.b[i].t;
  if(i<1||!m.live||previous==null||previous>=t||m.updated-t>=maxDelay)return null;
  const opened=entry(tf,m,previous,group,tick,timeZone);
  const parts=[],buttons=[];
  for(const trade of m.rows[i-1].exits){
    if(trade.why==='Разворот')continue;
    parts.push(exitText(tf,m,trade,timeZone));
    buttons.push(button(tf,group,trade.why==='Стоп'?'stop':'trail',
      m.b[i-1].t,opened?'Открыть выход':undefined));
  }
  if(opened){
    const reversal=m.rows[i].exits.find(trade=>trade.why==='Разворот');
    if(reversal)parts.push(exitText(tf,m,reversal,timeZone));
    parts.push(opened.text);
    buttons.push(button(tf,group,m.rows[i].entry>0?'long':'short',t));
  }
  return parts.length?{t,text:parts.join('\n\n'),reply_markup:{inline_keyboard:[buttons]}}:null;
}

async function binance(name,params={}) {
  const res=await fetch('https://data-api.binance.vision/api/v3/'+name+'?'+new URLSearchParams(params),
    {redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw Object.assign(Error('Binance HTTP '+res.status),
    {wait:[418,429].includes(res.status)?(Number(res.headers.get('Retry-After'))||300)*1000:0});
  return res.json();
}
function monitor({db,config,tg,query=binance,log=console.log,clock=Date.now}) {
  const group=config.group, file=tf=>'history-'+tf+'.json';
  const frames={},errors={},latest={},reload={};
  let sendError='',tick=null,nextSend=0,sendDelay=15000,wait=0,fatal=false;
  for (const tf of keys) {
    const record=db.read(file(tf));
    if (record?.id===config.id) frames[tf]=record;
  }
  function fail(tf,error) {
    wait=Math.max(wait,error.wait||60000);
    if(errors[tf]!==error.message)log(tf+' · '+error.message);
    errors[tf]=error.message;
  }
  // Write pending events and checkpoints together before attempting delivery.
  function persist(tf,record) {
    try {db.write(file(tf),record)}
    catch {
      fatal=true;throw Error('Не удалось сохранить состояние монитора. Проверь диск и перезапусти программу.');
    }
    frames[tf]=record;
  }
  async function update(tf,now){
    const old=frames[tf],last=old?.ds.b.at(-1).t;
    let ds;
    try {
      ds=await TR.sync(query,tf,reload[tf]?null:old?.ds,now);
      if (ds.b.length<201 || ds.b.at(-1).t<last) throw Error('Неполная история свечей.');
    } catch(e){reload[tf]=true;throw e}
    const t=ds.b.at(-1).t;
    if(!old||t>last){
      const ev=old?notification(tf,TR.analyze(ds,group,tick),last,group,tick):null;
      persist(tf,{id:config.id,ds,pending:ev});
      if (!old)log(labels[tf]+' · монитор готов. Ожидаю следующий сигнал.');
    }else frames[tf].ds=ds;
    latest[tf]={...ds,received:clock()};
    delete reload[tf];delete errors[tf];
  }
  async function cycle(){
    if(fatal)throw Error('Монитор остановлен.');
    wait=0;
    let now;
    try{
      if(!tick){
        const data=await query('exchangeInfo',{symbol:'ETHUSDT'});
        const value=Number(data.symbols?.find(m=>m.symbol==='ETHUSDT')?.filters?.find(f=>f.filterType==='PRICE_FILTER')?.tickSize);
        if(!(value>0 && Number.isFinite(value)))throw Error('Нет шага цены ETHUSDT.');
        tick=value;
      }
      now=Number((await query('time')).serverTime);
      if(!Number.isSafeInteger(now)||now<=0)throw Error('Не удалось получить время Binance.');
    }catch(e){
      for(const tf of keys)fail(tf,e);
      return wait;
    }
    const start=clock();
    await Promise.all(keys.map(async tf=>{
      try{await update(tf,now)}
      catch(e){fail(tf,e)}
    }));
    if(fatal)throw Error('Не удалось сохранить историю на диск.');
    for(const tf of keys){
      const record=frames[tf],event=record?.pending;
      if(!event||errors[tf])continue;
      if(now+Math.max(0,clock()-start)-event.t>=maxDelay){
        log('Пропущен устаревший сигнал · '+tf);
        persist(tf,{...record,pending:null});
        continue;
      }
      if(clock()<nextSend)continue;
      try{
        await tg('sendMessage',{chat_id:config.chat,text:event.text,reply_markup:event.reply_markup});
      }catch(e){
        if(sendError!==e.message)log(e.message);
        sendError=e.message;
        nextSend=clock()+Math.max(e.wait||0,sendDelay);
        sendDelay=Math.min(sendDelay*2,120000);
        continue;
      }
      persist(tf,{...record,pending:null});
      sendError='';sendDelay=15000;
      log('Отправлено · '+event.text.split('\n')[0]+' · '+stamp(event.t));
    }
    return Math.max(wait,15000);
  }
  // Do not include any disk records, tokens, chat IDs or Telegram payloads.
  function snapshot(){
    return {group,series:latest,tick,errors,sendError};
  }
  return {cycle,snapshot};
}
module.exports={entry,notification,monitor,binance};
