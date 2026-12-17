// SPDX-License-Identifier: MPL-2.0
'use strict';
// All distances except pullback and the structural guard are measured
// from the specified entry. No decision here can update simulator state.
const Situation=(()=>{
  const valid=p=>Number.isFinite(p)&&p>0;
  function geometry(p,d,target,stop){
    if(![p,target,stop].every(valid)||![1,-1].includes(d))return null;
    const gain=100*d*(target-p)/p,risk=100*d*(p-stop)/p;
    if(gain<=0||risk<=0)return null;
    return {gain,risk,ratio:(target-p)/(p-stop)};
  }
  function checkpoint(m,index,step,cursor,now,failed){
    const trade=m.pos?.start===index?m.pos:m.trades.find(t=>t.start===index);
    if(!trade)return null;
    const closed=trade.end!=null;
    const provisional=closed&&m.live&&trade.end===m.b.length-1&&trade.why!=='Разворот';
    const start=m.b[index].t;
    const last=m.b.length-1;
    const fresh=!m.cached&&!failed&&m.live&&Number.isFinite(m.updated)&&
      m.updated<=now+5000&&now-m.updated<90000&&m.b[last].t<=m.updated&&m.updated<m.b[last].t+step;
    const max=(closed?Math.max(index,trade.end-1):last)-index;
    const current=!closed&&cursor==null;
    if(current&&!fresh)return {stale:true};
    // Replay checkpoints are bar opens known to precede the exit bar.
    // Only the open (never subsequent extremes) is known on that candle.
    const i=current?last:index+Math.max(0,Math.min(cursor??0,max));
    const {open,d}=trade,at=current?m.updated:m.b[i].t;
    const price=current?m.b[i].c:i===index?open:m.b[i].o;
    let high=Math.max(open,price),low=Math.min(open,price);
    for(let k=index;k<i+Number(current);k++){
      high=Math.max(high,m.b[k].h);low=Math.min(low,m.b[k].l);
    }
    const best=d>0?high:low;
    return {trade,closed,provisional,current,at,price,start,open,d,max,i,high,low,
      move:100*d*(price-open)/open,peak:100*d*(best-open)/open,
      pullback:100*d*(best-price)/best,worst:100*d*(open-(d>0?low:high))/open};
  }
  function plan(point,target,stop){
    const {d,price,open,high,low}=point;
    const before=geometry(open,d,target,stop),now=geometry(price,d,target,stop);
    const progress=valid(target)&&d*(target-open)>0?100*(price-open)/(target-open):null;
    const targetSeen=progress!==null&&(d>0?high>=target:low<=target);
    const stopSeen=valid(stop)&&d*(open-stop)>0&&(d>0?low<=stop:high>=stop);
    return {before,now,progress,targetSeen,stopSeen};
  }
  function recent(source,step,at,d){
    if(!source?.b.length)return null;
    const end=at-at%step;
    const i=(end-source.b[0].t)/step-1,b=source.b;
    if(i<2||!Number.isInteger(i)||i>=b.length-Number(!!source.live)||b[i].t!==end-step||
      b[i-2].t!==end-3*step)return null;
    const prev=100*d*(b[i-1].c/b[i-2].c-1),move=100*d*(b[i].c/b[i-1].c-1);
    const label=move<0?'Против сигнала':move===0?'Без движения':
      prev<=0?'По сигналу':move<prev?'Замедление':move>prev?'Ускорение':'Темп прежний';
    const volume=i>=20&&b[i-20].t===end-21*step?b.slice(i-20,i).reduce((s,c)=>s+c.v,0)/20:0;
    return {end,prev,move,label,volume:valid(volume)&&Number.isFinite(b[i].v)?b[i].v/volume:null};
  }
  function levels(zones,price,d,target){
    return zones.map(z=>{
      const edge=z.side==='support'?z.high:z.low;
      const gap=100*(edge-price)/price;
      return {...z,edge,gap,obstacle:valid(target)&&d*(edge-price)>0&&d*(target-edge)>0};
    });
  }
  function amplitude(bars,open){
    let high=open,low=open;
    for(const b of bars){high=Math.max(high,b.h);low=Math.min(low,b.l)}
    return 100*Math.max(high-open,open-low)/open;
  }
  return {geometry,checkpoint,plan,recent,levels,amplitude};
})();
if(typeof module!=='undefined')module.exports=Situation;
