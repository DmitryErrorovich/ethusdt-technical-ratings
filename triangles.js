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
  function convergingAt(bars,points,confirmed,tick,wedge){
    const [a,b,c,d]=points,span=d.i-a.i;
    if(span<9||span>100)return null;
    const upper=a.high?line(a,c):line(b,d),lower=a.high?line(b,d):line(a,c);
    const width=i=>value(upper,i)-value(lower,i);
    const initial=width(a.i),remaining=width(confirmed);
    if(initial<=0||remaining<=2*tick||remaining>initial*.8)return null;
    const flat=Math.max(tick,initial*.08)/span;
    const flatTop=Math.abs(upper.slope)<=flat,flatBottom=Math.abs(lower.slope)<=flat;
    let name;
    if(wedge){
      // Both boundaries travel in the same direction and converge between the actual touches.
      if(flatTop||flatBottom||Math.sign(upper.slope)!==Math.sign(lower.slope)||width(d.i)>initial*.70)return null;
      name=upper.slope>0?'Восходящий клин':'Нисходящий клин';
    }else{
      if(upper.slope>flat||lower.slope< -flat||(flatTop&&flatBottom))return null;
      name=flatTop?'Восходящий':flatBottom?'Нисходящий':'Симметричный';
    }
    for(let i=a.i;i<=confirmed;i++){
      if(bars[i].c>value(upper,i)+tick/2||bars[i].c<value(lower,i)-tick/2)return null;
    }
    return {name,upper,lower,confirmed,breakIndex:null,direction:0};
  }
  function channelAt(bars,points,confirmed,tick){
    const [a,b,c,d]=points,span=d.i-a.i;
    if(span<9||span>100)return null;
    const highs=a.high?[a,c]:[b,d],lows=a.high?[b,d]:[a,c];
    const highLine=line(...highs),lowLine=line(...lows);
    const width=value(highLine,d.i)-value(lowLine,d.i);
    if(width<4*tick||Math.abs(highLine.slope-lowLine.slope)*span>width*.30)return null;
    const slope=(highLine.slope+lowLine.slope)/2;
    // Bound a parallel channel by the outermost of each pair of touches.
    const upper={...highLine,slope},lower={...lowLine,slope};
    upper.price+=Math.max(0,highs[1].price-value(upper,highs[1].i));
    lower.price+=Math.min(0,lows[1].price-value(lower,lows[1].i));
    for(let i=a.i;i<=confirmed;i++){
      if(bars[i].c>value(upper,i)+tick/2||bars[i].c<value(lower,i)-tick/2)return null;
    }
    const name=Math.abs(slope)*span<width*.15?'Боковой канал':slope>0?'Восходящий канал':'Нисходящий канал';
    return {name,upper,lower,confirmed,expires:confirmed+2*span,breakIndex:null,direction:0};
  }
  function shouldersAt(bars,points,confirmed,tick){
    const [left,n1,head,n2,right]=points,sign=head.high?1:-1;
    const span=right.i-left.i,leftSpan=head.i-left.i,rightSpan=right.i-head.i;
    if(span<12||span>120||Math.max(leftSpan,rightSpan)>3*Math.min(leftSpan,rightSpan))return null;
    const neck=line(n1,n2),height=sign*(head.price-value(neck,head.i));
    if(height<6*tick||Math.abs(n1.price-n2.price)>height*.45)return null;
    for(const shoulder of [left,right]){
      if(sign*(head.price-shoulder.price)<height*.15||
         sign*(shoulder.price-value(neck,shoulder.i))<height*.2)return null;
    }
    if(Math.abs(left.price-right.price)>height*.35)return null;
    for(let i=head.i+1;i<confirmed;i++){
      if(sign*(bars[i].c-value(neck,i))< -tick/2)return null;
    }
    return {name:sign>0?'Голова и плечи':'Перевёрнутая голова и плечи',points:points.slice(),
      labels:['ЛП','Г','ПП'],extreme:head.price,neck,sign,confirmed,expires:confirmed+span,breakIndex:null,direction:0};
  }
  function doubleAt(bars,points,confirmed,tick){
    const [first,middle,last]=points,sign=first.high?1:-1;
    const span=last.i-first.i,left=middle.i-first.i,right=last.i-middle.i;
    if(span<9||span>100||Math.max(left,right)>3*Math.min(left,right))return null;
    const depth=Math.min(sign*(first.price-middle.price),sign*(last.price-middle.price));
    if(depth<Math.max(6*tick,middle.price*.003)||Math.abs(first.price-last.price)>depth*.2)return null;
    const neck={...middle,slope:0};
    if(sign*(bars[confirmed].c-middle.price)>= -tick/2){
      for(let i=last.i;i<confirmed;i++){
        if(sign*(bars[i].c-middle.price)< -tick/2)return null;
      }
    }
    return {name:first.high?'Двойная вершина':'Двойное дно',points,labels:['1','2'],neck,sign,
      extreme:first.high?Math.max(first.price,last.price):Math.min(first.price,last.price),
      confirmed,expires:confirmed+span,breakIndex:null,direction:0};
  }
  function advance(shape,bars,i,tick){
    if(!shape)return null;
    if(shape.breakIndex!==null)return i-shape.breakIndex<=8?shape:null;
    if(shape.expires!=null&&i>shape.expires)return null;
    const close=bars[i].c;
    let direction=0;
    if(shape.neck){
      if(shape.sign*(close-shape.extreme)>tick/2)return null;
      if(shape.sign*(close-value(shape.neck,i))< -tick/2)direction=-shape.sign;
    }else{
      const top=value(shape.upper,i),bottom=value(shape.lower,i);
      if(top<=bottom)return null;
      if(close>top+tick/2)direction=1;
      if(close<bottom-tick/2)direction=-1;
    }
    if(direction){shape.breakIndex=i;shape.direction=direction}
    return shape;
  }
  function detect(bars,cutoff,tick){
    const points=[];
    let triangle=null,channel=null,shoulders=null,double=null,wedge=null;
    for(let i=2*radius;i<=cutoff;i++){
      triangle=advance(triangle,bars,i,tick);
      channel=advance(channel,bars,i,tick);
      shoulders=advance(shoulders,bars,i,tick);
      double=advance(double,bars,i,tick);
      wedge=advance(wedge,bars,i,tick);
      const p=pivot(bars,i-radius);
      if(!p)continue;
      const prev=points.at(-1);
      if(prev?.high===p.high){
        if(p.high?p.price<=prev.price:p.price>=prev.price)continue;
        points.pop();
      }
      points.push(p);
      if(points.length>5)points.shift();
      if(!double&&points.length>=3)
        double=advance(doubleAt(bars,points.slice(-3),i,tick),bars,i,tick);
      if(points.length>=4){
        const four=points.slice(-4);
        triangle??=convergingAt(bars,four,i,tick,false);
        channel??=channelAt(bars,four,i,tick);
        wedge??=convergingAt(bars,four,i,tick,true);
      }
      if(!shoulders&&points.length===5)
        shoulders=advance(shouldersAt(bars,points,i,tick),bars,i,tick);
    }
    return {triangle,channel,shoulders,double,wedge};
  }
  const at=(bars,cutoff,tick)=>detect(bars,cutoff,tick).triangle;
  return {at,detect,value};
})();
if(typeof module!=='undefined')module.exports=Triangles;
