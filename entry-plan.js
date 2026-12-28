// SPDX-License-Identifier: MPL-2.0
// Quote a fixed plan or mark one existing fill. No orders, funding or liquidation model.
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.EntryPlan=api;
})(typeof globalThis==='undefined'?this:globalThis,function(){
  'use strict';
  const priceOk=x=>Number.isFinite(x)&&x>0&&x<=1e14;
  const costOk=x=>Number.isFinite(x)&&x>=0&&x<10000;

  // Use one integer scale for the supplied decimal quotes, rates, threshold and
  // order size. Comparing before division avoids rounding a failing tick up.
  function scaled(values){
    const parts=values.map(x=>{
      const [digits,exp='0']=String(x).split('e');
      const [whole,frac='']=digits.split('.');
      return [BigInt(whole+frac),frac.length-Number(exp)];
    });
    const decimals=Math.max(0,...parts.map(p=>p[1]));
    return {decimals,unit:10n**BigInt(decimals),
      values:parts.map(([n,d])=>n*10n**BigInt(decimals-d))};
  }
  const ceil=(n,d)=>(n+d-1n)/d;

  // Prices in USDT per asset, quantity in assets, fee/slippage in basis points.
  // fill.price already includes slippage. fill.fee is the whole entry fee in USDT.
  function evaluate(plan,price,fill=null){
    const {d,target,stop,tick,minR,qty,leverage,feeIn,feeOut,slipIn,slipOut,
      feeTarget=feeOut,feeStop=feeOut,slipTarget=slipOut,slipStop=slipOut}=plan||{};
    const marked=fill!==null;
    if((d!==1&&d!==-1)||![target,stop,tick,price].every(priceOk)||d*(target-stop)<=0||
       tick<1e-12||Math.max(target,stop,price)/tick>Number.MAX_SAFE_INTEGER/4||
       ![feeIn,feeOut,slipIn,slipOut,feeTarget,feeStop,slipTarget,slipStop].every(costOk)||
       !Number.isFinite(qty)||qty<=0||qty>1e9||
       !Number.isFinite(leverage)||leverage<1||leverage>1000||
       !Number.isFinite(minR)||minR<=0||minR>1e6||
       (marked&&(!priceOk(fill.price)||!Number.isFinite(fill.fee)||fill.fee<0)))return null;

    const {decimals,unit,values}=scaled([target,stop,tick,minR,qty,feeIn,feeOut,
      slipIn,slipOut,price,marked?fill.price:0,marked?fill.fee:0,
      feeTarget,feeStop,slipTarget,slipStop]);
    const [t,l,h,r,q,fi,fo,si,so,x,paidPrice,paidFee,ft,fs,st,ss]=values;
    const sign=BigInt(d),base=10000n*unit;
    const a=(base+sign*si)*(base+sign*fi);
    // The commission applies to the slipped execution price on each exit.
    const exitFactor=(fee,slip)=>(base-sign*slip)*(base-sign*fee);
    const b=exitFactor(fo,so),bt=exitFactor(ft,st),bs=exitFactor(fs,ss);
    const quote=n=>Number(n+'e-'+decimals);
    // A, B include both rate multipliers. Money has two additional scale
    // factors from price and quantity. Round once, when converting to USDT.
    const money=n=>Number(n+'e-'+(4*decimals+8));
    const amount=marked?paidPrice*q*base*base+sign*paidFee*unit*base*base:x*q*a;
    const cash=(p,factor)=>sign*(p*q*factor-amount);
    const up=cash(t,bt),down=-cash(l,bs),gain=money(up),risk=money(down),net=money(cash(x,b));
    const ratio=up>=0n&&risk>0?gain/risk:null;
    const entry=marked?fill.price:Number((x*(base+sign*si))+'e-'+(2*decimals+4));
    const fee=marked?fill.fee:money(x*q*(base+sign*si)*fi);
    const margin=entry*qty/leverage,roi=100*net/margin;
    if(!(margin>0)||![gain,risk,net,entry,fee,margin,roi,ratio??0].every(Number.isFinite))return null;

    // A hypothetical entry limit uses only the profile. A position's break-even
    // instead uses its own execution and fee, irrespective of entry estimates.
    const num=t*unit*bt+r*l*bs,den=(unit+r)*a*h;
    const edge=(d===1?num/den:ceil(num,den))*h;
    const limit=sign*(edge-l)>0n?quote(edge):null;
    const exitStep=q*b*h;
    const beTick=d===1?ceil(amount,exitStep):amount/exitStep;
    const be=beTick>0n?quote(beTick*h):null;
    const inside=sign*(x-l)>0n&&sign*(t-x)>0n;
    const pass=inside&&(marked?down>0n&&up*unit>=down*r:limit!==null&&sign*(edge-x)>=0n);
    return {gain,risk,ratio,limit,pass,be,net,margin,roi,entry,fee,inside};
  }
  return Object.freeze({evaluate});
});
