// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {monitor,entry}=require('./monitor.cjs');
const {client,recipient,store,setup}=require('./telegram.cjs');
const TR=require('./core.js');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

const t=Date.UTC(2026,0,1,8);
function fixture(){
  const records={},sent=[],config={id:'test-pair',chat:456789,group:'All'};
  const env={now:t-100,config,sent,records,fail:false};
  env.db={
    read:k=>records[k]?JSON.parse(records[k]):null,
    write:(k,v)=>{records[k]=JSON.stringify(v)}
  };
  env.query=async(name,p)=>{
    if(name==='time')return {serverTime:env.now};
    if(name==='exchangeInfo')return {symbols:[{symbol:'ETHUSDT',filters:[{filterType:'PRICE_FILTER',tickSize:'0.01'}]}]};
    a.equal(p.symbol,'ETHUSDT');
    if(env.broken===p.interval)throw Error('Missing interval');
    const step=TR.intervals[p.interval];
    return Array.from({length:260},(_,i)=>{
      const time=t+(i-210)*step;
      const x=i<=208?100:p.interval==='4h'?90:110;
      return [time,x,x+1,x-1,x,20,time+step-1];
    }).filter(r=>r[0]<=p.endTime).slice(-p.limit);
  };
  env.tg=async (method,data)=>{
    if(env.fail)throw Object.assign(Error('Retry later'),{wait:60000});
    a.equal(method,'sendMessage');a.equal(data.chat_id,config.chat);
    a.equal(data.reply_markup.inline_keyboard[0].at(-1).text,'Открыть сигнал');
    sent.push(data.text);
  };
  env.start=()=>monitor({...env,clock:()=>env.now,log(){}});
  return env;
}
test('One chart entry per timeframe, never on a forming signal, no repeats after restart',async()=>{
  const env=fixture(),m=env.start();
  await m.cycle();
  a.equal(env.sent.length,0);
  env.now=t+100;
  await m.cycle();
  a.equal(env.sent.length,3);
  a.match(env.sent[0],/ЛОНГ .*15 мин/);
  a.match(env.sent[1],/ЛОНГ .*1 час/);
  a.match(env.sent[2],/ШОРТ .*4 часа/);
  a.match(env.sent[0],/Начальный стоп/);
  const s=m.snapshot();
  a.deepEqual(Object.keys(s).sort(),['errors','group','sendError','series','tick']);
  a.equal(TR.analyze(s.series['4h']).rows.at(-1).entry,-1);
  await m.cycle();await env.start().cycle();
  a.equal(env.sent.length,3);
});
test('No backfill on first startup or after re-pairing',async()=>{
  const env=fixture();
  env.now=t+100;await env.start().cycle();
  env.config.id='new-chat';await env.start().cycle();
  a.equal(env.sent.length,0);
});
test('Reversal uses the previous rating and initial ATR, not intrabar prices',()=>{
  const m={b:[{}, {t,o:110,h:150}],live:true,updated:t+50,
    rows:[{d:-1},{entry:1,d:0}],scores:[{MAs:0.6}],vol:[3]};
  const event=entry('1h',m,t-3600000,'MAs',.01);
  a.match(event.text,/Разворот/);a.match(event.text,/101,00 USDT/);
  a.equal(entry('1h',m,t,'MAs',.01),null);
});
test('Rate limits defer sending; undelivered signals survive restart',async()=>{
  const env=fixture(),m=env.start();
  await m.cycle();env.now=t;env.fail=true;
  await m.cycle();
  a.ok(env.db.read('history-4h.json').pending);
  env.fail=false;env.now+=15000;await m.cycle();
  a.equal(env.sent.length,0);
  env.now+=45001;await env.start().cycle();
  a.equal(env.sent.length,3);
  a.equal(env.db.read('history-4h.json').pending,null);
});
test('No stale alerts after a long sleep',async()=>{
  const env=fixture(),m=env.start();
  await m.cycle();env.now=t;env.fail=true;
  await m.cycle();
  env.fail=false;env.now+=900000;
  await env.start().cycle();
  a.equal(env.sent.length,0);
  a.equal(env.db.read('history-4h.json').pending,null);
});
test('An unavailable timeframe does not block the others',async()=>{
  const env=fixture(),m=env.start();
  await m.cycle();env.now=t+1;env.broken='1h';
  await m.cycle();a.equal(env.sent.length,2);a.ok(m.snapshot().errors['1h']);
  env.broken=null;await m.cycle();a.equal(env.sent.length,3);
});
test('Only a direct private /start with the pairing code is accepted',()=>{
  const msg={chat:{id:15,type:'private'},from:{id:15},text:'/start ok'};
  const changes=[{from:{id:8}},{chat:{id:15,type:'group'}},{text:'/start'},{text:'/start wrong'},{forward_origin:{}}];
  a.equal(recipient(changes.map(x=>({message:{...msg,...x}})),'ok'),undefined);
  a.equal(recipient([{message:msg}],'ok').id,15);
});
test('Telegram failures hide secrets and propagate retry_after',async()=>{
  const token='99:'+('x'.repeat(24));
  const call=client(token,async url=>{throw Error(url)});
  await a.rejects(call('getMe'),err=>!err.message.includes(token));
  const limited=client(token,async()=>({ok:false,json:async()=>({error_code:429,parameters:{retry_after:35},description:token})}));
  await a.rejects(limited('sendMessage'),err=>err.wait===35000&&!err.message.includes(token));
});
test('Confirmation required for pairing and test message; saved settings are reusable',async ctx=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'ratings-'));
  ctx.after(()=>fs.rmSync(folder,{recursive:true,force:true}));
  const db=store(folder), token='1:'+('x'.repeat(30));
  let code,count=0;
  ctx.mock.method(console,'log',s=>{if(s.includes('?start='))code=s.split('?start=')[1]});
  const connect=()=>async method=>{
    if(method==='getMe')return {username:'my_test_bot'};
    if(method==='getWebhookInfo')return {url:''};
    if(method==='getUpdates')return [{message:{from:{id:7},chat:{id:7,type:'private'},text:'/start '+code}}];
    if(method==='sendMessage')count++;
  };
  const pair=yes=>{
    const answers=[token,'',yes];
    return setup(db,true,async()=>answers.shift(),connect);
  };
  await a.rejects(pair(''),/отменена/);
  a.equal(count,0);a.equal(db.read('telegram.json'),null);
  const saved=await pair('y');
  a.equal(count,1);a.equal(saved.group,'All');a.equal(saved.chat,7);
  a.deepEqual(await setup(db),saved);
  if(process.platform!=='win32')a.equal(fs.statSync(path.join(folder,'telegram.json')).mode&0o777,0o600);
});
test('Local stop waits for candle confirmation, then survives a restart without resend',async()=>{
  const env=fixture(),query=env.query;
  env.query=async(name,p)=>{
    const result=await query(name,p);
    if(name==='klines'&&p.interval==='15m'){
      const candle=result.find(row=>row[0]===t);
      if(candle)candle[3]=90;
    }
    return result;
  };
  const m=env.start();
  await m.cycle();env.now=t+1000;await m.cycle();
  a.doesNotMatch(env.sent.join(''),/ВЫХОД/);
  env.now+=900000;await m.cycle();
  a.match(env.sent[3],/ВЫХОД ИЗ ЛОНГА/);
  await env.start().cycle();a.equal(env.sent.length,4);
});
