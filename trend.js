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
  return {count,slope,intercept};
}
if(typeof module!=='undefined')module.exports=fitChartTrend;
