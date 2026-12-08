// SPDX-License-Identifier: MPL-2.0
'use strict';
// Equally spaced candles. Fit close = intercept + slope * barIndex.
function fitChartTrend(bars,live){
  const count=bars.length-(live?1:0);
  if(count<2)return null;
  const middle=(count-1)/2,base=bars[0].c;
  let sum=0,covariance=0,variance=0;
  for(let i=0;i<count;i++){
    const offset=i-middle,priceDelta=bars[i].c-base;
    sum+=priceDelta;
    covariance+=offset*priceDelta;
    variance+=offset*offset;
  }
  const slope=covariance/variance,intercept=base+sum/count-slope*middle;
  let sumSquares=0;
  for(let i=0;i<count;i++){
    const residual=bars[i].c-(intercept+slope*i);
    sumSquares+=residual*residual;
  }
  const halfWidth=2*Math.sqrt(sumSquares/count);
  return {count,slope,intercept,halfWidth};
}

function trendChannelAt(fit,bars,i){
  if(i<0||i>=fit.count)return null;
  const center=fit.intercept+fit.slope*i,upper=center+fit.halfWidth,lower=center-fit.halfWidth;
  const tolerance=8*Number.EPSILON*Math.max(1,Math.abs(upper),Math.abs(lower));
  const sideOf=(price,hi,lo)=>price>hi+tolerance?1:price<lo-tolerance?-1:0;
  const bar=bars[i],side=sideOf(bar.c,upper,lower);
  const previous=i>0?sideOf(bars[i-1].c,upper-fit.slope,lower-fit.slope):side;
  return {upper,lower,side,breakout:side!==0&&side!==previous,returned:side===0&&previous!==0,
    wickUp:bar.h>upper+tolerance,wickDown:bar.l<lower-tolerance};
}
if(typeof module!=='undefined'){
  module.exports=fitChartTrend;
  module.exports.trendChannelAt=trendChannelAt;
}
