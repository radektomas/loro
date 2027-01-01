-- ============================================================================
-- Videos counted right, and minutes watched, on /analyticsforradek
-- (2027-01-01). Apply in the Supabase SQL editor; safe to run twice.
--
-- Two errors, both found against the raw events:
--   * 2.1.0 logs the reel behind Home a moment before the show that was tapped,
--     so every first show counted as two videos;
--   * the first video can be logged up to a second BEFORE purchase_completed,
--     and only what came after it was counted.
-- The same rule goes into the daily chart, so the two agree. New on the
-- subscribers table: minutes_after, from the app's video_time rows.
-- ============================================================================

-- A new column is a new return type, which "create or replace" refuses.
drop function if exists public.loro_analytics_subscribers(boolean);

create or replace function public.loro_analytics_subscribers(
  p_all_builds boolean default false
)
returns table (
  install_id        uuid,
  bought_at         timestamptz,
  package_type      text,     -- props.packageType: ANNUAL, MONTHLY, …
  trial             text,     -- props.trial: '1-week' or null for a straight purchase
  app_version       text,
  mins_before       numeric,  -- minutes from the install's first event to the purchase
  days_active_after bigint,   -- distinct calendar days with any event after buying
  last_seen_days    numeric,  -- days from purchase to the install's last event
  videos_after      bigint,   -- video_watched after buying
  saved_after       bigint,   -- word_saved after buying
  reviews_after     bigint,   -- review_started after buying
  answers_after     bigint,   -- blank_answered after buying
  minutes_after     numeric   -- time videos really played (video_time); null before the build that sends it
)
language plpgsql stable security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.loro_is_admin() then
    raise exception 'loro_analytics_subscribers: admin only' using errcode = '42501';
  end if;

  return query
  with scoped as (
    select e.*
      from loro_analytics_events e
     where (p_all_builds or e.build_profile = 'production')
  ),
  -- A video that lost the screen to another within a second was not watched:
  -- a fast swipe, or the reel 2.1.0 logs on the way to a show.
  videos as (
    select v.install_id, v.at
      from (select s.install_id, s.at,
                   lead(s.at) over (partition by s.install_id, s.session_id order by s.at) as next_at
              from scoped s
             where s.name = 'video_watched') v
     where v.next_at is null or v.next_at - v.at >= interval '1 second'
  ),
  buys as (
    select s.install_id, min(s.at) as bought_at
      from scoped s
     where s.name = 'purchase_completed'
     group by s.install_id
  ),
  buy_event as (
    select b.install_id, b.bought_at, s.props, s.app_version
      from buys b
      join scoped s
        on s.install_id = b.install_id and s.name = 'purchase_completed' and s.at = b.bought_at
  ),
  after_buy as (
    select b.install_id,
           count(distinct date_trunc('day', s.at))                        as days_active_after,
           max(s.at)                                                       as last_at,
           count(*) filter (where s.name = 'word_saved')                   as saved_after,
           count(*) filter (where s.name = 'review_started')               as reviews_after,
           count(*) filter (where s.name = 'blank_answered')               as answers_after,
           round(sum((s.props ->> 'seconds')::numeric) filter (where s.name = 'video_time') / 60, 1)
                                                                           as minutes_after
      from buys b
      left join scoped s on s.install_id = b.install_id and s.at > b.bought_at
     group by b.install_id
  ),
  -- The app opens as Apple confirms, a moment before purchase_completed is
  -- written, so the first video can carry the earlier time. Two seconds back.
  videos_after as (
    select b.install_id, count(*) as n
      from buys b
      join videos v on v.install_id = b.install_id and v.at > b.bought_at - interval '2 seconds'
     group by b.install_id
  ),
  before_buy as (
    select b.install_id, min(s.at) as first_at
      from buys b
      join scoped s on s.install_id = b.install_id
     group by b.install_id
  )
  select
    be.install_id,
    be.bought_at,
    be.props ->> 'packageType',
    be.props ->> 'trial',
    be.app_version,
    round(extract(epoch from (be.bought_at - bf.first_at)) / 60, 1),
    coalesce(a.days_active_after, 0),
    case when a.last_at is null then 0::numeric
         else round(extract(epoch from (a.last_at - be.bought_at)) / 86400, 1) end,
    coalesce(va.n, 0),
    coalesce(a.saved_after, 0),
    coalesce(a.reviews_after, 0),
    coalesce(a.answers_after, 0),
    a.minutes_after
  from buy_event be
  left join after_buy a using (install_id)
  left join videos_after va using (install_id)
  left join before_buy bf using (install_id)
  order by be.bought_at desc;
end;
$$;

grant execute on function public.loro_analytics_subscribers(boolean) to authenticated;

create or replace function public.loro_analytics_daily(
  p_days int default 30,
  p_all_builds boolean default false
)
returns table (
  day            date,
  new_installs   bigint,
  paywall_views  bigint,
  purchases      bigint,
  videos_watched bigint
)
language plpgsql stable security definer
set search_path = public
as $$
declare
  since timestamptz := now() - make_interval(days => p_days);
begin
  if not public.loro_is_admin() then
    raise exception 'loro_analytics_daily: admin only' using errcode = '42501';
  end if;

  return query
  with scoped as (
    select e.*
      from loro_analytics_events e
     where (p_all_builds or e.build_profile = 'production')
  ),
  births as (
    select s.install_id, min(s.received_at) as first_seen
      from scoped s
     group by s.install_id
  ),
  videos as (
    select v.received_at
      from (select s.received_at, s.at,
                   lead(s.at) over (partition by s.install_id, s.session_id order by s.at) as next_at
              from scoped s
             where s.name = 'video_watched') v
     where v.next_at is null or v.next_at - v.at >= interval '1 second'
  ),
  spine as (
    select generate_series(since::date, now()::date, interval '1 day')::date as day
  )
  select
    sp.day,
    coalesce((select count(*) from births b where b.first_seen::date = sp.day), 0),
    coalesce((select count(*) from scoped s
               where s.name = 'paywall_shown' and s.received_at::date = sp.day), 0),
    coalesce((select count(*) from scoped s
               where s.name = 'purchase_completed' and s.received_at::date = sp.day), 0),
    coalesce((select count(*) from videos v where v.received_at::date = sp.day), 0)
    from spine sp
   order by sp.day;
end;
$$;

grant execute on function public.loro_analytics_daily(int, boolean) to authenticated;

-- Runs both as an admin: a wrong column type only shows when it is executed.
do $$
declare
  admin_id uuid;
begin
  select user_id into admin_id from public.loro_admins limit 1;
  if admin_id is null then
    raise notice 'video counts self-test SKIPPED: loro_admins is empty';
    return;
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  perform * from public.loro_analytics_subscribers(false);
  perform * from public.loro_analytics_daily(30, false);
  raise notice 'video counts self-test PASSED';
exception
  when insufficient_privilege then
    raise notice 'video counts self-test SKIPPED: could not assume an admin identity here';
end $$;
