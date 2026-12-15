import {createHash} from 'node:crypto';
import {Q,periods,view,validate,invariant,feed,checkBar} from './engine.mjs';

export const WEEK=672, DAY=96;
export function cents(v){
  invariant(typeof v==='string' && /^\d{1,9}(?:\.\d{1,2}0*)?$/.test(v),'unexpected price precision');
  const [whole,fraction='']=v.split('.');
  return Number(whole)*100+Number((fraction+'00').slice(0,2));
}
function ordered(x){
  if(Array.isArray(x))return x.map(ordered);
  if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])]));
  return x;
}
export function checksum(state){
  return createHash('sha256').update(JSON.stringify(ordered(state))).digest('hex');
}
async function market(path){
  const res=await fetch('https://data-api.binance.vision/api/v3/'+path,
    {signal:AbortSignal.timeout(9000),redirect:'error'});
  invariant(res.ok,'exchange '+res.status);
  return res.json();
}
export async function collect(state,query=market,clock=Date.now){
  const server=Number((await query('time')).serverTime);
  invariant(Number.isSafeInteger(server)&&Math.abs(server-clock())<90000,'exchange clock');
  const target=server-server%Q;
  invariant(target>=state.last,'future checkpoint');
  // Always verify overlap, including retries at an already processed close.
  const end=Math.min(target,state.last+1960*Q);
  const bars=[];
  let start=state.last-Q;
  while(start<end){
    const limit=Math.min(1000,(end-start)/Q);
    const page=await query('klines?symbol=ETHUSDT&interval=15m&startTime='+start+'&endTime='+(start+limit*Q-1)+'&limit='+limit);
    invariant(Array.isArray(page)&&page.length===limit,'incomplete exchange response');
    for(const row of page){
      invariant(row[0]===start && row[6]===start+Q-1 && row[6]<server,'incorrect interval');
      const b=[start,...row.slice(1,5).map(cents)];
      checkBar(b);
      if(start<state.last)invariant(b.every((x,i)=>x===state.last_bar[i]),'exchange revision');
      else bars.push(b);
      start+=Q;
    }
  }
  return {bars,server,target};
}
export function restore(record,seed,recent){
  if(!record){
    invariant(recent.length===0,'missing checkpoint');
    return validate(structuredClone(seed));
  }
  const s=validate(record.checkpoint);
  invariant(record.checksum===checksum(s)&&s.last===Number(record.watermark),'checkpoint mismatch');
  invariant(recent.length>0&&recent.at(-1).every((x,i)=>x===s.last_bar[i]),'ledger mismatch');
  invariant(recent.length===Math.min(WEEK,(s.last-seed.last)/Q),'ledger length');
  recent.forEach((b,i)=>{checkBar(b);invariant(b[0]===s.last-(recent.length-i)*Q,'ledger gap')});
  return s;
}
export function advance(s,{bars,server},recent,previous){
  const events=[];
  for(const bar of bars){
    const next=feed(s,bar,server);
    for(const e of next)events.push({...e,close:bar[4]});
  }
  validate(s);
  const all=view(s),frames={};
  for(const n of periods){
    const {status,confirmed,live,pending,move_id}=all['strict:'+n];
    invariant(status!=='incomplete');
    frames[n]={status,confirmed,live,move_id,candidate:pending?.[0]?.v??null};
  }
  const prices=[...recent,...bars].slice(-WEEK).map(b=>b[4]);
  const journal=[...previous,...events].filter(e=>e.t>s.last-DAY*Q&&e.stream.startsWith('strict:'))
    .map(({t,stream,type,price,close,d,promotion})=>({t,stream,type,price,close,d,promotion}));
  const snapshot={asOf:s.last,symbol:'ETHUSDT',version:s.version,frames,prices,journal};
  return {events,snapshot,checksum:checksum(s)};
}
