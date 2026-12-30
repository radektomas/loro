-- ============================================================================
-- loro_analytics_first_run_wall: what each new person did on the paywall
-- (2026-12-30, for the 2.1.0 wall). Apply in the Supabase SQL editor.
-- Adds one function; changes nothing that exists.
--
-- WHY: loro_analytics_first_run counts who reached each event, so it can say
-- "5 of 6 tapped the button" but not what the others did, how long Apple's
-- sheet stayed open, or that people tap the X again and again to get out.
--
-- ONE ROW PER PERSON who came through onboarding and saw the wall, and no
-- install id: the dashboard adds them up per version and per window itself.
-- Same people as loro_analytics_first_run: installs whose FIRST onboarding
-- screen ('hook') arrived in [p_from, p_to).
--
-- Times come from `at` (the phone's clock), which is only ever compared with
-- itself. The first pair of "tapped" and "closed" gives the seconds the sheet
-- was open; the X count leaves out the offer that opens by itself after a
-- closed sheet ({ from: 'sheet' }).
-- ============================================================================

create or replace function public.loro_analytics_first_run_wall(
  p_from timestamptz,
  p_to timestamptz default now(),
  p_all_builds boolean default false
)
returns table (
  app_version    text,
  started_at     timestamptz,
  wall_views     integer,
  secs_to_tap    numeric,
  taps_year      integer,
  taps_month     integer,
  sheets_closed  integer,
  sheet_secs     numeric,
  x_taps         integer,
  offer_seen     boolean,
  offer_taps     integer,
  bought         text,
  bought_trial   boolean,
  bought_offer   boolean,
  failed         boolean,
  no_prices      boolean,
  restore_tried  boolean,
  reason         text,
  note           text
)
language plpgsql stable security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.loro_is_admin() then
    raise exception 'loro_analytics_first_run_wall: admin only' using errcode = '42501';
  end if;

  return query
  -- One pass, no joins: every event carries its person's first hook, first
  -- wall and version along, and is then folded into one row per person.
  with ev as (
    select e.install_id, e.name, e.props, e.at, e.received_at, e.app_version,
           (e.name = 'onboarding_step' and e.props->>'step' = 'hook') as is_hook,
           (e.name in ('purchase_started', 'purchase_cancelled',
                       'purchase_completed', 'purchase_failed')) as is_sheet
      from loro_analytics_events e
     where e.received_at >= p_from
       and e.name in ('onboarding_step', 'paywall_shown', 'purchase_started', 'purchase_cancelled',
                      'purchase_completed', 'purchase_failed', 'exit_offer_shown',
                      'paywall_offerings_failed', 'paywall_feedback',
                      'restore_empty', 'restore_succeeded')
       and (p_all_builds or coalesce(e.build_profile, 'production') = 'production')
  ),
  -- A tap on the button next to what Apple's sheet said after it.
  paired as (
    select ev.*,
           lead(ev.name) over w as next_name,
           lead(ev.at) over w as next_at
      from ev
    window w as (partition by ev.install_id, ev.is_sheet order by ev.at)
  ),
  person as (
    select e.install_id,
           (array_agg(e.app_version order by e.at) filter (where e.is_hook))[1] as version,
           min(e.received_at) filter (where e.is_hook) as started,
           min(e.at) filter (where e.name = 'paywall_shown') as first_seen,
           min(e.at) filter (where e.name = 'purchase_started') as first_tap,
           (count(*) filter (where e.name = 'paywall_shown'))::int as views,
           (count(*) filter (where e.name = 'purchase_started' and e.props->>'packageType' = 'ANNUAL'
                               and e.props->>'offer' is distinct from 'exit'))::int as year,
           (count(*) filter (where e.name = 'purchase_started' and e.props->>'packageType' = 'MONTHLY'
                               and e.props->>'offer' is distinct from 'exit'))::int as month,
           (count(*) filter (where e.name = 'purchase_cancelled'))::int as closed,
           (array_agg(extract(epoch from (e.next_at - e.at)) order by e.at)
              filter (where e.name = 'purchase_started' and e.next_name = 'purchase_cancelled'))[1] as open_secs,
           (count(*) filter (where e.name = 'exit_offer_shown' and e.props->>'from' = 'close'))::int as x,
           bool_or(e.name = 'exit_offer_shown') as seen_offer,
           (count(*) filter (where e.name = 'purchase_started' and e.props->>'offer' = 'exit'))::int as offer,
           (array_agg(e.props->>'packageType' order by e.at) filter (where e.name = 'purchase_completed'))[1] as plan,
           bool_or(e.name = 'purchase_completed') as done,
           bool_or(e.name = 'purchase_completed' and e.props->>'trial' is not null) as trial,
           bool_or(e.name = 'purchase_completed' and e.props->>'offer' = 'exit') as via_offer,
           bool_or(e.name = 'purchase_failed') as fail,
           bool_or(e.name = 'paywall_offerings_failed') as prices,
           bool_or(e.name in ('restore_empty', 'restore_succeeded')) as restore,
           (array_agg(e.props->>'reason' order by e.at) filter (where e.name = 'paywall_feedback'))[1] as why,
           (array_agg(e.props->>'text' order by e.at) filter (where e.name = 'paywall_feedback'))[1] as words
      from paired e
     group by e.install_id
  )
  select p.version, p.started, p.views,
         extract(epoch from (p.first_tap - p.first_seen))::numeric,
         p.year, p.month, p.closed, p.open_secs::numeric, p.x,
         coalesce(p.seen_offer, false), p.offer,
         case when p.done then coalesce(p.plan, 'UNKNOWN') end,
         coalesce(p.trial, false), coalesce(p.via_offer, false),
         coalesce(p.fail, false), coalesce(p.prices, false), coalesce(p.restore, false),
         p.why, p.words
    from person p
   where p.started is not null
     and p.started < p_to
     and p.first_seen is not null
     and not exists (
           select 1
             from loro_analytics_events x
            where x.install_id = p.install_id
              and x.name = 'onboarding_step'
              and x.received_at < p_from
         )
   order by p.started desc;
end;
$$;

revoke all on function public.loro_analytics_first_run_wall(timestamptz, timestamptz, boolean) from public, anon;
grant execute on function public.loro_analytics_first_run_wall(timestamptz, timestamptz, boolean) to authenticated;

-- Self-test with a stopwatch, like the report beside it.
do $$
declare
  admin_id uuid;
  started timestamptz;
  n int;
begin
  select user_id into admin_id from public.loro_admins limit 1;
  if admin_id is null then
    raise notice 'first_run_wall self-test SKIPPED: loro_admins is empty';
    return;
  end if;
  perform set_config('request.jwt.claims', json_build_object('sub', admin_id, 'role', 'authenticated')::text, true);
  started := clock_timestamp();
  select count(*) into n from public.loro_analytics_first_run_wall(now() - interval '30 days', now(), false);
  raise notice 'first_run_wall self-test PASSED: % rows in % ms', n,
    round(extract(epoch from clock_timestamp() - started) * 1000);
exception
  when insufficient_privilege then
    raise notice 'first_run_wall self-test SKIPPED: could not assume an admin identity here';
end $$;
