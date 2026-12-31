/* ETHUSDT 1H. Clock and price units: UTC milliseconds and cents.
   This module has no network, clock, DOM or persistent storage dependencies. */
(function(host){
'use strict';
const Q=900000,H=4*Q,SPAN=24,ROUND=10000;
const check=(v,m)=>{if(!v)throw new RangeError(m)};
const price=p=>Number.isSafeInteger(p)&&p>0&&p<=20000000;
const side=d=>d===1||d===-1;
function levels(C,d){
 check(price(C)&&side(d),'Нужна цена сигнала и направление');
 return {tp:Math.floor((C*(100+d)+50)/100),stop:Math.floor((C*(100-d)+50)/100)};
}
// Fee and slippage in basis points. Apply fees to the slipped price.
function terms(d,feeIn=5,feeOut=5,slipIn=2,slipOut=2){
 check(side(d)&&[feeIn,feeOut,slipIn,slipOut].every(v=>Number.isFinite(v)&&v>=0&&v<=100),'Проверьте издержки');
 return {u:(ROUND+feeIn*d)*(ROUND+slipIn*d),v:(ROUND-feeOut*d)*(ROUND-slipOut*d)};
}
function amount(d,p,x,cost){return d*(x*cost.v-p*cost.u)/1e8} // cents per ETH
function quote({d,tp,stop,price:p,width=null,cost=terms(d)}){
 check([p,tp,stop].every(price)&&side(d)&&d*(tp-stop)>0,'Проверьте направление и границы плана');
 check(width==null||(Number.isFinite(width)&&width>=0),'Проверьте размах');
 const live=d*(tp-p)>0&&d*(p-stop)>0;
 const raw=(tp+stop)*cost.v/(2*cost.u);
 const limit=d===1?Math.floor(raw):Math.ceil(raw);
 const goal=amount(d,p,tp,cost),risk=-amount(d,p,stop,cost);
 const room=d*(p-stop);
 return {limit,live,fair:live&&d*(p-limit)<=0&&risk>0&&goal>0,goal,risk,
   rr:live&&risk>0?goal/risk:null,room,width,ratio:live&&width>0?room/width:null,
   narrow:live&&width!=null?room<=width:null,needed:Math.max(0,d*(p-limit)),reachable:d*(limit-stop)>0};
}
function position({d,p,x,tp,stop,cost=terms(d),carry=0}){
 check([p,x,tp,stop].every(price)&&side(d)&&d*(tp-stop)>0,'Проверьте цены позиции');
 check(carry===null||Number.isFinite(carry),'Проверьте финансирование');
 const payoff=y=>carry===null?null:amount(d,p,y,cost)+carry;
 const raw=carry===null?null:(p*cost.u-d*carry*1e8)/cost.v;
 return {p,x,carry,net:payoff(x),goal:payoff(tp),worst:payoff(stop),
  gross:d*(x-p),breakEven:raw===null?null:d===1?Math.ceil(raw):Math.floor(raw),
  toGoal:d*(tp-x)*cost.v/1e8,toStop:d*(x-stop)*cost.v/1e8};
}
// Adapter for archived bars. Only the opening of the current bar is passed.
function prefix(row,step){
 const [t,d,b,rates]=row;
 check(Number.isInteger(step)&&step>=0&&step<=SPAN,'Проверьте шаг');
 return {t,d,bars:b.slice(0,step).map(a=>a.slice()),at:t+Q*step,
  open:step<SPAN?b[step][0]:null,rates:rates.filter(([s])=>s<t+step*Q)};
}
// entryAt = 'auto' for A15, null for observation or a chosen opening index.
// closeAt = optional later live opening index. All elapsed bars must be contiguous.
function evaluate({t,d,bars,at,open,rates=[]},{entryAt='auto',closeAt=null}={}){
 const n=bars.length;
 check(Number.isSafeInteger(t)&&t>0&&t%H===0&&at===t+n*Q&&n<=SPAN&&side(d),'Неверное время или направление');
 check(n===SPAN?open===null:price(open),'Нет цены открытия текущей свечи');
 check(entryAt==='auto'||entryAt===null||(Number.isInteger(entryAt)&&entryAt>0&&entryAt<SPAN),'Проверьте время входа');
 check(closeAt===null||(Number.isInteger(closeAt)&&closeAt>1&&closeAt<SPAN),'Проверьте время выхода');
 for(const b of bars){
   check(b.length===4&&b.every(price)&&b[2]<=Math.min(b[0],b[3])&&b[1]>=Math.max(b[0],b[3]),'Нарушена свеча USD-M');
 }
 const funding=new Map();
 for(const [s,r] of rates){
   check(Number.isSafeInteger(s)&&s>t&&s<at&&s%(32*Q)===0&&Number.isFinite(r)&&Math.abs(r)<1&&!funding.has(s),'Проверьте время ставки финансирования');
   funding.set(s,r);
 }
 const C=n?bars[0][0]:open,{tp,stop}=levels(C,d),cost=terms(d);
 const limit=quote({d,price:C,tp,stop,cost}).limit;
 let entry=null,exit=null,end=null,first=null,touch=null,after=null,mark=null,firstCheck=null;
 let q=null,changed=null,lost=null,regained=null,finished=false;
 const tape=[];
 function log(i,type,p=null){tape.push({i,type,p})}
 function result(i,x){
   let carry=0;
   for(let j=entry.i+1;j<i;j++){
     const slot=t+j*Q;
     if(slot%(32*Q)===0){
       if(!funding.has(slot)){carry=null;break}
       carry-=d*bars[j-1][3]*funding.get(slot);
     }
   }
   const v=position({d,p:entry.p,x,tp,stop,cost,carry});
   return {...v,i,bp:v.net===null?null:v.net*10000/C};
 }
 function finish(i,out,x,how,both=false){
   end={i,out,x,how,both};log(i,out,x);
   if(entry&&!exit)exit={...result(i,x),why:out};
   if(entry&&!firstCheck)firstCheck={state:'ended',i};
 }
 log(0,'start',C);
 for(let i=0;i<=n;i++){
   if(i===SPAN){finish(i,'time',bars[SPAN-1][3],'time');break}
   const x=i<n?bars[i][0]:open;
   if(d*(x-stop)<=0){finish(i,'sl',x,'gap');break}
   if(d*(x-tp)>=0){finish(i,'tp',tp,'gap');break}
   const w=i?bars[i-1][1]-bars[i-1][2]:null;
   q=quote({d,tp,stop,price:x,width:w,cost});
   if(i>0){
     if(q.fair&&first===null){first=i;log(i,'fair',x)}
     else if(changed===true&&!q.fair){if(lost===null)lost=i;log(i,'lost',x)}
     else if(changed===false&&q.fair){if(regained===null)regained=i;log(i,'regained',x)}
     changed=q.fair;
     if(!entry&&((entryAt==='auto'&&q.fair)||entryAt===i)){
       entry={i,p:x,narrow:q.narrow,fair:q.fair};log(i,'entry',x);
       if((x-C)*d>=0){touch={kind:'ahead',i};log(i,'ahead',x)}
     }
     if(entry&&!exit&&i>entry.i){
       if(i===entry.i+1){
         const state=touch?.kind==='ahead'?'ahead':touch?.kind==='return'?'touched':d*(x-C)>=0?'gap':'pending';
         firstCheck={state,i,bp:result(i,x).bp};
         log(i,'first_'+state,x);
       }
       if(touch?.kind==='return'&&i===touch.i+1){
         after={i,p:x,side:d*(x-C)>=0,bp:result(i,x).bp};
         log(i,after.side?'after_plus':'after_minus',x);
       }
       if(!mark&&d*(x-entry.p)*200>=entry.p){
         mark={i,p:x,bp:result(i,x).bp};log(i,'half',x);
       }
       if(closeAt===i){exit={...result(i,x),why:'user'};log(i,'user',x)}
     }
   }
   if(i===n)break;
   const [o,h,l]=bars[i];
   const sl=l<=stop&&stop<=h,goal=l<=tp&&tp<=h;
   if(entry&&!exit&&!touch&&i>=entry.i&&i<entry.i+4){
     const through=(o-C)*d>=0,see=l<=C&&C<=h;
     const kind=through?'return':sl?(see?'ambiguous':'stop'):see?'return':null;
     if(kind){touch={kind,i};if(kind!=='stop')log(i,kind==='return'?'touch':'ambiguous',C)}
     else if(i===entry.i+3){finished=true;log(i+1,'hour')}
   }
   if(sl||goal){finish(i,sl?'sl':'tp',sl?stop:tp,'bar',sl&&goal);break}
 }
 const step=end?end.i+(end.how==='bar'?1:0):n;
 const x=end?end.x:open;
 const pos=entry?(exit||result(step,x)):null;
 return {t,d,C,tp,stop,limit,step,ms:t+step*Q,price:x,terminal:!!end,end,first,lost,regained,
    firstCheck,entry,exit,position:pos,touch,after,mark,finished,tape,
    quote:end?null:q,eligible:!end&&step>0,remaining:end?0:(SPAN-step)*15};
}
// Safe adapter for chronological feeds. All timestamps are exchange opens.
// A missing bar must never be treated as evidence that the stop was not hit.
function fromFeed({t,d,at,closed,current,rates=[],source='ETHUSDT:USD-M'},opts){
 check(source==='ETHUSDT:USD-M'&&Array.isArray(closed)&&at===t+closed.length*Q,'Проверьте рынок и полноту ряда');
 check(closed.every((v,i)=>v.t===t+i*Q&&v.closed===true&&v.source===source),'Нет непрерывной серии закрытых 15m USD-M');
 check(at===t+SPAN*Q?current==null:current?.t===at&&current.source===source,'Нет открытия USD-M на текущем шаге');
 return evaluate({t,d,at,bars:closed.map(v=>[v.o,v.h,v.l,v.c]),open:current?.o??null,rates},opts);
}
const api=Object.freeze({Q,SPAN,levels,terms,quote,position,prefix,evaluate,fromFeed});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else host.EntryLab=api;
})(globalThis);
