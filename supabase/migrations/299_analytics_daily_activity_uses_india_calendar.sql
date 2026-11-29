-- 299 -- DAILY PLATFORM METRICS USE THE INDIA CALENDAR
--
-- `occurred_at` is a timestamptz. Casting it directly to date reads the
-- connection's timezone (normally UTC on Supabase), so an event at 00:00
-- IST was counted under yesterday in the platform dashboard. Reporting has
-- an explicit India-calendar convention already (invoices, TDS and payouts);
-- analytics must use the same convention, independent of connection settings.

create or replace function public.analytics_overview(p_days int default 30)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_days int := greatest(1, least(coalesce(p_days, 30), 365));
  v_since timestamptz;
  v_total bigint;
  v_unique bigint;
  v_by_event json;
  v_daily json;
  v_retention int;
begin
  perform public.require_scope('platform');
  v_since := now() - make_interval(days => v_days);

  select retention_days into v_retention
    from public.analytics_settings where id = 1;

  select count(*), count(distinct actor_id) filter (where actor_id is not null)
    into v_total, v_unique
    from public.product_events where occurred_at >= v_since;

  select coalesce(json_agg(json_build_object('event_name', x.event_name, 'count', x.n)
                           order by x.n desc, x.event_name), '[]'::json)
    into v_by_event
    from (
      select event_name, count(*)::bigint n
        from public.product_events
       where occurred_at >= v_since
       group by event_name
    ) x;

  select coalesce(json_agg(json_build_object('day', x.day, 'count', x.n)
                           order by x.day), '[]'::json)
    into v_daily
    from (
      select (occurred_at at time zone 'Asia/Kolkata')::date as "day", count(*)::bigint as n
        from public.product_events
       where occurred_at >= v_since
       group by (occurred_at at time zone 'Asia/Kolkata')::date
    ) x;

  return json_build_object(
    'days', v_days,
    'retention_days', coalesce(v_retention, 365),
    'total', coalesce(v_total, 0),
    'unique_actors', coalesce(v_unique, 0),
    'by_event', v_by_event,
    'daily', v_daily
  );
end;
$$;

comment on function public.analytics_overview(int) is
  'Aggregate platform analytics. Daily buckets use Asia/Kolkata, independent of the database connection timezone.';
