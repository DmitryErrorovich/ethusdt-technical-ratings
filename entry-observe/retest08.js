/* Entry 08. One snapshot per plan, at the first detectable repeat on the
   original side. The current opening is known, the current range is not. */
(function(host){
'use strict';
const Q=900000;
function valid(feed,v,archive=true){
 if(!v||!feed||!Array.isArray(feed.bars))return false;
 const n=feed.bars.length,{step,t,d,ms}=v;
 return (!archive||t>=Date.UTC(2024,0)&&t<Date.UTC(2026,11))&&Number.isInteger(step)&&
   step>=2&&step<=n&&n<=24&&ms===t+step*Q&&feed.at===t+n*Q&&
   feed.t===t&&feed.d===d&&Array.isArray(feed.bars[0])&&feed.bars[0][0]===v.C&&d*(v.tp-v.stop)>0&&
   (v.terminal?!!v.end&&step===v.end.i+Number(v.end.how==='bar'):
     n===step&&feed.open===v.price&&v.eligible&&!!v.quote);
}
function opening(feed,i){return i<feed.bars.length?feed.bars[i][0]:feed.open}
function sideOf(p,low,high,d){
 if(p>high)return d>0?'tp':'sl';
 if(p<low)return d>0?'sl':'tp';
 return null;
}
function describe(feed,v,step){
 const {t,d,tp,stop}=v,bottom=Math.min(tp,stop),top=Math.max(tp,stop);
 const low=Math.ceil((3*bottom+top)/4),high=Math.floor((bottom+3*top)/4);
 const where=p=>sideOf(p,low,high,d);
 const range=b=>b[1]>high&&b[2]<low?'both':where(b[1])||where(b[2]);
 let side=null,firstReturn=null;
 for(let i=1;i<=21&&i<step;i++){
   const bar=feed.bars[i-1];
   // A close outside the center resolves the most recent side on a dual bar.
   side=where(bar[3])||range(bar)||side;
   if(side&&!where(opening(feed,i))){firstReturn=i;break}
 }
 if(!firstReturn||side==='both')return null;
 const closed=v.terminal&&v.step===step;
 // At each instant, the completed bar precedes the new opening. If the
 // plan ended inside that bar or expired, there is no further opening.
 let same=false;
 for(let j=firstReturn+1;j<=step;j++){
   let edge=range(feed.bars[j-1]);
   if(!edge&&(!closed||j<step||v.end.how==='gap'))edge=where(opening(feed,j));
   if(!edge)continue;
   if(edge!==side||j!==step)return null;
   same=true;
 }
 if(!same)return null;
 const p=closed?null:opening(feed,step),current=closed?null:where(p);
 const status=closed?'closed':current===null?'back':current===side?'active':'cross';
 const progress=status!=='active'?null:p>high?(p-high)/(top-high):(low-p)/(low-bottom);
 return {t,step,asOf:t+step*Q,firstReturn,side,low,high,status,progress,minutesLeft:15*(24-step)};
}
function read(feed,v){
 return valid(feed,v)&&feed.bars.length===v.step?describe(feed,v,v.step):null;
}
function observe(snapshot,feed,v){
 if(!snapshot||snapshot.status!=='active'||!valid(feed,v)||
    !Number.isInteger(snapshot.step)||snapshot.step<2||snapshot.step>v.step||
    (v.terminal&&snapshot.step===v.step))return null;
 const start=describe(feed,v,snapshot.step);
 if(!start||Object.keys(start).some(k=>start[k]!==snapshot[k]))return null;
 const final=v.terminal?(v.end.both?'both':v.end.out):null;
 // A terminal bar or a gap through a barrier takes precedence at its own
 // step. No 24th opening is read. A prior return remains the first event.
 for(let k=start.step+1;k<=v.step;k++){
   if(k===v.step&&v.terminal){
     const event=final==='both'||final==='time'?final:final===start.side?'hit':'other';
     return {event,at:k,final};
   }
   const side=sideOf(opening(feed,k),start.low,start.high,v.d);
   if(side!==start.side)return {event:side?'cross':'back',at:k,final};
 }
 return {event:null,at:null,final:null};
}
// Alternate race from the same observation. The detection candle itself
// precedes the snapshot and cannot settle a new forward test.
function wick(snap,feed,v){
 const observed=observe(snap,feed,v);
 if(!observed)return null;
 const until=observed.at??v.step;
 const upper=(snap.side==='tp')===(v.d===1),level=snap.side==='tp'?v.tp:v.stop;
 for(let k=snap.step;k<until;k++){
   const [,hi,lo]=feed.bars[k];
   if(upper?lo<=snap.high:hi>=snap.low){
     const reaches=upper?hi>=level:lo<=level;
     return {event:reaches?'both':'back',at:k+1,final:observed.final};
   }
 }
 return observed;
}
// Optional display-only adapter for the same fixed ETHUSDT USD-M plan.
// Caller supplies the validated EntryLab prefix + matching evaluation.
// It does not read the archive, use fitted parameters or place orders.
function readForDisplay(feed,v){
 if(!valid(feed,v,false)||feed.bars.length!==v.step)return null;
 if(![1,-1].includes(v.d)||!Number.isSafeInteger(v.t)||v.t<=0||v.t%(4*Q)!==0)return null;
 const ok=p=>Number.isSafeInteger(p)&&p>0&&p<=20000000;
 if(!ok(v.C)||v.tp!==Math.floor((v.C*(100+v.d)+50)/100)||
    v.stop!==Math.floor((v.C*(100-v.d)+50)/100)||(!v.terminal&&!ok(feed.open)))return null;
 const hi=Math.max(v.tp,v.stop),lo=Math.min(v.tp,v.stop);
 for(let j=0;j<v.step;j++){
   const bar=feed.bars[j];if(!Array.isArray(bar)||bar.length!==4||!bar.every(ok))return null;
   const [o,h,l,c]=bar;
   if(h<Math.max(o,c)||l>Math.min(o,c))return null;
   const done=v.terminal&&v.end.how==='bar'&&j===v.step-1;
   if((h>=hi||l<=lo)!==done)return null;
 }
 if(!v.terminal&&(feed.open>=hi||feed.open<=lo))return null;
 return describe(feed,v,v.step);
}
const api=Object.freeze({read,observe,wick,readForDisplay});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else host.Retest08=api;
})(globalThis);
