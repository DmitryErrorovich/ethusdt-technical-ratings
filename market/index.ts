// Supabase Edge Function. Only GET exposes the public, derived ETHUSDT snapshot.
// POST accepts a single-use ticket issued by the database. No client-directed orders.
import postgres from 'npm:postgres@3.4.7'
import seed from './seed.json' with {type:'json'}
import {restore,collect,advance,WEEK} from './refresh.mjs'
import {invariant} from './engine.mjs'

const sql=postgres(Deno.env.get('SUPABASE_DB_URL')!,{
  max:1,prepare:false,idle_timeout:5,connect_timeout:8
})
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'
}})
async function sync(id:string){
  const [record]=await sql`select watermark,checkpoint,checksum,snapshot->'journal' as journal
    from market_intelligence.stream where symbol='ETHUSDT'`
  const rows=await sql`select t::text,o,h,l,c from market_intelligence.candles order by t desc limit ${WEEK}`
  const recent=rows.reverse().map(b=>[Number(b.t),b.o,b.h,b.l,b.c])
  const s=restore(record,seed,recent)
  const base=s.last, batch=await collect(s)
  const {events,snapshot,checksum}=advance(s,batch,recent,record?.journal||[])
  invariant(snapshot.prices.length>=WEEK,'not enough history')
  return await sql.begin(async db=>{
    await db`select pg_advisory_xact_lock(39717,10)`
    const [current]=await db`select watermark,checksum from market_intelligence.stream where symbol='ETHUSDT' for update`
    invariant(current?.checksum===record?.checksum && (current?Number(current.watermark)===base:!record),'another writer')
    if(batch.bars.length){
      await db`insert into market_intelligence.candles(t,o,h,l,c)
        select (b->>0)::bigint,(b->>1)::integer,(b->>2)::integer,(b->>3)::integer,(b->>4)::integer
        from jsonb_array_elements(${db.json(batch.bars)}::jsonb) b`
      await db`insert into market_intelligence.events(id,t,stream,kind,payload)
        select e->>'id',(e->>'t')::bigint,e->>'stream',e->>'type',e
        from jsonb_array_elements(${db.json(events)}::jsonb) e`
      await db`insert into market_intelligence.stream(symbol,watermark,checkpoint,checksum,snapshot)
        values('ETHUSDT',${s.last},${db.json(s)},${checksum},${db.json(snapshot)})
        on conflict(symbol) do update set watermark=excluded.watermark,checkpoint=excluded.checkpoint,
        checksum=excluded.checksum,snapshot=excluded.snapshot,updated_at=now()`
    }
    const status=batch.target===s.last?'ok':'backfill'
    await db`update market_intelligence.runs set finished=now(),status=${status},watermark=${s.last},
      n_bars=${batch.bars.length} where request_id=${id}`
    return {status,asOf:s.last,bars:batch.bars.length,events:events.length}
  })
}
Deno.serve(async req=>{
  let id:string|undefined
  try{
    if(req.method==='GET'){
      const [row]=await sql`select snapshot from market_intelligence.stream where symbol='ETHUSDT'`
      return row?reply(row.snapshot):reply({error:'initialising'},503)
    }
    if(req.method!=='POST')return reply({error:'method'},405)
    const token=req.headers.get('x-mi-ticket')||''
    if(!/^[a-f0-9]{64}$/.test(token))return reply({error:'unauthorized'},401)
    const [run]=await sql`update market_intelligence.runs set digest=null,status='processing'
      where issued>=now()-interval '120 seconds' and status='queued'
      and digest=sha256(convert_to(${token}::text,'UTF8')) returning request_id::text`
    if(!run)return reply({error:'unauthorized'},401)
    id=String(run.request_id)
    return reply(await sync(id))
  }catch(e){
    // Only controlled diagnostic text and database error codes leave the worker.
    const msg=e instanceof Error?e.message:''
    const issue=/^(exchange \d{3}|exchange clock|exchange revision|unexpected price precision|incomplete exchange response|incorrect interval|bad version or time|checkpoint mismatch|ledger (?:length|gap|mismatch)|another writer|missing checkpoint|not enough history|future checkpoint)$/.test(msg)
      ?msg:(typeof e==='object'&&e&&'code' in e?String(e.code).slice(0,8):'unavailable')
    console.error('ETHUSDT',issue)
    if(id)await sql`update market_intelligence.runs set finished=now(),status=${'error '+issue} where request_id=${id}`.catch(()=>{})
    return reply({error:'unavailable'},503)
  }
})
