// SPDX-License-Identifier: MPL-2.0
'use strict';
const Triangles=(()=>{
  const radius=3;
  function pivot(bars,i){
    let high=true,low=true;
    for(let j=i-radius;j<=i+radius;j++){
      if(i===j)continue;
      if(bars[j].h>bars[i].h||(j<i&&bars[j].h===bars[i].h))high=false;
      if(bars[j].l<bars[i].l||(j<i&&bars[j].l===bars[i].l))low=false;
    }
    if(high===low)return null;
    return {i,high,price:high?bars[i].h:bars[i].l};
  }
  const line=(a,b)=>({...a,slope:(b.price-a.price)/(b.i-a.i)});
  const value=(line,i)=>line.price+line.slope*(i-line.i);
  function fit(bars,points,confirmed,tick){
    const [a,b,c,d]=points,span=d.i-a.i;
    if(span<9||span>100)return null;
    const upper=a.high?line(a,c):line(b,d),lower=a.high?line(b,d):line(a,c);
    const width=i=>value(upper,i)-value(lower,i);
    const initial=width(a.i),remaining=width(confirmed);
    if(initial<=0||remaining<=2*tick||remaining>initial*.8)return null;
    const flat=Math.max(tick,initial*.08)/span;
    if(upper.slope>flat||lower.slope< -flat)return null;
    const flatTop=Math.abs(upper.slope)<=flat,flatBottom=Math.abs(lower.slope)<=flat;
    if(flatTop&&flatBottom)return null;
    for(let i=a.i;i<=confirmed;i++){
      if(bars[i].c>value(upper,i)+tick/2||bars[i].c<value(lower,i)-tick/2)return null;
    }
    const name=flatTop?'Восходящий':flatBottom?'Нисходящий':'Симметричный';
    return {name,upper,lower,confirmed,breakIndex:null,direction:0};
  }
  function at(bars,cutoff,tick){
    const points=[];
    let active=null;
    for(let i=2*radius;i<=cutoff;i++){
      if(active){
        const top=value(active.upper,i),bottom=value(active.lower,i);
        if(active.breakIndex!==null){
          if(i-active.breakIndex>8)active=null;
        }else if(top<=bottom)active=null;
        else if(bars[i].c>top+tick/2||bars[i].c<bottom-tick/2){
          active.breakIndex=i;
          active.direction=bars[i].c>top?1:-1;
        }
      }
      const p=pivot(bars,i-radius);
      if(!p)continue;
      const prev=points.at(-1);
      if(prev?.high===p.high){
        if(p.high?p.price<=prev.price:p.price>=prev.price)continue;
        points.pop();
      }
      points.push(p);
      if(points.length>4)points.shift();
      if(!active&&points.length===4)active=fit(bars,points,i,tick);
    }
    return active;
  }
  return {at,value};
})();
if(typeof module!=='undefined')module.exports=Triangles;
