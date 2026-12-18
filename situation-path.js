// SPDX-License-Identifier: MPL-2.0
'use strict';
// Observations only. No strategy, forecast, network, storage or event listeners.
// Public structure logs use integer cents. Chart prices and user inputs are USDT.
const SituationPath=(()=>{
  const Q=900000,H4=16*Q,life=48*Q;
  const price=n=>Number.isFinite(n)&&n>0;
  const side=d=>d===1||d===-1;
  const tick=n=>Number.isSafeInteger(n)&&n>0&&n<=1e10;
  function cents(n){
    const c=Math.round(n*100);
    return price(n)&&tick(c)&&Math.abs(100*n-c)<1e-6?c:null;
  }

  // How much of the remaining price distance lies beyond a known extreme?
  // All prices here use the same units. The denominator is today's quote.
  function room(d,x,target,best){
    if(!side(d)||![x,target,best].every(price)||d*(target-x)<=0)return null;
    if(d*(x-best)>0)return {relation:'live'};
    const gap=d*(target-best);
    return {relation:gap>0?'beyond':gap===0?'at':'inside',
      toPeak:100*d*(best-x)/x,extra:100*Math.max(0,gap)/x};
  }
  function net(d,z,target,stop,feeBp,slipBp){
    if(!side(d)||![z,target,stop].every(price)||d*(target-z)<=0||d*(z-stop)<=0||
       ![feeBp,slipBp].every(v=>Number.isFinite(v)&&v>=0&&v<10000))return null;
    const i=z*(1+d*slipBp/10000);
    function result(exit){
      const o=exit*(1-d*slipBp/10000);
      return 100*(d*(o-i)-(i+o)*feeBp/10000)/i;
    }
    const tp=result(target),sl=result(stop);
    if(!Number.isFinite(tp)||!Number.isFinite(sl))return null;
    const r=tp>1e-12&&sl<0?tp/-sl:null;
    return {tp,sl,ratio:Number.isFinite(r)?r:null};
  }

  // First approach to the OLD guard, from the break close. One attempt, 4h.
  function retest(bars,d,g,close){
    const far=c=>400*d*(c-g)>g;
    let left=far(close),last=close,approach=0,confirm=0,cancelled=false;
    for(let i=0;i<Math.min(bars.length,16);i++){
      const {l,h,c}=bars[i];
      if(d*(last-g)<=0&&d*(c-g)<=0){cancelled=true;break}
      if(!approach&&left&&400*d*((d===1?l:h)-g)<=g)approach=i+1;
      if(approach&&i+1>approach&&far(c)&&d*(c-last)>0&&d*(c-bars[approach-1].c)>0){
        confirm=i+1;break;
      }
      left||=far(c);last=c;
    }
    return {approach,confirm,cancelled,windowDone:bars.length>=16};
  }

  // P is the OPEN 15 minutes after the confirmed break. No in-progress bar.
  function movement(bars,d){
    if(!bars.length)return null;
    const P=bars[0].o,C=bars.at(-1).c;
    let peak=P,high=P,low=P,last=null;
    for(const [i,b] of bars.entries()){
      const extreme=d>0?b.h:b.l;
      if(d*(extreme-peak)>0){peak=extreme;last=i}
      high=Math.max(high,b.h);low=Math.min(low,b.l);
    }
    return {P,C,peak,high,low,ageMin:last===null?null:15*(bars.length-1-last),
      stepPct:C===P?0:100*d*(C-P)/P,maxPct:100*Math.abs(peak-P)/P,
      givebackPp:100*Math.abs(peak-C)/P,spanPct:100*(high-low)/P,bars};
  }
  function band(bars){
    if(bars.length<8)return 'pending';
    const p=bars[0].o,out=b=>400*Math.abs(b.c-p)>p;
    return out(bars[7])?'outside':bars.slice(0,7).some(out)?'returned':'stayed';
  }

  // The host must pass the snapshot accepted by RatingsStructure.readSnapshot.
  // Never infer a missing event from a new guard, rating or wick.
  function spot({symbol,source,step,at,live,verified,snapshot:s,quarter}={}){
    if(symbol!=='ETHUSDT'||source!=='SPOT'||step!==.01||live!==true||verified!==true||
       s?.symbol!==symbol||s.version!=='mi-stage10-v1'||!Number.isSafeInteger(at)||
       !Number.isSafeInteger(s.asOf)||s.asOf<=0||s.asOf%Q||s.asOf>at||at-s.asOf>=Q||
       !Array.isArray(s.prices)||s.prices.length!==672||!Array.isArray(s.journal)||
       !Array.isArray(quarter))return null;
    const events=s.journal.filter(e=>e?.stream==='strict:16'&&e.type==='native_break_confirmed');
    if(!events.length||events.some(e=>!Number.isSafeInteger(e.t)||e.t<=0||e.t%H4||e.t>s.asOf))return null;
    const latest=events.reduce((a,b)=>a.t>b.t?a:b);
    const {t,price:g}=latest,deadline=t+life;
    if(at>=deadline||!tick(g)||events.filter(e=>e.t===t).length!==1)return null;
    const frame=s.frames?.[16]?.confirmed;
    if(frame&&((frame.t===t&&!frame.close_breach)||(frame.t>t&&frame.close_breach)))return null;
    const n=(s.asOf-t)/Q,close=s.prices[671-n],d=Math.sign(close-g);
    // d on the EVENT denotes the retired structure, not the side of the break.
    if(!tick(close)||!side(d)||(latest.close!=null&&latest.close!==close)||
       (latest.d!=null&&latest.d!==-d))return null;
    // The local series was validated for regular 15m cadence. Check every
    // overlapping close and the exact opening times before using its H/L.
    const start=(t-Q-quarter[0]?.t)/Q;
    if(!Number.isInteger(start)||start<0||start+n>=quarter.length)return null;
    const bars=[];
    for(let k=0;k<=n;k++){
      const b=quarter[start+k];
      if(!b||b.t!==t+(k-1)*Q)return null;
      const c=cents(b.c);
      if(!c||c!==s.prices[671-n+k])return null;
      if(k===0)continue;
      const o=cents(b.o),h=cents(b.h),l=cents(b.l);
      if(!o||!h||!l||l>Math.min(c,o)||h<Math.max(c,o))return null;
      bars.push({o,h,l,c});
    }
    const walk=bars.slice(1);
    return {t,guard:g,close,d,asOf:s.asOf,deadline,anchorAt:t+Q,
      move:movement(walk,d),band:band(walk),test:retest(bars,d,g,close)};
  }
  return {room,net,spot,cents};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SituationPath;
