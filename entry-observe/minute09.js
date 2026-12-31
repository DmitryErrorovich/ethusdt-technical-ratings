/* Entry 09. Optional display-only ETHUSDT USD-M minute monitor.
   read(feed, asOf) takes UTC milliseconds. A signal starts on a UTC hour.
   feed.bars[j] = [open, high, low, close] in integer USDT cents for the
   completed minute starting at feed.timestamps[j]. feed.open is the next
   opening, never the unfinished minute's range. At minute 360 open is null.
   The caller supplies real exchange timestamps, market identity and a trusted
   observation clock asOf. The quote is valid for its own minute only.
   No table of past results, fitted parameters, clocks or network access.
*/
(function(host){
'use strict';
const M=60000,SPAN=360;
const price=x=>Number.isSafeInteger(x)&&x>0&&x<=20000000;
function invalid(f,asOf){
 if(!f||f.symbol!=='ETHUSDT'||f.market!=='USD-M'||f.interval!=='1m')return 'source';
 const {t,d,bars,timestamps,at,open}=f;
 if(d!==1&&d!==-1)return 'direction';
 if(!Array.isArray(bars)||!Array.isArray(timestamps)||timestamps.length!==bars.length||bars.length>SPAN)return 'history';
 if(!Number.isSafeInteger(t)||t<=0||t%(60*M)!==0||!Number.isSafeInteger(at)||at!==t+bars.length*M)return 'clock';
 if(!Number.isSafeInteger(asOf)||asOf<at)return 'clock';
 if(asOf-at>=M)return 'stale';
 if(bars.length===SPAN?open!==null:!price(open))return 'open';
 for(let j=0;j<bars.length;j++){
   if(timestamps[j]!==t+j*M)return 'gap';
   const b=bars[j];
   if(!Array.isArray(b)||b.length!==4)return 'bar';
   const [o,h,l,c]=b;
   if(!price(o)||!price(h)||!price(l)||!price(c)||h<Math.max(o,c)||l>Math.min(o,c))return 'bar';
 }
 return null;
}
function read(feed,asOf){
 const reason=invalid(feed,asOf);
 if(reason)return {status:'unknown',reason};
 const {t,d,bars,at,open}=feed,n=bars.length;
 const p=j=>j<n?bars[j][0]:open;
 const C=p(0),tp=Math.floor((C*(100+d)+50)/100),stop=Math.floor((C*(100-d)+50)/100);
 const bottom=Math.min(tp,stop),top=Math.max(tp,stop);
 const low=Math.ceil((3*bottom+top)/4),high=Math.floor((bottom+3*top)/4);
 if(!(bottom<low&&low<=C&&C<=high&&high<top)||
   (feed.C!==undefined&&feed.C!==C)||(feed.tp!==undefined&&feed.tp!==tp)||
   (feed.stop!==undefined&&feed.stop!==stop))return {status:'unknown',reason:'plan'};
 const up=d===1?'tp':'sl',down=d===1?'sl':'tp';
 const edge=x=>x>high?up:x<low?down:null;
 const exits=(h,l)=>h>high?(l<low?'both':up):l<low?down:null;
 const hit=(h,l)=>h>=top?(l<=bottom?'both':up):l<=bottom?down:null;
 const s={status:'waiting',reason:null,t,d,at,minute:n,minutesLeft:SPAN-n,C,tp,stop,low,high,price:open,
   firstExit:null,firstReturn:null,seen:null,side:null,next:null,age:null,level:null,distanceCents:null,progress:null,
   wickBack:false,initial:null,event:null,eventAt:null,eventBar:null,wickEvent:null,wickAt:null,wickBar:null,
   final:null,finalAt:null,finalBar:null};
 // Cap all scans at the first terminal event, even when called with a
 // longer prefix. A completed bar precedes the following opening.
 let lastOpen=Math.min(n,SPAN-1);
 for(let j=0;j<=lastOpen;j++){
   const x=p(j),gap=hit(x,x);
   const end=gap||(j<n?hit(bars[j][1],bars[j][2]):null);
   if(end){
     s.final=end;s.finalAt=gap?j:j+1;s.finalBar=j;lastOpen=j;
     break;
   }
 }
 if(!s.final&&n===SPAN){s.final='time';s.finalAt=SPAN;s.finalBar=SPAN}
 const closed=s.final==='time'?'expired':s.final?'closed':null;
 const finish=(status,why=null)=>{
   s.status=closed||status;
   s.reason=why;
   if(s.final)s.price=null;
   return s;
 };
 for(let j=0;j<=lastOpen;j++){
   if(edge(p(j))){s.firstExit=j;break}
   if(j<n&&exits(bars[j][1],bars[j][2])){s.firstExit=j+1;break}
 }
 // Preserve the original 15m return. Minute detail is not used to break
 // ties when the previous 15m side was unknowable by the 08 definition.
 let side=null;
 for(let k=15;k<=315&&k<=n&&(!s.final||k<s.finalAt);k+=15){
   let h=-Infinity,l=Infinity;
   for(let j=k-15;j<k;j++){h=Math.max(h,bars[j][1]);l=Math.min(l,bars[j][2])}
   side=edge(bars[k-1][3])||exits(h,l)||side;
   if(side&&!edge(p(k))){s.firstReturn=k;break}
 }
 if(s.firstReturn===null)return finish('waiting',!closed&&n>=315?'window_missed':null);
 if(side==='both')return finish('unknown','past_unknown');
 s.side=side;s.level=side==='tp'?tp:stop;
 // Only the first new exit counts. A gap is visible at its opening.
 for(let j=s.firstReturn;j<=lastOpen;j++){
   const gap=edge(p(j)),next=gap||(j<n?exits(bars[j][1],bars[j][2]):null);
   if(next){s.next=next;s.seen=gap?j:j+1;break}
 }
 if(s.seen===null)return finish('center');
 if(s.next==='both'){s.initial='unknown';return finish('unknown','next_unknown')}
 if(s.next!==side){s.initial='different';return finish('different')}
 const k=s.seen;
 if(s.final&&k===s.finalAt){s.initial=closed;return finish(closed)}
 const current=edge(p(k));
 s.initial=current===side?'active':current?'cross':'back';
 if(s.initial!=='active')return finish(s.initial);
 // Parallel races, both strictly from the observable opening k. eventAt
 // is the observation minute. eventBar is the start of the event candle.
 function mark(event,j,known,byRange=false){
   if(!s.wickEvent){
     s.wickEvent=event;s.wickBar=j;s.wickAt=known;
     s.wickBack=byRange&&event==='back';
   }
   if(!byRange){s.event=event;s.eventBar=j;s.eventAt=known}
 }
 const relative=e=>e==='both'?'both':e===side?'hit':'other';
 for(let j=k;j<=lastOpen;j++){
   const x=p(j),gap=hit(x,x);
   if(gap){mark(relative(gap),j,j);break}
   const now=edge(x);
   if(now!==side){mark(now?'cross':'back',j,j);break}
   if(j===n)break;
   const [,h,l]=bars[j],end=hit(h,l);
   if(!s.wickEvent&&l<=high&&h>=low){
     mark(end===side||end==='both'?'both':'back',j,j+1,true);
   }
   if(end){mark(relative(end),j,j+1);break}
 }
 if(!s.event&&s.final==='time')mark('time',SPAN,SPAN);
 if(s.event)return finish(s.event);
 const boundary=s.level===top?high:low;
 s.progress=(open-boundary)/(s.level-boundary);
 s.distanceCents=Math.abs(s.level-open);
 s.age=n-k;
 return finish('active');
}
const api=Object.freeze({read});
if(typeof module!=='undefined'&&module.exports)module.exports=api;
else host.Minute09=api;
})(globalThis);
