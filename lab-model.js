// SPDX-License-Identifier: MPL-2.0
// Frozen Strategy Lab v2.8 F. One-minute spot bars in integer cents.
// The chart strategy never imports this module.
const RiskLab=(()=>{
  'use strict';
  const data=typeof module==='object'?require('./lab-v28.json'):/* LAB_MODEL */null;
  const minute=60000, step=15*minute, horizon=360*minute;
  const fail=()=>{throw Error('Неполные минутные данные ETHUSDT.')};
  function parse(rows,start,end){
    if(!Array.isArray(rows)||!rows.length||rows.length!==(end-start)/minute+1)fail();
    return rows.map((r,i)=>{
      if(!Array.isArray(r)||r[0]!==start+i*minute)fail();
      const p=r.slice(1,5).map(x=>{
        const v=Number(x)*100;
        if(!Number.isFinite(v)||v<1||Math.abs(v-Math.round(v))>1e-5)fail();
        return Math.round(v);
      });
      const [o,h,l,c]=p;
      if(p.length!==4||l>Math.min(o,c)||h<Math.max(o,c))fail();
      return {t:r[0],o,h,l,c};
    });
  }
  function offset(b,t){
    const i=(t-b[0].t)/minute;
    if(b[i]?.t!==t)fail();
    return i;
  }
  function levels(ref,d,original=false){
    const goal=Math.ceil(ref/100),risk=original?Math.ceil(ref*75/10000):goal;
    return {goal:ref+d*goal,stop:ref-d*risk};
  }
  // Emit the same features as fit-v28.py. At i only the open is known.
  function features(b,j,i,d){
    const en=b[j].o,ref=b[i].o,age=i-j,prev=b[i-1].c;
    const {goal,stop}=levels(en,d,true);
    let hi=en,lo=en,travel=0,nHi=0,nLo=0,tHi=0,tLo=0;
    for(let k=j;k<i;k++){
      if(b[k].h>hi){hi=b[k].h;tHi=k-j+1;nHi++}
      if(b[k].l<lo){lo=b[k].l;tLo=k-j+1;nLo++}
      travel+=Math.abs(b[k].c-(k===j?en:b[k-1].c));
    }
    const vol={};let sum=0,top=0,bottom=Infinity;
    for(let n=1;n<=1440;n++){
      const candle=b[i-n];
      sum+=Math.log(candle.c/b[i-n-1].c)**2;
      if(n<=360){top=Math.max(top,candle.h);bottom=Math.min(bottom,candle.l)}
      if([15,30,60,180,360,1440].includes(n))vol[n]=100*Math.sqrt(sum);
    }
    const relative=(x,y)=>Math.log(Math.max(.001,vol[x])/Math.max(.001,vol[y]/Math.sqrt(y/x)));
    const base=Math.sqrt(Math.max(.01,vol[360])*Math.max(.01,vol[1440]/2));
    const prior=Math.sqrt(Math.max(0,vol[30]**2-vol[15]**2));
    const ratio=vol[15]/Math.max(1e-6,prior);
    const ret=n=>100*d*(prev/b[i-n-1].c-1);
    const move=age?100*d*(prev-en)/en:0;
    const fav=d>0?hi:lo,adv=d>0?lo:hi,den=Math.max(age,15);
    const pos=(prev-bottom)/Math.max(1,top-bottom);
    const x={
      logScale:Math.log(base),logRatio15:Math.log(Math.min(50,Math.max(.02,ratio))),
      logR15:relative(15,60),logR30:relative(30,180),logR60:relative(60,360),
      logR180:relative(180,1440),logR360:relative(360,1440),
      ret15:ret(15),ret30:ret(30),ret60:ret(60),
      accel15:ret(15)-100*d*(b[i-16].c/b[i-31].c-1),
      move,pastMFE:100*d*(fav-en)/en,pastMAE:100*d*(en-adv)/en,
      efficiency:travel?Math.abs(prev-en)/travel:0,
      minutesSinceFavFrac:(age-(d>0?tHi:tLo))/den,minutesSinceAdvFrac:(age-(d>0?tLo:tHi))/den,
      favExtRate:(d>0?nHi:nLo)/den,advExtRate:(d>0?nLo:nHi)/den,
      ageFrac:age/360,range6:100*(top-bottom)/prev,rangePos6:d>0?pos:1-pos,
      distOldFav:Math.max(0,100*d*(goal-ref)/ref),distOldAdv:Math.max(0,100*d*(ref-stop)/ref),
      isOriginal:1,d,stopTouched:+(d*(adv-stop)<=0||d*(ref-stop)<=0),
      targetTouched:+(d*(fav-goal)>=0||d*(ref-goal)>=0)
    };
    x.retracement=Math.max(0,x.pastMFE-move);
    x.recovery=move+x.pastMAE;
    const m=data.fit;
    const log=m.cols.reduce((s,k,n)=>s+m.coef[n]*(x[k]-m.center[n])/m.scale[n],m.intercept)+m.calibrationLog;
    if(!Number.isFinite(log))fail();
    return {scale:base*Math.exp(Math.min(3,Math.max(-3,log))),ratio,ret15:x.ret15};
  }
  // Each record sequence represents one path plus its log-price mirror.
  // Never guess the order when both barriers cross inside the same minute.
  function probabilities(scale,ref,d){
    const {goal,stop}=levels(ref,d);
    const up=Math.log(Math.max(goal,stop)/ref)/scale;
    const down=-Math.log(Math.min(goal,stop)/ref)/scale;
    const counts=[0,0,0,0,0,0];
    for(const path of data.paths)for(const sign of [1,-1]){
      let high=false,low=false,first=0;
      for(const row of path){
        const triple=Array.isArray(row);
        const h=triple?(sign>0?row[1]:-row[2]):row*sign;
        const l=triple?(sign>0?row[2]:-row[1]):row*sign;
        const open=triple?row[0]*sign:0;
        high=high||h>=up;
        low=low||l<=-down;
        if(!first&&(high||low)){
          first=!low||open>=up?1:!high||open<=-down?-1:2;
        }
        if(high&&low)break;
      }
      const code=high&&low?(first===2?4:first===d?2:3):!first?5:first===d?0:1;
      counts[code]++;
    }
    const p=counts.map(n=>n/(data.paths.length*2));
    return {goal,stop,p,first:p[0]+p[2],opposite:p[1]+p[3],unknown:p[4],neither:p[5]};
  }
  function predict(b,entry,d,t){
    const j=offset(b,entry),i=offset(b,t);
    if(entry%3600000||![1,-1].includes(d)||i<1441||i<j||i-j>=360||(i-j)%15)fail();
    const ref=b[i].o,{scale,ratio,ret15}=features(b,j,i,d);
    return {entry,d,t,ref,scale,ratio,ret15,move:100*d*(ref/b[j].o-1),
      ...probabilities(scale,ref,d)};
  }
  function resolve(b,r,now){
    if(now<r.t+horizon)return null;
    const i=offset(b,r.t);
    if(b[i].o!==r.ref||b[i+359]?.t!==r.t+359*minute)fail();
    for(let k=i;k<i+360;k++){
      const {o,h,l}=b[k];
      const hit=r.d===1?h>=r.goal:l<=r.goal;
      const bad=r.d===1?l<=r.stop:h>=r.stop;
      if(hit||bad){
        const outcome=!bad||r.d*(o-r.goal)>=0?'goal':!hit||r.d*(o-r.stop)<=0?'stop':'unknown';
        return {outcome,at:b[k].t};
      }
    }
    return {outcome:'neither',at:r.t+horizon};
  }
  return {version:data.version,minute,step,horizon,parse,predict,resolve};
})();
if(typeof module!=='undefined')module.exports=RiskLab;
