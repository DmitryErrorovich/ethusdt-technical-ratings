/* Display-only bridge from the validated EntryCheck 07 snapshot to Entry 08.
   Host owns timing, current result and UI. Default off. No I/O. */
(function(host){
  'use strict';
  const Q=900000;
  function cent(price) {
    const n=Math.round(price*100);
    return Number.isFinite(price)&&n>0&&n<=20000000&&Math.abs(n-price*100)<1e-6?n:null;
  }
  function read(options,retest=host.Retest08) {
    try {
      if(options?.enabled!==true || options.market!=='USD-M') return null;
      const {feed:f,state:s,now}=options;
      if(!s?.now || s.end || s.step<2 || s.step>=24 || !Number.isInteger(s.step) ||
         f.symbol!=='ETHUSDT'||f.tick!==.01||s.t!==f.t||s.d!==f.d||s.at!==f.at||
         s.live!==f.live||typeof f.live!=='boolean'||s.step!==Math.floor((f.at-f.t)/Q)||
         cent(f.price)!==s.last||!Array.isArray(f.b))return null;
      const at=s.t+s.step*Q;
      if(!f.live && f.at!==at) return null;
      if(f.live && (!Number.isSafeInteger(now)||now<f.at-5000||now>=f.at+90000||now<at||now>=at+Q))return null;
      const bars=[];
      let open=null;
      for(const row of f.b){
        if(!Number.isSafeInteger(row?.t))return null;
        if(row.t<f.t||row.t>at)continue;
        if(row.t!==f.t+bars.length*Q||open!==null)return null;
        if(row.t===at){open=cent(row.o);continue}
        bars.push([row.o,row.h,row.l,row.c].map(cent));
      }
      if(bars.length!==s.step||!open||open!==s.now.p||s.now.i!==s.step)return null;
      const feed={t:f.t,d:f.d,at,bars,open};
      const state={t:s.t,d:s.d,C:s.C,tp:s.tp,stop:s.stop,step:s.step,ms:at,price:open,
                   eligible:true,terminal:false,quote:s.now};
      const event=retest.readForDisplay(feed,state);
      if(!event || !['active','back','cross'].includes(event.status))return null;
      const side=event.side==='tp'?'к цели':'к стопу';
      const msg={active:'на открытии цена оставалась у края',back:'на открытии цена уже вернулась в центр',
                 cross:'на открытии цена оказалась у противоположного края'}[event.status];
      return Object.freeze({event:Object.freeze(event),text:'Повторный подход '+side+' · +'+(s.step*15)+' мин · '+msg});
    } catch {return null}
  }
  const api=Object.freeze({read});
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else host.EntryRepeat08=api;
})(globalThis);
