/* Entry 11. Closed candles and a current opening only. Prices are integer
   cents, *At and *Bar count minutes since the original hourly signal.
   If a boundary is first seen within a candle, its range becomes known
   at the next opening. Prices at an exact window end use the prior close.
   The original plan, the 15 minute recovery race and the 60 minute path
   after the result have separate clocks. No network, models or orders. */
(function(host){
'use strict';
const common=typeof module!=='undefined'&&module.exports;
const original=common?require('./opportunity10.js'):host.Opportunity10;
const M=60000,PLAN=360,POST=60,MAX=PLAN+POST;
const price=x=>Number.isSafeInteger(x)&&x>0&&x<=20000000;
function unknown(reason){
 return {state:{status:'unknown',reason},cost:null,quote:null,
   priceStatus:reason==='invalid_cost'?'invalid_cost':'unavailable',retest:null,post:null};
}
function historicPlan(f,asOf,fees){
 // Up to +359 the original monitor validates every field directly.
 // From +360 its input ends at the original deadline. Validate the
 // external clock, current opening and the entire tail before replay.
 if(!f||!Array.isArray(f.bars)||f.bars.length<PLAN)return original.evaluate(f,asOf,fees);
 const {t,d,bars,timestamps,at,open}=f,n=bars.length;
 if(!Array.isArray(timestamps)||timestamps.length!==n||n>MAX)return unknown('history');
 if(!Number.isSafeInteger(t)||!Number.isSafeInteger(at)||at!==t+n*M||
    !Number.isSafeInteger(asOf)||asOf<at)return unknown('clock');
 if(asOf-at>=M)return unknown('stale');
 if(n===MAX?open!==null:!price(open))return unknown('open');
 for(let i=PLAN;i<n;i++){
   if(timestamps[i]!==t+i*M)return unknown('gap');
   const b=bars[i];
   if(!Array.isArray(b)||b.length!==4)return unknown('bar');
   const [o,h,l,c]=b;
   if(!price(o)||!price(h)||!price(l)||!price(c)||h<Math.max(o,c)||l>Math.min(o,c))return unknown('bar');
 }
 const deadline=t+PLAN*M;
 return original.evaluate({symbol:f.symbol,market:f.market,interval:f.interval,t,d,
    at:deadline,bars:bars.slice(0,PLAN),timestamps:timestamps.slice(0,PLAN),
    open:null,C:f.C,tp:f.tp,stop:f.stop},deadline,fees);
}
function recovery(s,bars,opening){
 const start=s.found.ten;
 if(start===null)return null;
 const {d,stop}=s,base=s.foundPrice.ten,recover=s.startPrice;
 const reflected=2*base-recover,clipped=d*(reflected-stop)<0;
 const extend=clipped?stop:reflected,end=Math.min(start+15,PLAN);
 // No new opening at end, no part of the terminal bar after a gap.
 const last=Math.min(s.minute,end-1);
 const r={start,base,recover,extend,clipped,end,age:0,event:null,eventAt:null,eventBar:null};
 const hit=(hi,lo)=>{
   const up=d===1?hi>=recover:lo<=recover,down=d===1?lo<=extend:hi>=extend;
   return up?(down?'both':'recover'):down?'extend':null;
 };
 for(let i=start;i<=last;i++){
   const p=opening(i),gap=hit(p,p);
   const ev=gap||(i<s.minute?hit(bars[i][1],bars[i][2]):null);
   if(ev){r.event=ev;r.eventAt=gap?i:i+1;r.eventBar=i;break}
 }
 if(!r.event&&s.minute>=end){
   r.event=end-start<15?'time':'none';
   r.eventAt=end;
 }
 r.age=(r.eventAt??s.minute)-start;
 return r;
}
function following(s,bars,opening){
 const start=s.finalAt;
 if(start===null)return null;
 const d=s.d,n=bars.length,end=start+POST,done=n>=end;
 const age=Math.min(n,end)-start,base=opening(start),step=Math.ceil(base/200);
 const favor=base+d*step,against=base-d*step;
 const lastMinutes=Math.min(age,5);
 const current=done?bars[end-1][3]:opening(n);
 const bp=(p,q)=>10000*d*(p-q)/q||0;
 const close15=age>=15?bars[start+14][3]:null;
 const r={start,base,favor,against,end,age,done,price:current,
   moveBp:bp(current,base),mfeBp:0,maeBp:0,
   lastBp:bp(current,opening(start+age-lastMinutes)),lastMinutes,
   event:null,eventAt:null,eventBar:null,favorAt:null,againstAt:null,
   favorBar:null,againstBar:null,first15:null,close15,bp15:age>=15?bp(close15,base):null};
 let high=base,low=base;
 // Scan openings before ranges, even if a completed candle is already
 // available. Keep observing both levels after the first result.
 function update(i,at,h,l){
   high=Math.max(high,h);low=Math.min(low,l);
   const f=d===1?h>=favor:l<=favor,a=d===1?l<=against:h>=against;
   if(f&&r.favorAt===null){r.favorAt=at;r.favorBar=i}
   if(a&&r.againstAt===null){r.againstAt=at;r.againstBar=i}
   if(!r.event&&(a||f)){
     r.event=f?(a?'both':'favor'):'against';r.eventAt=at;r.eventBar=i;
   }
 }
 for(let i=start;i<=n&&i<end;i++){
   const p=opening(i);
   update(i,i,p,p);
   if(i<n)update(i,i+1,bars[i][1],bars[i][2]);
 }
 if(r.eventBar!==null&&r.eventBar<start+15)r.first15=r.event;
 else if(age>=15)r.first15='none';
 if(!r.event&&done){r.event='none';r.eventAt=end}
 r.mfeBp=bp(d===1?high:low,base);
 r.maeBp=Math.abs(bp(d===1?low:high,base));
 return r;
}
function evaluate(feed,asOf,fees={}){
 const x=historicPlan(feed,asOf,fees),s=x.state;
 if(s.status==='unknown')return unknown(s.reason);
 // Only a freshly constructed state object is changed. The closed
 // plan and its price history remain identical on every later prefix.
 if(s.final!==null){
   s.minute=s.finalAt;s.at=s.t+s.minute*M;s.minutesLeft=PLAN-s.minute;
 }
 const bars=feed.bars,opening=i=>i<bars.length?bars[i][0]:feed.open;
 return {...x,retest:recovery(s,bars,opening),post:following(s,bars,opening)};
}
const api=Object.freeze({evaluate});
if(common)module.exports=api;else host.After11=api;
})(globalThis);
