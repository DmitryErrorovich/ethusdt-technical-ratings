/* First live 1-minute opening after three strict moves toward the target
   when a new entry would offer less than 1:1 after costs. Uses Minute09's
   feed and clock contract, but never conditions on its central-zone labels.
   Inputs include only completed bars and the current opening. No IO.
   Price units: integer cents. Event times: minutes after the signal.
   A changed fee scenario deliberately recomputes the whole prefix. */
(function(host){
'use strict';
const common=typeof module!=='undefined'&&module.exports;
const clock=common?require('./minute09.js'):host.Minute09;
const lab=common?require('./engine.js'):host.EntryLab;
const empty=()=>({cent:null,ten:null,prior:null,fair:null});
const names=['cent','ten','prior','fair'];
function evaluate(feed,asOf,fees={}){
 const invalid=(reason)=>({state:{status:'unknown',reason},cost:null,quote:null,
   priceStatus:reason==='invalid_cost'?'invalid_cost':'unavailable'});
 const source=clock.read(feed,asOf);
 // The 09 first return can be ambiguous. Only a failed feed validation
 // (no minute index) invalidates this independent observation.
 if(!Number.isInteger(source.minute))return invalid(source.reason);
 const {t,d,at,minute,minutesLeft,C,tp,stop,price,final,finalAt,finalBar}=source;
 if(tp>20000000||stop>20000000)return invalid('plan');
 if(!fees||typeof fees!=='object'||Array.isArray(fees))return invalid('invalid_cost');
 const {feeInBp=5,feeOutBp=5,slipInBp=2,slipOutBp=2}=fees;
 if(![feeInBp,feeOutBp,slipInBp,slipOutBp].every(v=>Number.isFinite(v)&&v>=0&&v<=100))return invalid('invalid_cost');
 const cost={feeInBp,feeOutBp,slipInBp,slipOutBp};
 const terms=lab.terms(d,feeInBp,feeOutBp,slipInBp,slipOutBp);
 const getQuote=p=>lab.quote({d,price:p,tp,stop,cost:terms});
 const limit=getQuote(C).limit;
 const opening=j=>j<minute?feed.bars[j][0]:feed.open;
 const state={
   status:final==='time'?'expired':final?'closed':'waiting',reason:null,
   t,d,at,minute,minutesLeft,C,tp,stop,price,seen:null,age:null,
   startPrice:null,oldPrice:null,startRR:null,firstFair:null,hadFair:null,
   level:empty(),found:empty(),foundPrice:empty(),final,finalAt,finalBar
 };
 // The current open is excluded if it ended the plan or followed an
 // intrabar hit. The open *of* a later intrabar hit remains admissible.
 const last=final?finalAt-1:minute;
 for(let j=15;j<=last;j++){
   const p=opening(j);
   // All these opens lie strictly between stop and target. On that
   // domain the integer limit gives exactly the engine's fair flag.
   const fair=d*(p-limit)<=0;
   if(fair&&state.firstFair===null)state.firstFair=j;
   if(state.seen===null){
     if(fair||d*(p-opening(j-1))<=0||d*(opening(j-1)-opening(j-2))<=0||
        d*(opening(j-2)-opening(j-3))<=0)continue;
     state.seen=j;
     state.startPrice=p;
     state.oldPrice=opening(j-3);
     state.startRR=getQuote(p).rr;
     state.hadFair=state.firstFair!==null;
     state.level={cent:p-d,ten:p-d*Math.ceil(p/1000),prior:state.oldPrice,fair:limit};
     // Never count the observation opening itself as a future quote.
     continue;
   }
   for(const name of names){
     if(state.found[name]===null&&d*(p-state.level[name])<=0){
       state.found[name]=j;state.foundPrice[name]=p;
     }
   }
 }
 if(!final&&state.seen!==null){
   state.status='active';
   state.age=minute-state.seen;
 }
 const quote=final?null:getQuote(price);
 const priceStatus=final?'ended':quote.goal<=0?'cost_exceeds_goal':quote.fair?'rr_at_least_one':'rr_below_one';
 return {state,cost,quote,priceStatus};
}
const api=Object.freeze({evaluate});
if(common)module.exports=api;else host.Opportunity10=api;
})(globalThis);
