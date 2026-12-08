// SPDX-License-Identifier: MPL-2.0
'use strict';
function priceZones(bars,lastClosed,reference,tick){
  const start=Math.max(0,lastClosed-299),radius=3;
  const zones=[];
  for(const side of ['support','resistance']){
    const support=side==='support',field=support?'l':'h',pivots=[];
    for(let i=start+radius;i<=lastClosed-radius;i++){
      const price=bars[i][field];
      let pivot=true;
      for(let j=i-radius;j<=i+radius;j++){
        if(j===i)continue;
        const other=bars[j][field];
        if((support?other<price:other>price)||(j<i&&other===price)){pivot=false;break}
      }
      if(pivot)pivots.push({price,index:i});
    }
    pivots.sort((a,b)=>a.price-b.price);
    const candidates=[];
    for(let first=0;first<pivots.length;){
      const low=pivots[first].price,tolerance=Math.max(tick,low*.003);
      let next=first+1,latest=pivots[first].index;
      while(next<pivots.length&&pivots[next].price-low<=tolerance){
        latest=Math.max(latest,pivots[next].index);
        next++;
      }
      const high=pivots[next-1].price;
      if(next-first>=2&&(support?high<reference:low>reference)){
        candidates.push({side,low,high,confirmed:latest+radius});
      }
      first=next;
    }
    const nearest=support?candidates.at(-1):candidates[0];
    if(nearest)zones.push(nearest);
  }
  return zones;
}
if(typeof module!=='undefined')module.exports=priceZones;
