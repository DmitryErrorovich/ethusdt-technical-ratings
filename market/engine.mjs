// Stage 10, ETHUSDT spot. Streaming port of the lab's Python engine.
// All timestamps are UTC ms. OHLC and boundaries are integer cents.
import {createHash} from 'node:crypto';
export const Q=900000, VERSION='mi-stage10-v1';
export const periods=[1,4,16], rules=['original','strict'];
const fields='t d anchor_t anchor_confirm anchor guard_t guard_confirm guard guard_known high_t high_confirm high low_t low_confirm low leg_lo leg_hi depth_lo depth_hi flip promotion wick_breach close_breach gap close'.split(' ');
export function invariant(ok,why='inconsistent state'){ if(!ok) throw Error(why) }
function pivot([t,o,h,l,c],window,d,now){
  const v=d===1?l:h;
  return {t,confirm:now,v,lo:Math.max(0,d*(c-v),...window.slice(3).map(b=>d*(b[d===1?2:3]-v))),hi:h-l,clean:true};
}
const triple=p=>p?[p.t,p.confirm,p.v]:[-1,-1,0];
const depth=(progress,x)=>x?Math.max(0,1-progress/x):null;

function update(a,bar){
  const [t,o,h,l,c]=bar,now=t+a.step,gap=a.last!==t;
  if(gap){
    a.window=[]; a.hi=a.lo=a.anchor=a.guard=a.pending=null;
    a.d=0; a.known=a.since=-1; a.floor=a.cap=0; a.move_id=null;
  }
  const before=a.d,w=a.window=[...a.window,bar].slice(-5);
  let nh=null,nl=null;
  if(w.length===5){
    const others=[w[0],w[1],w[3],w[4]];
    if(others.every(x=>w[2][2]>x[2]))a.hi=nh=pivot(w[2],w,-1,now);
    if(others.every(x=>w[2][3]<x[3]))a.lo=nl=pivot(w[2],w,1,now);
  }
  if(a.hi)a.hi.lo=Math.max(a.hi.lo,a.hi.v-l);
  if(a.lo)a.lo.lo=Math.max(a.lo.lo,h-a.lo.v);
  const wb=Number(!!a.guard && a.d*((a.d===1?l:h)-a.guard.v)<0);
  const cb=Number(!!a.guard && a.d*(c-a.guard.v)<0);
  let want=a.d,prom=0;
  if(!a.d){
    want=a.hi&&c>a.hi.v?1:a.lo&&c<a.lo.v?-1:0;
    if(a.rule==='strict'&&a.since>=0&&want){
      const [origin,trigger]=want===1?[a.lo,a.hi]:[a.hi,a.lo];
      if(!origin||origin.confirm<=a.since||gap||want*(a.close-trigger.v)>0)want=0;
    }
  }else if(cb)want=-a.d;
  if(want!==a.d){
    const origin=want===1?a.lo:a.hi;
    a.pending=null;
    if(origin && want*(c-origin.v)>0 && (a.rule!=='strict'||origin.clean)){
      a.d=want; a.anchor={...origin}; a.guard={...origin}; a.known=a.move_id=now;
      a.since=-1; a.floor=origin.lo; a.cap=Math.max(a.floor,origin.hi);
    }else{
      a.d=0; a.anchor=a.guard=null; a.known=-1;
      a.since=now; a.floor=a.cap=0; a.move_id=null;
    }
  }else if(a.d){
    a.floor=Math.max(a.floor,a.d*((a.d===1?h:l)-a.anchor.v));
    a.cap=Math.max(a.cap,a.floor);
    const [point,prior]=a.d===1?[nl,a.hi]:[nh,a.lo];
    if(point&&prior&&a.guard.t<prior.t&&prior.t<point.t&&
       a.d*(point.v-a.guard.v)>0&&a.d*(prior.v-point.v)>0)
      a.pending=[{...point},{...prior}];
    if(a.pending){
      const [cand,tr]=a.pending;
      if(a.d*(c-cand.v)<0)a.pending=null;
      else if(a.d*(c-tr.v)>0){
        if(a.rule!=='strict'||cand.clean){a.guard={...cand};a.known=now;prom=1}
        a.pending=null;
      }
    }
  }
  // The new pivot is only checked for violations after its confirmation bar.
  for(const [p,d] of [[a.hi,-1],[a.lo,1],[a.pending?.[0],a.d]])
    if(p&&p.confirm<now&&d*(c-p.v)<0)p.clean=false;
  const progress=a.anchor?a.d*(c-a.anchor.v):0;
  const bounds=a.d?[depth(progress,a.floor),depth(progress,a.cap)].sort((x,y)=>x-y):[null,null];
  const values=[now,a.d,...triple(a.anchor),...triple(a.guard),a.known,...triple(a.hi),...triple(a.lo),
    a.floor,a.cap,...bounds,Number(before!==0&&a.d===-before),prom,wb,cb,Number(gap),c];
  a.last=now;a.close=c;
  a.row=Object.fromEntries(fields.map((f,i)=>[f,values[i]]));
  return a.row;
}

