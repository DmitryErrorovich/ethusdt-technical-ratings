// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const a=require('node:assert/strict');
const {settings,plan,consumer,retry}=require('./cloud.cjs');
const TR=require('./core.js');
const {readFileSync}=require('node:fs');
const time=Date.UTC(2026,0,1,8),quarter=900000;
const env={VERCEL_ENV:'production',TELEGRAM_CHAT_ID:'1420587',TELEGRAM_BOT_TOKEN:'13:'+'k'.repeat(27)};
const built=time-quarter;
function fixture(){
  const tasks=new Map(),sent=[];
  const f={now:time+20000,tasks,sent};
  f.call=consumer({
    env,built,clock:()=>f.now,log(){},
    connect:key=>{
      a.equal(key,env.TELEGRAM_BOT_TOKEN);
      return async (op,p)=>{
        a.equal(op,'sendMessage');
        a.equal(p.chat_id,Number(env.TELEGRAM_CHAT_ID));
        const keyboard=p.reply_markup.inline_keyboard[0];
        a.ok(!JSON.stringify(keyboard).includes(env.TELEGRAM_CHAT_ID));
        a.equal(keyboard.at(-1).text,p.text.startsWith('✅')?'Открыть график':'Открыть сигнал');
        sent.push(p.text);
      };
    },
    send:async(topic,message,opts)=>{
      a.equal(topic,'eth-watch');
      a.ok(opts.delaySeconds>=0&&opts.delaySeconds<opts.retentionSeconds);
      a.ok(!JSON.stringify(message).includes(env.TELEGRAM_CHAT_ID));
      tasks.set(opts.idempotencyKey,message);
    },
    query:async(name,p)=>{
      if(name==='time')return {serverTime:f.now};
      if(name==='exchangeInfo')return {symbols:[{symbol:'ETHUSDT',filters:[{filterType:'PRICE_FILTER',tickSize:'.01'}]}]};
      const step=TR.intervals[p.interval];
      return Array.from({length:211},(_,i)=>{
        const t=time+(i-210)*step;
        const x=i<=208?100:p.interval==='4h'?90:110;
        return [t,x,x+1,x-1,x,1,t+step-1];
      }).filter(x=>x[0]<=p.endTime).slice(-p.limit);
    }
  });
  return f;
}
test('No preview alerts, no setup required for chart, no invalid destinations',()=>{
  a.equal(settings({...env,VERCEL_ENV:'preview'}),null);
  a.equal(settings({VERCEL_ENV:'production'}),null);
  for(const id of [undefined,'-12','12e3','0','@user','1234567890123456789']){
    a.throws(()=>settings({...env,TELEGRAM_CHAT_ID:id}));
  }
  a.equal(settings(env).group,'All');
  a.throws(()=>settings({...env,RATING_GROUP:'__proto__'}));
});
test('Vercel schedule and queue triggers match the consumer',()=>{
  const cfg=JSON.parse(readFileSync(__dirname+'/vercel.json','utf8'));
  a.equal(cfg.schedules['eth-candles'].schedule,'*/30 * * * *');
  a.equal(cfg.functions['api/pulse.js'].experimentalTriggers[0].topic,cfg.schedules['eth-candles'].topic);
});
test('Scheduled checks cover UTC boundaries in advance despite 15-minute jitter',()=>{
  const keys=new Set();
  for(let i=-2;i<96;i+=2){
    const jobs=plan(time+i*quarter+quarter-1,time-86400000);
    for(const j of jobs)if(j.at>time+(i+1)*quarter)keys.add(j.key);
  }
  for(let i=0;i<96;i++)for(const [tf,step] of Object.entries(TR.intervals)){
    const t=time+i*quarter;
    if(t%step===0)a.ok(keys.has(tf+'-'+t));
  }
});
test('Duplicate planner runs publish the same keys, one welcome per build',async()=>{
  const f=fixture(),event={name:'eth-candles',source:'static',scheduledAt:new Date(time).toISOString()};
  await f.call(event);await f.call(event);
  a.equal(f.tasks.size,7); // 4 quarter-hours, 1 hour, 1 4h and a connection check
  for(const j of f.tasks.values())if(j.kind==='ready'||j.t===time)await f.call(j);
  a.equal(f.sent.length,4);
  a.match(f.sent[0],/подключён/);
  a.match(f.sent[1],/ЛОНГ .*15 мин/);
  a.match(f.sent[2],/ЛОНГ .*1 час/);
  a.match(f.sent[3],/ШОРТ .*4 часа/);
});
test('Skip stale checks, forbid early entries or injected messages',async()=>{
  const f=fixture();
  await f.call({kind:'check',tf:'15m',t:time-quarter});
  await a.rejects(f.call({kind:'check',tf:'15m',t:time+quarter}));
  await a.rejects(f.call({kind:'check',tf:'4h',t:time-1}));
  await a.rejects(f.call({text:'spam',chat_id:123}));
  a.equal(f.sent.length,0);
});
test('Retry temporary errors with backoff, acknowledge permanent failures',ctx=>{
  ctx.mock.method(console,'error',()=>{});
  a.equal(retry({wait:45000},{deliveryCount:1}).afterSeconds,45);
  a.equal(retry({code:403},{deliveryCount:2}).acknowledge,true);
});
