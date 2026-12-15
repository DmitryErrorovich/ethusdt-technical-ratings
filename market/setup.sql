-- Hosted Supabase. Run once as the project owner. No API roles have table access.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create schema market_intelligence;
revoke all on schema market_intelligence from public, anon, authenticated;
create table market_intelligence.stream(
  symbol text primary key check (symbol='ETHUSDT'),
  watermark bigint not null check (watermark % 900000=0),
  checkpoint jsonb not null,
  checksum text not null,
  snapshot jsonb not null,
  updated_at timestamptz not null default now(),
  check (watermark=(checkpoint->>'last')::bigint and watermark=(snapshot->>'asOf')::bigint),
  check (checkpoint->>'version'='mi-stage10-v1')
);
create table market_intelligence.candles(
  t bigint primary key check (t % 900000=0),
  o int not null, h int not null, l int not null, c int not null,
  check (l>0 and l<=least(o,c) and h>=greatest(o,c))
);
create table market_intelligence.events(
  id text primary key, t bigint not null, stream text not null, kind text not null,
  payload jsonb not null, recorded_at timestamptz not null default now()
);
create index mi_events_recent on market_intelligence.events(stream,t desc);
create table market_intelligence.runs(
  request_id bigint primary key, issued timestamptz not null default now(),
  digest bytea, status text not null, finished timestamptz, watermark bigint, n_bars integer
);
alter table market_intelligence.stream enable row level security;
alter table market_intelligence.candles enable row level security;
alter table market_intelligence.events enable row level security;
alter table market_intelligence.runs enable row level security;
revoke all on all tables in schema market_intelligence from public, anon, authenticated;

-- Called by the owner from Cron. Each request gets a different short-lived key.
create function market_intelligence.tick() returns bigint
language plpgsql security invoker set search_path = '' as $$
declare
  nonce text := encode(extensions.gen_random_bytes(32),'hex');
  rid bigint;
begin
  delete from market_intelligence.runs where issued<now()-interval '30 days';
  select net.http_post(
    url:='https://jgxsobezqhqxcbcpzbrj.supabase.co/functions/v1/eth-structure',
    headers:=jsonb_build_object('Content-Type','application/json','x-region','eu-west-1','x-mi-ticket',nonce),
    body:='{}'::jsonb,timeout_milliseconds:=60000
  ) into rid;
  insert into market_intelligence.runs(request_id,digest,status)
    values (rid,sha256(convert_to(nonce,'UTF8')),'queued');
  return rid;
end $$;
revoke all on function market_intelligence.tick() from public, anon, authenticated;