export function checkBar(bar){
  invariant(Array.isArray(bar)&&bar.length===5&&bar.every(Number.isSafeInteger),'invalid integer candle');
  const [t,o,h,l,c]=bar;
  invariant(t>=0&&t%Q===0&&l>0&&l<=Math.min(o,c)&&Math.max(o,c)<=h,'invalid OHLC');
}

export function validate(state){
  invariant(state.version===VERSION&&!state.incomplete&&state.last%Q===0,'bad version or time');
  checkBar(state.last_bar);
  invariant(state.last===state.last_bar[0]+Q,'ledger time');
  invariant(Object.keys(state.native).length===6);
  for(const n of periods){
    const rows=state.partial[n],boundary=state.last-state.last%(n*Q);
    invariant(Array.isArray(rows)&&rows.length===(state.last-boundary)/Q,'partial count');
    rows.forEach((v,i)=>{checkBar(v);invariant(v[0]===boundary+i*Q)});
    for(const rule of rules){
      const a=state.native[rule+':'+n];
      invariant(a.n===n&&a.rule===rule&&a.step===n*Q&&a.last===boundary&&a.row?.t===boundary&&a.row.d===a.d);
      if(a.d)invariant(a.guard?.v===a.row.guard&&a.anchor?.v===a.row.anchor&&a.known<=boundary);
    }
  }
  return state;
}

