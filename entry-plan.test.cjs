// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assess}=require('./entry.js');
const {evaluate}=require('./entry-plan.js');
const template={target:110,stop:90,d:1,tick:.01,qty:.375,leverage:7,minR:1,
  feeIn:5,feeOut:5,slipIn:2,slipOut:2};
const near=(x,y)=>assert.ok(Number.isFinite(x)&&Math.abs(x-y)<1e-10+1e-12*Math.abs(y), x+' != '+y);

test('Reject invalid prices, incomplete execution assumptions and malformed fills',()=>{
  assert.equal(evaluate(null,100),null);
  for(const field of Object.keys(template)){
    const wrong={...template,[field]:null};
    assert.equal(evaluate(wrong,100),null,field);
  }
  for(const bad of [{qty:0},{d:0},{leverage:.5},{leverage:Infinity},{feeIn:-1},
    {feeOut:10000},{slipOut:NaN},{slipIn:10000},{tick:0},{minR:0},{target:80}]){
    assert.equal(evaluate({...template,...bad},100),null);
  }
  for(const wrong of [NaN,0,-1,'100',Infinity])assert.equal(evaluate(template,wrong),null);
  for(const fill of [{price:90},{price:0,fee:1},{price:90,fee:-1},{price:90,fee:NaN}]){
    assert.equal(evaluate(template,100,fill),null);
  }
});

test('Target and stop overrides must be finite rates in basis points',()=>{
  for(const key of ['feeTarget','feeStop','slipTarget','slipStop']){
    for(const bad of [null,false,-.01,10000,NaN,Infinity,'0',{}]){
      assert.equal(evaluate({...template,[key]:bad},100),null,key);
    }
  }
});

