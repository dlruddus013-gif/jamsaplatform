create or replace function public.silk_lf_conv(p_token text, p_from date, p_to date)
returns jsonb language plpgsql security definer set search_path to 'public','extensions' as $fn$
declare a public.silk_admins := public.silk__auth(p_token);
 f date := coalesce(p_from,(now() at time zone 'Asia/Seoul')::date);
 t date := coalesce(p_to,p_from,(now() at time zone 'Asia/Seoul')::date);
 t0 timestamptz; t1 timestamptz; r record; m record;
 win int := 120;   -- 홈페이지 판매채널 주문: 티켓 클릭 후 120분 이내
 ewin int := 15;   -- 시간 추정: 티켓 클릭 후 15분 이내 다른 채널 잠사 상품 주문
 res jsonb;
begin
 if t<f then t:=f; end if;
 if t-f>92 then f:=t-92; end if;
 t0 := f::timestamp at time zone 'Asia/Seoul'; t1 := (t+1)::timestamp at time zone 'Asia/Seoul';
 drop table if exists _cv_o; drop table if exists _cv_c; drop table if exists _cv_m;

 create temp table _cv_o on commit drop as
  select o.order_no, min(coalesce(o.pay_dt,o.order_dt)) as ts, max(o.channel) as channel,
    (array_agg(o.product order by o.id))[1] as product, count(*)::int as lines, sum(coalesce(o.qty,0))::int as qty, max(coalesce(o.amount,0))::bigint as amount,
    bool_and(o.status='취소완료') as canceled, bool_or(o.status='사용완료') as used,
    bool_or(o.product ~ '잠사|누에|플레이팜|양떼|오디|꽈배기') as jamsa, max(o.channel)='잠사박물관 홈페이지' as home,
    max(o.buyer_name) as bn, max(i.ip) as ip
  from lf_orders o left join lf_order_ip i on i.order_no=o.order_no
  where o.order_dt >= t0 - interval '1 day' and o.order_dt < t1 + interval '1 day' and coalesce(o.status,'')<>'미결제'
  group by o.order_no
  having min(coalesce(o.pay_dt,o.order_dt)) >= t0 and min(coalesce(o.pay_dt,o.order_dt)) < t1;

 create temp table _cv_c on commit drop as
  select e.sid, min(e.vid) as vid, max(e.ip) as ip, bool_or(e.mobile) as mobile, min(e.at) as fc, max(e.at) as lc, count(*)::int as n
  from silk_events e where e.day between f and t and e.type='click' and e.kind='ticket' and e.sid is not null group by e.sid;

 create temp table _cv_m (order_no text primary key, sid text, how text, lag int) on commit drop;

 -- ① 접속 IP 일치 (라이프도씨 주문 IP가 수집된 경우)
 insert into _cv_m
  select distinct on (o.order_no) o.order_no, c.sid, 'ip', greatest(0, extract(epoch from o.ts-c.fc)/60)::int
  from _cv_o o join _cv_c c on c.ip=o.ip
  where o.ip is not null and o.ts between c.fc - interval '10 min' and c.lc + interval '180 min'
  order by o.order_no, abs(extract(epoch from o.ts-c.lc));

 -- ② 잠사박물관 홈페이지 판매채널(la2fdoci.com/jamsahome) 주문 ↔ 직전 티켓 클릭 세션
 for r in select * from _cv_o o where o.home and not exists(select 1 from _cv_m x where x.order_no=o.order_no) order by o.ts loop
   select c.sid, case when c.lc<=r.ts then c.lc else c.fc end as k into m from _cv_c c
    where c.fc <= r.ts + interval '1 min' and c.fc >= r.ts - make_interval(mins=>win)
    order by exists(select 1 from _cv_m x where x.sid=c.sid), r.ts - (case when c.lc<=r.ts then c.lc else c.fc end) limit 1;
   if found then insert into _cv_m values (r.order_no, m.sid, 'home', greatest(0, extract(epoch from r.ts-m.k)/60)::int); end if;
 end loop;

 -- ③ 시간 추정: 아직 매칭 안 된 티켓 클릭 세션 → 15분 안의 다른 채널 잠사 상품 주문(1건)
 for r in select * from _cv_c c where not exists(select 1 from _cv_m x where x.sid=c.sid) order by c.fc loop
   select o.order_no, o.ts into m from _cv_o o
    where o.jamsa and not o.home and not o.canceled and o.ts > r.fc and o.ts <= r.lc + make_interval(mins=>ewin)
      and not exists(select 1 from _cv_m x where x.order_no=o.order_no)
    order by o.ts limit 1;
   if found then insert into _cv_m values (m.order_no, r.sid, 'time', greatest(0, extract(epoch from m.ts-r.fc)/60)::int); end if;
 end loop;

 select jsonb_build_object(
  'from',f,'to',t,'now',now(),
  'sync',(select jsonb_build_object('at',max(s.finished_at),'status',(array_agg(s.status order by s.id desc))[1]) from crm_sync_runs s where s.source='lifedoci' and s.started_at>now()-interval '3 days'),
  'sum',jsonb_build_object(
     'sessions',(select count(distinct sid) from silk_events where day between f and t and sid is not null),
     'uv',(select count(distinct vid) from silk_visits where day between f and t),
     'tsess',(select count(*) from _cv_c),
     'conf_sess',(select count(distinct sid) from _cv_m where how in ('ip','home')),
     'conf_orders',(select count(*) from _cv_m mm join _cv_o o using(order_no) where mm.how in ('ip','home') and not o.canceled),
     'conf_amt',(select coalesce(sum(o.amount),0) from _cv_m mm join _cv_o o using(order_no) where mm.how in ('ip','home') and not o.canceled),
     'conf_qty',(select coalesce(sum(o.qty),0) from _cv_m mm join _cv_o o using(order_no) where mm.how in ('ip','home') and not o.canceled),
     'conf_cancel',(select count(*) from _cv_m mm join _cv_o o using(order_no) where mm.how in ('ip','home') and o.canceled),
     'est_sess',(select count(*) from _cv_m where how='time'),
     'est_amt',(select coalesce(sum(o.amount),0) from _cv_m mm join _cv_o o using(order_no) where mm.how='time'),
     'est_chance',(select round(coalesce(sum(1-exp(-coalesce(h.cnt,0)/60.0*(ewin+extract(epoch from c.lc-c.fc)/60))),0)::numeric,1)
        from _cv_c c left join (select date_trunc('hour',ts) as hh,count(*) as cnt from _cv_o where jamsa and not home and not canceled group by 1) h on h.hh=date_trunc('hour',c.fc)),
     'home_orders',(select count(*) from _cv_o where home and not canceled),
     'home_amt',(select coalesce(sum(amount),0) from _cv_o where home and not canceled),
     'home_nomatch',(select count(*) from _cv_o o where home and not canceled and not exists(select 1 from _cv_m x where x.order_no=o.order_no)),
     'jamsa_orders',(select count(*) from _cv_o where jamsa and not canceled),
     'jamsa_amt',(select coalesce(sum(amount),0) from _cv_o where jamsa and not canceled),
     'all_orders',(select count(*) from _cv_o where not canceled)),
  'channels',(select coalesce(jsonb_agg(x order by x.amt desc),'[]'::jsonb) from (
     select coalesce(channel,'(미상)') as ch, count(*) as n, sum(qty) as q, sum(amount) as amt from _cv_o where (jamsa or home) and not canceled group by 1) x),
  'hours',(select jsonb_agg(jsonb_build_object('h',g.h,'home',coalesce(x.home,0),'conf',coalesce(x.conf,0),'jamsa',coalesce(x.jamsa,0)) order by g.h) from generate_series(0,23) as g(h) left join (
     select extract(hour from o.ts at time zone 'Asia/Seoul')::int as hh, count(*) filter(where o.home) as home,
       count(*) filter(where mm.how in ('ip','home')) as conf, count(*) filter(where o.jamsa) as jamsa
     from _cv_o o left join _cv_m mm using(order_no) where not o.canceled group by 1) x on x.hh=g.h),
  'days',(select coalesce(jsonb_agg(x order by x.day),'[]'::jsonb) from (
     select g.d::date as day,
       (select count(*) from _cv_c c where (c.fc at time zone 'Asia/Seoul')::date=g.d::date) as tk,
       (select count(distinct mm.sid) from _cv_m mm join _cv_c c using(sid) where mm.how in ('ip','home') and (c.fc at time zone 'Asia/Seoul')::date=g.d::date) as cs,
       (select count(*) from _cv_m mm join _cv_c c using(sid) where mm.how='time' and (c.fc at time zone 'Asia/Seoul')::date=g.d::date) as es,
       (select count(*) from _cv_o o where o.home and not o.canceled and (o.ts at time zone 'Asia/Seoul')::date=g.d::date) as ho,
       (select coalesce(sum(o.amount),0) from _cv_o o where o.home and not o.canceled and (o.ts at time zone 'Asia/Seoul')::date=g.d::date) as ha,
       (select count(*) from _cv_o o where o.jamsa and not o.canceled and (o.ts at time zone 'Asia/Seoul')::date=g.d::date) as jo,
       (select coalesce(sum(o.amount),0) from _cv_o o where o.jamsa and not o.canceled and (o.ts at time zone 'Asia/Seoul')::date=g.d::date) as ja
     from generate_series(f::timestamp,t::timestamp,interval '1 day') as g(d)) x),
  'matches',(select coalesce(jsonb_agg(x order by x.ts desc),'[]'::jsonb) from (
     select mm.sid, mm.how, mm.lag, o.order_no, o.ts, o.channel as ch, o.product as p, o.lines, o.qty, o.amount as amt, o.canceled as cx, o.used,
       case when coalesce(o.bn,'')='' then '' when char_length(o.bn)<=2 then left(o.bn,1)||'*' else left(o.bn,1)||repeat('*',char_length(o.bn)-2)||right(o.bn,1) end as bn,
       c.mobile, c.fc as click_at, left(c.vid,12) as vid
     from _cv_m mm join _cv_o o using(order_no) join _cv_c c using(sid)) x),
  'home_unmatched',(select coalesce(jsonb_agg(x order by x.ts desc),'[]'::jsonb) from (
     select o.order_no, o.ts, o.product as p, o.qty, o.amount as amt, o.canceled as cx,
       case when coalesce(o.bn,'')='' then '' when char_length(o.bn)<=2 then left(o.bn,1)||'*' else left(o.bn,1)||repeat('*',char_length(o.bn)-2)||right(o.bn,1) end as bn
     from _cv_o o where o.home and not exists(select 1 from _cv_m x where x.order_no=o.order_no)) x)
 ) into res;
 return res;
end $fn$;
revoke all on function public.silk_lf_conv(text,date,date) from public;
grant execute on function public.silk_lf_conv(text,date,date) to anon, authenticated;