// A running stream never silently re-initialises when there is a gap.
export function feed(s,bar,availableAt){
  checkBar(bar);
  const [t,o,h,l,c]=bar,now=t+Q;
  invariant(Number.isSafeInteger(availableAt)&&now<=availableAt,'unclosed');
  if(t===s.last-Q && bar.every((v,i)=>v===s.last_bar[i]))return [];
  invariant(t===s.last,'gap or revision');
  const events=[];
  function emit(stream,type,level_id=null,meta={}){
    const id=createHash('sha256').update(JSON.stringify([VERSION,stream,now,type,level_id])).digest('hex');
    events.push({id,t:now,stream,type,level_id,...meta});
  }
  for(const gid of Object.keys(s.watch).sort()){
    const w=s.watch[gid],{key,d,v}=w;
    const back=d*(c-v)>=0,touch=d*((d===1?h:l)-v)>=0;
    if(touch&&!w.touch){emit(key,'post_break_first_touch',gid,{price:v}); w.touch=true}
    if(back!==w.back){emit(key,back?'post_break_return':'post_break_recross',gid,{price:v}); w.back=back}
    if(now%s.native[key].step===0&&back&&!w.native_return){
      emit(key,'post_break_native_return',gid,{price:v}); w.native_return=true;
    }
    if(now>=w.end){emit(key,'post_break_horizon_end',gid,{price:v,on_old_side:back});delete s.watch[gid]}
  }
  for(const key of Object.keys(s.native).sort()){
    const a=s.native[key];
    if(!a.guard||a.last!==t-t%a.step||s.partial[a.n].length!==t%a.step/Q)continue;
    const gid=key+':'+a.known,d=a.d,v=a.guard.v;
    const w=s.track[key]??={gid,touch:false,wick:false,close_beyond:false,ever_close:false,bar_touch:false,bar_wick:false,bar_close:false};
    invariant(w.gid===gid);
    const test=d*((d===1?l:h)-v),touch=test<=0,wick=test<0,beyond=d*(c-v)<0;
    if(touch&&!w.touch)emit(key,'touch_start',gid,{price:v});
    if(wick&&!w.wick)emit(key,'wick_cross',gid,{price:v});
    if(beyond&&!w.close_beyond){
      emit(key,w.ever_close?'child_recross':'child_close_beyond',gid,{price:v}); w.ever_close=true;
    }
    if(!beyond&&w.close_beyond)emit(key,'child_close_return',gid,{price:v});
    Object.assign(w,{touch,wick,close_beyond:beyond,bar_touch:w.bar_touch||touch,bar_wick:w.bar_wick||wick,bar_close:w.bar_close||beyond});
  }
  for(const n of periods){
    const step=n*Q,p=t%step===0?[]:s.partial[n];
    if(p.length||t%step===0)p.push(bar);
    s.partial[n]=p;
    if(now%step)continue;
    s.partial[n]=[];
    if(p.length!==n)continue;
    const nativeBar=[p[0][0],p[0][1],Math.max(...p.map(x=>x[2])),Math.min(...p.map(x=>x[3])),c];
    for(const rule of rules){
      const key=rule+':'+n,a=s.native[key],old=a.guard?key+':'+a.known:null,price=a.guard?.v;
      const d=a.d,move=a.move_id,w=s.track[key],row=update(a,nativeBar);
      if(row.gap&&old)emit(key,'level_data_reset',old,{price});
      if(w?.bar_wick&&!row.gap)emit(key,'native_bar_wick',old,{price,confirmed:!!row.close_breach});
      if(row.close_breach&&old){
        emit(key,'native_break_confirmed',old,{price,d});
        s.watch[old]={key,d,v:price,touch:false,back:false,native_return:false,end:now+48*Q};
      }
      const gid=a.guard?key+':'+a.known:null;
      if(gid!==old||row.gap){
        delete s.track[key];
        if(old&&!row.gap)emit(key,'level_retired',old,{price,reason:row.close_breach?'break':'promotion'});
        if(gid)emit(key,'level_installed',gid,{price:a.guard.v,origin:a.guard.t,confirmed:a.guard.confirm,move_id:a.move_id,promotion:!!row.promotion});
      }else if(w)Object.assign(w,{bar_touch:false,bar_wick:false,bar_close:false});
      if(move!==a.move_id)emit(key,'structure_changed',gid,{d:a.d,move_id:a.move_id});
    }
  }
  s.last=now;s.last_bar=bar;
  s.incomplete=Object.values(s.native).some(a=>a.last!==now-now%a.step||s.partial[a.n].length!==now%a.step/Q);
  return events;
}

export function view(s){
  const result={};
  for(const [key,a] of Object.entries(s.native)){
    const fresh=a.last!=null&&a.last===s.last-s.last%a.step&&s.partial[a.n].length===s.last%a.step/Q;
    const track=fresh?s.track[key]??null:null;
    let live=null;
    if(fresh&&a.d){
      const d=a.d,v=a.guard.v,ref=a.anchor.v,current=s.last_bar[4],progress=d*(current-ref);
      const excursion=Math.max(a.floor,...s.partial[a.n].map(b=>d*(b[d===1?2:3]-ref))),cap=Math.max(a.cap,excursion);
      live={close:current,as_of:s.last,age_ms:s.last-a.anchor.t,anchor_confirm:a.anchor.confirm,
        move_from_anchor_pct:100*(current/ref-1),max_excursion_pct:[100*excursion/ref,100*cap/ref],
        depth_bounds:excursion>0?[depth(progress,excursion),depth(progress,cap)].sort((x,y)=>x-y):[null,null],
        signed_distance_to_guard_pct:100*d*(current/v-1),
        current_bar_state:d*(current-v)<0?'beyond':track?.bar_close?'returned':track?.bar_wick?'wick_only':track?.bar_touch?'touch_only':'no_breach',
        next_native_close:s.last-s.last%a.step+a.step};
    }
    result[key]={confirmed:fresh?a.row:null,status:fresh?(a.d?'active':'unconfirmed'):'incomplete',intrabar:track,
      pending:fresh?a.pending:null,move_id:a.move_id,live};
  }
  return structuredClone(result);
}
