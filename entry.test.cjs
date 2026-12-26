// SPDX-License-Identifier: MPL-2.0
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {assess}=require('./entry.js');
const zeroText='Цель только покрывает расходы';

// For each pair, the quoted gain exactly offsets fees and slippage.
// Mirror the pair for SHORT. Test both neighboring ticks independently.
const examples=[
  [99,101,100,0,100],
  [0.99,1.01,0,100,10000],
  [98.01,102.01,100,100,100],
  [99.875,100.125,12.5,0,1000]
];
for(const d of [1,-1]){
  const side=d===1?'LONG':'SHORT';
  for(const [lo,hi,feeBps,slipBps,scale] of examples){
    test(side+' · exact zero and adjacent ticks · fee '+feeBps+', slip '+slipBps,()=>{
      const [entry,target]=d===1?[lo,hi]:[hi,lo];
      const p={d,C:entry,entry,target,stop:d===1?lo*.5:hi*1.5,tick:1/scale,
        feeBps,slipBps,minR:1,elapsed:0,duration:60};
      const z=assess(p);
      assert.equal(z.status,'breakeven');
      assert.equal(z.headline,zeroText);
      assert.equal(z.breakEven,true);
      assert.equal(z.positive,false);
      assert.equal(z.gain,0);
      assert.equal(z.ratio,0);
      assert.equal(z.pass,false);
      const adjust=ticks=>assess({...p,target:(Math.round(target*scale)+d*ticks)/scale});
      const loss=adjust(-1),profit=adjust(1);
      assert.equal(loss.status,'loss');
      assert.equal(loss.headline,'Цель не покрывает расходы');
      assert.equal(loss.breakEven,false);
      assert.ok(loss.gain<0&&!loss.pass);
      assert.equal(profit.status,'outside');
      assert.equal(profit.breakEven,false);
      assert.ok(profit.gain>0&&profit.ratio>0&&!profit.pass);
      assert.doesNotMatch(profit.headline,/покрывает расходы/);
    });
  }
  test(side+' · exact zero at obstacle, no room and plan status priorities',()=>{
    const entry=d===1?99:101,target=d===1?101:99;
    const p={d,C:entry,entry,target,stop:entry-10*d,feeBps:100,slipBps:0,
      tick:.01,minR:1,elapsed:0,duration:60};
    const q=assess({...p,target:target+20*d,obstacle:target});
    assert.equal(q.status,'inside');
    assert.equal(q.route.breakEven,true);
    assert.equal(q.route.gain,0);
    assert.equal(q.route.pass,false);
    const tight=assess({...p,stop:entry-d*.01});
    assert.equal(tight.status,'no_room');
    assert.ok(tight.detail.startsWith(zeroText+'.'));
    assert.equal(tight.pass,false);
    assert.equal(assess({...p,ended:true}).status,'ended');
    assert.equal(assess({...p,elapsed:60}).status,'ended');
    assert.equal(assess({...p,elapsed:1,gap:true}).status,'unknown');
    assert.equal(assess({...p,feeBps:null}).status,'costs');
  });
}