for(const d of [1,-1]){
  const side=d===1?'long':'short';
  const p={...template,d,target:100+10*d,stop:100-10*d};
  test(side+' · independent exit rates pass at equality and reject the next tick',()=>{
    const plan={...p,tick:.05,qty:1,feeIn:0,slipIn:0,
      feeTarget:100,feeStop:0,slipTarget:0,slipStop:300};
    const edge=d===1?98.1:102.1;
    const v=evaluate(plan,edge);
    assert.equal(v.limit,edge);
    assert.equal(v.ratio,1);
    assert.equal(v.gain,d===1?10.8:11.2);
    assert.equal(v.risk,v.gain);
    for(const offset of [-1,0,1]){
      const price=Number((edge+d*plan.tick*offset).toFixed(2));
      assert.equal(evaluate(plan,price).pass,offset<=0);
      assert.equal(evaluate(plan,100,{price,fee:0}).pass,offset<=0);
    }
  });
  test(side+' · rate fallback is per field and current exit estimate stays independent',()=>{
    const common=evaluate(p,100);
    for(const key of ['feeTarget','feeStop','slipTarget','slipStop']){
      const isTarget=key.endsWith('Target');
      const field=key.startsWith('fee')?'feeOut':'slipOut';
      assert.deepEqual(evaluate({...p,[key]:p[field]},100),common);
      const changed=evaluate({...p,[key]:0},100);
      const both=evaluate({...p,[field]:0},100);
      assert.equal(changed.gain,isTarget?both.gain:common.gain);
      assert.equal(changed.risk,isTarget?common.risk:both.risk);
      for(const field of ['net','be','roi','fee','margin','entry'])assert.equal(changed[field],common[field]);
    }
    const plan={...p,feeTarget:2.25,feeStop:5.5,slipTarget:.75,slipStop:12.5,minR:1.75};
    const v=evaluate(plan,100);
    const cash=(x,f,s)=>{
      const exit=x*(1-d*s/10000);
      return p.qty*(d*(exit-v.entry)-exit*f/10000)-v.fee;
    };
    near(v.gain,cash(p.target,2.25,.75));
    near(v.risk,-cash(p.stop,5.5,12.5));
    near(v.ratio,v.gain/v.risk);
    assert.equal(evaluate(plan,v.limit).pass,true);
    assert.equal(evaluate(plan,Number((v.limit+d*.01).toFixed(2))).pass,false);
    const other=evaluate({...plan,feeOut:100,slipOut:150},100);
    for(const field of ['gain','risk','ratio','pass','limit'])assert.equal(other[field],v[field]);
    assert.notEqual(other.net,v.net);
    assert.notEqual(other.be,v.be);
  });
  test(side+' · symmetric limit, gain and risk stay compatible with the original panel',()=>{
    for(const [fee,slip] of [[0,0],[2,0],[5,2],[5,5],[.125,.75],[25,10]]){
      for(const minR of [.2,1,1.37,10])for(const x of [91,96.15,99.86,100,100.15,109.99]){
        const v=evaluate({...p,feeIn:fee,feeOut:fee,slipIn:slip,slipOut:slip,minR},x);
        const a=assess({...p,C:100,feeBps:fee,slipBps:slip,minR,entry:x,elapsed:0,duration:60});
        assert.equal(v.pass,a.pass);
        assert.equal(v.limit,a.limit);
        near(v.gain,a.gain*p.qty);
        near(v.risk,a.risk*p.qty);
        if(a.ratio===null)assert.equal(v.ratio,null);
        else near(v.ratio,a.ratio);
      }
    }
  });
  test(side+' · different rates on each leg, minimum acceptable quote and exit ticks',()=>{
    for(const tick of [.05,.01,.0001,1e-8]){
      const plan={...p,tick,feeIn:2,feeOut:5.25,slipIn:0,slipOut:.625,minR:1.75};
      const price=99.13;
      const v=evaluate(plan,price);
      const outside=x=>Number((x-d*tick).toFixed(8));
      const cash=q=>{
        const out=q*(1-d*.625/10000);
        return p.qty*(d*(out-price)-price*.0002-out*.000525);
      };
      near(v.gain,cash(p.target));
      near(v.risk,-cash(p.stop));
      near(v.net,cash(price));
      assert.equal(evaluate(plan,v.limit).pass,true);
      assert.equal(evaluate(plan,Number((v.limit+d*tick).toFixed(8))).pass,false);
      assert.ok(cash(v.be)>=-1e-12);
      assert.ok(cash(outside(v.be))<0);
    }
  });
  test(side+' · exact zero at target and no room inside stop',()=>{
    const x=d===1?99:101;
    const plan={...p,stop:x-d*.01,target:x+2*d,feeIn:100,feeOut:100,slipIn:0,slipOut:0};
    const v=evaluate(plan,x);
    assert.equal(v.be,plan.target);
    assert.equal(v.gain,0);
    assert.equal(v.ratio,0);
    assert.equal(v.limit,null);
    assert.equal(v.pass,false);
    assert.equal(evaluate({...plan,target:x+d},x).ratio,null);
  });
  test(side+' · fixed fill and total fee are applied once, regardless of earlier estimates',()=>{
    const fill={price:100.87,fee:.029};
    const plan={...p,qty:2.55};
    const cost=x=>x*(1-d*.0002);
    const cash=x=>2.55*(d*(cost(x)-fill.price)-cost(x)*.0005)-fill.fee;
    const first=evaluate(plan,100,fill);
    near(first.gain,cash(p.target));
    near(first.risk,-cash(p.stop));
    near(first.margin,fill.price*plan.qty/7);
    for(const x of [100,103.41,first.be,p.stop,p.target,p.stop-d]){
      const q=evaluate({...plan,feeIn:0,slipIn:0},x,fill);
      for(const k of ['entry','fee','margin','gain','risk','ratio','be'])assert.equal(q[k],first[k]);
      assert.equal(q.inside,x>90&&x<110);
      if(!q.inside)assert.equal(q.pass,false);
      near(q.net,cash(x));
      near(q.roi,100*cash(x)/q.margin);
    }
    assert.ok(evaluate(plan,first.be,fill).net>=0);
    assert.ok(evaluate(plan,Number((first.be-d*.01).toFixed(2)),fill).net<0);
  });
  test(side+' · a hypothetical execution freezes without changing its costs',()=>{
    const quote=evaluate(p,100);
    assert.equal(quote.entry,100+d*.02);
    near(quote.fee,quote.entry*p.qty*.0005);
    const ev=evaluate(p,100,{price:quote.entry,fee:quote.fee});
    for(const k of ['gain','risk','net','margin','be','roi'])near(quote[k],ev[k]);
    const spot=evaluate({...p,leverage:1},100);
    near(spot.net,quote.net);
    near(spot.margin,quote.margin*7);
    near(spot.roi*7,quote.roi);
  });
}
