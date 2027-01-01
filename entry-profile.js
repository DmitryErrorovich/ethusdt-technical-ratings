// SPDX-License-Identifier: MPL-2.0
// Minute reference plans. Spot continuity and the feed's as-of time are checked by the caller.
(function(root){
  'use strict';
  const Plan=typeof module==='object'&&module.exports?require('./entry-plan.js'):root.EntryPlan;
  const profiles=Object.freeze({
    '15m':Object.freeze({period:15,minutes:90,take:50,stop:50}),
    '1h':Object.freeze({period:60,minutes:360,take:100,stop:100}),
    '4h':Object.freeze({period:240,minutes:1440,take:200,stop:100})
  });
  const check=value=>{if(!value)throw Error('Не удалось проверить план USD-M')};
  const cents=p=>Number.isSafeInteger(p)&&p>0&&p<=20000000;
  function bar(row){
    check(Array.isArray(row)&&row.length===4);
    const [o,h,l,c]=row;
    check(cents(o)&&cents(h)&&cents(l)&&cents(c)&&h>=Math.max(o,c)&&l<=Math.min(o,c));
  }
  function terms(p,d){
    return {d,target:p.tp/100,stop:p.stop/100,tick:.01,minR:1,qty:1,leverage:1,
      feeIn:5,feeOut:5,slipIn:2,slipOut:2};
  }
  function anchor(cfg,d,i,start,C){
    const level=bp=>Math.floor((C*(10000+d*bp)+5000)/10000);
    const tp=level(cfg.take),stop=level(-cfg.stop);
    check(cents(tp)&&cents(stop)&&d*(tp-C)>0&&d*(C-stop)>0);
    // Reuse the site's exact fee calculation and its direction-specific tick rounding.
    const q=Plan.evaluate(terms({tp,stop},d),C/100);
    check(q?.inside&&q.limit!==null);
    const limit=Math.round(q.limit*100);
    check(cents(limit)&&d*(tp-limit)>0&&d*(limit-stop)>0);
    return {i,start,C,tp,stop,limit,minutes:cfg.minutes,first:null,touch:null,touchHow:null,
      losses:0,regains:0,lastVisit:null,visits:0,end:null};
  }
  // All times in a plan are absolute minute offsets from t, including subsequent plans.
  // bars contains only closed candles. During replay active must repeat the opening price.
  function evaluate({tf,t,d,bars,active,renew=false}){
    check(typeof tf==='string'&&Object.hasOwn(profiles,tf));
    const cfg=profiles[tf];
    check(Number.isSafeInteger(t)&&t>0&&t%(cfg.period*60000)===0&&(d===1||d===-1)&&
      Array.isArray(bars)&&typeof renew==='boolean');
    bar(active);
    const plans=[];
    let p=null,inZone=false;
    function finish(out,at,how){
      p.end=Object.freeze({out,at,how});
      Object.freeze(p);
    }
    for(let k=0;k<=bars.length;k++){
      const live=k===bars.length,row=live?active:bars[k];
      if(!live)bar(row);
      const [o,h,l]=row;
      if(p&&!p.end){
        // The expiry opening belongs to the next window, not the expired one.
        if(k-p.start===p.minutes)finish('time',k,'time');
        else if(d*(o-p.stop)<=0)finish('sl',k,'gap');
        else if(d*(o-p.tp)>=0)finish('tp',k,'gap');
      }
      if(!p||p.end){
        if(p&&(!renew||p.end.out==='both'))break;
        p=anchor(cfg,d,plans.length,k,o);
        plans.push(p);
        inZone=false;
      }
      // Only a sequence of qualifying opens is a visit. A wick cannot start a new one.
      const fair=d*(o-p.limit)<=0;
      if(fair&&!inZone){
        if(p.first===null)p.first=k;
        else p.regains++;
        if(p.touch===null){p.touch=k;p.touchHow='open'}
        p.visits++;
        p.lastVisit=k;
      }else if(!fair&&inZone)p.losses++;
      inZone=fair;
      const fav=d===1?h:l,adv=d===1?l:h;
      const hit=d*(fav-p.tp)>=0,stopped=d*(adv-p.stop)<=0;
      const at=live?k:k+1,how=live?'live':'bar';
      if(hit||stopped){
        // No order can be inferred for a two-sided range. Never start a cycle from it.
        finish(hit&&stopped?'both':hit?'tp':'sl',at,how);
        if(!renew||p.end.out==='both')break;
      }else if(p.touch===null&&d*(adv-p.limit)<=0){
        p.touch=at;p.touchHow=how;
      }
    }
    const price=active[3];
    let quote=null,near=null;
    if(!p.end){
      Object.freeze(p);
      quote=Plan.evaluate(terms(p,d),price/100);
      check(quote?.inside&&quote.risk>0&&quote.limit===p.limit/100);
      const k=bars.length-bars.length%15;
      if(k){
        const block=bars.slice(k-15,k);
        const width=Math.max(...block.map(b=>b[1]))-Math.min(...block.map(b=>b[2]));
        near=d*(price-p.stop)<=width;
      }
    }
    return {plans:Object.freeze(plans),price,quote,near};
  }
  const api=Object.freeze({evaluate,profiles});
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.EntryProfile=api;
})(globalThis);
