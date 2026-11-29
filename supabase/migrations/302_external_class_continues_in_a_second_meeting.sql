-- ═══════════════════════════════════════════════════════════════════════
--  302 — A LONG CLASS CONTINUES IN A SECOND MEETING, AND EVERY LEARNER IS
--        HANDED IT BY THE SAME CHECKED JOIN ACTION
-- ═══════════════════════════════════════════════════════════════════════
--
--  Free Zoom ends a meeting at 40 minutes (Meet at 60). 293 stored one link
--  per class, so a 60-minute class broke at minute 40 and learners had to
--  find a new link pasted into the chat.
--
--  Now the lead mentor adds up to five CONTINUATION links (parts 2–6) before
--  the class opens. Part N becomes the current part at
--
--        opened_at + (N − 1) × (time_limit_minutes − 5)
--
--  i.e. five minutes before the previous meeting's limit — the same moment
--  the 293 time guard warns the mentor. With a 40-minute limit, part 2 opens
--  at minute 35, part 3 at minute 70.
--
--  The rules that keep this as safe as part 1:
--    · Continuation links live in their own table that NO client role can
--      read (RLS on, every grant revoked), exactly like 293's.
--    · There is still ONE release path: `session_external_delivery_for_server`,
--      service-role only, called by the POST route AFTER it has checked the
--      confirmed seat, the release window and the device claim. Whoever may
--      join part 1 may join every part; nobody else may join any.
--    · The SERVER decides the part. A caller may ask for the next part, and
--      is given it only within 2 minutes of its start (clock skew); asking
--      for an earlier, later or nonexistent part resolves to the current
--      part. So a late joiner always lands in the live meeting, and nobody
--      can open part 3 at minute 5.
--    · Links are set only before the class opens, by the lead verified
--      mentor, with an audit row that records hosts and a count — never a
--      URL. Changing part 1's provider clears the continuation links, because
--      they were validated against the old provider.
--    · Attendance is unchanged: an external class is one class, reviewed by
--      the mentor afterwards (293), however many meetings it used.
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_external_delivery_parts (
  session_id uuid not null references public.session_external_deliveries(session_id) on delete cascade,
  part_no    smallint not null check (part_no between 2 and 6),
  -- A bearer URL, as in 293. Only the service-role resolver returns it.
  join_url   text not null check (length(join_url) between 12 and 2000),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (session_id, part_no)
);

comment on table public.session_external_delivery_parts is
  '302. Continuation meetings (parts 2–6) of an external-video class. Private like session_external_deliveries: no client role reads it; only session_external_delivery_for_server returns a URL, after the route''s seat, window and device checks.';

alter table public.session_external_delivery_parts enable row level security;
revoke all on public.session_external_delivery_parts from public, anon, authenticated;

-- ── 293's host validator, plus one rule ────────────────────────────────
-- A tab or newline inside the authority (`https://meet.google.com<TAB>@evil/`)
-- ended 293's host match early, while a browser strips it and lands on
-- `evil`. The HTTP route already re-parses and refuses that; now the
-- database refuses it too, for part 1 and every continuation.
create or replace function public.external_delivery_host(
  p_provider text,
  p_join_url text
) returns text
language plpgsql immutable set search_path = public
as $$
declare
  v_url text := trim(coalesce(p_join_url, ''));
  v_authority text;
  v_host text;
begin
  if length(v_url) > 2000 or v_url !~ '^https://[^/?#[:space:]]+' then
    raise exception 'VALIDATION_FAILED';
  end if;
  -- 302: no whitespace or control character anywhere in the URL.
  if v_url ~ '[[:space:][:cntrl:]]' then
    raise exception 'VALIDATION_FAILED';
  end if;
  -- WHATWG URL parsers treat a backslash as a path separator for HTTPS URLs.
  -- A raw suffix check would otherwise mistake `evil\\zoom.us` for a Zoom
  -- authority while a browser redirects to `evil`. Reject it before deriving
  -- the authority, then accept only ordinary DNS labels below.
  if strpos(v_url, E'\\') > 0 then
    raise exception 'VALIDATION_FAILED';
  end if;

  v_authority := lower(substring(v_url from '^https://([^/?#[:space:]]+)'));
  -- No credentials, ports or encoded/IPv6 authority forms. Zoom and Meet
  -- use their normal HTTPS domains, so accepting these buys no capability.
  if v_authority is null or v_authority = '' or v_authority ~ '[@:]'
     or v_authority !~ '^[a-z0-9.-]+$'
     or v_authority like '.%' or v_authority like '%.' or v_authority like '%..%' then
    raise exception 'VALIDATION_FAILED';
  end if;
  v_host := v_authority;

  if p_provider = 'google_meet' and v_host = 'meet.google.com' then
    return v_host;
  end if;
  if p_provider = 'zoom' and (v_host = 'zoom.us' or right(v_host, length('.zoom.us')) = '.zoom.us') then
    return v_host;
  end if;

  raise exception 'VALIDATION_FAILED';
end;
$$;

revoke all on function public.external_delivery_host(text, text) from public, anon, authenticated;

-- ── the part clock ──────────────────────────────────────────────────────
-- One definition of "which part is live", used by the status the page
-- renders and by the resolver that hands out the link, so the button a
-- learner sees and the meeting they reach can never disagree.
-- A limit under 10 minutes leaves no room for a 5-minute lead, so such a
-- class is treated as single-part (fail safe: everyone stays in part 1).
create or replace function public.external_delivery_part_clock(p_session_id uuid)
returns table (
  part_count       integer,
  current_part     integer,
  next_part        integer,
  next_part_at     timestamptz,
  interval_minutes integer
)
language sql stable set search_path = public
as $$
  with d as (
    select sed.time_limit_minutes - 5 as step
      from public.session_external_deliveries sed
     where sed.session_id = p_session_id
  ), n as (
    select 1 + count(*)::integer as parts
      from public.session_external_delivery_parts sp
     where sp.session_id = p_session_id
  ), r as (
    select lr.opened_at
      from public.live_rooms lr
     where lr.session_id = p_session_id and lr.provider = 'external'
       and lr.opened_at is not null and lr.closed_at is null
  ), c as (
    select case when d.step < 5 then 1 else n.parts end as parts,
           d.step,
           (select r.opened_at from r) as opened_at
      from d cross join n
  ), k as (
    select c.parts, c.step, c.opened_at,
           case
             when c.opened_at is null or c.parts = 1 then 1
             else least(c.parts, greatest(1,
                    1 + floor(extract(epoch from (now() - c.opened_at)) / (c.step * 60))::integer))
           end as cur
      from c
  )
  select k.parts,
         k.cur,
         case when k.cur < k.parts then k.cur + 1 end,
         case when k.cur < k.parts and k.opened_at is not null
              then k.opened_at + make_interval(mins => k.cur * k.step) end,
         case when k.parts > 1 then k.step end
    from k;
$$;

comment on function public.external_delivery_part_clock(uuid) is
  '302. Which part of an external-video class is live: part N starts at opened_at + (N-1) x (time_limit_minutes - 5). Called only by the definer functions below.';

revoke all on function public.external_delivery_part_clock(uuid) from public, anon, authenticated;

-- ── setting the continuation links ──────────────────────────────────────
create or replace function public.set_session_external_delivery_parts(
  p_session_id uuid,
  p_join_urls  text[]
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_session  public.sessions%rowtype;
  v_delivery public.session_external_deliveries%rowtype;
  v_urls     text[] := coalesce(p_join_urls, '{}'::text[]);
  v_count    integer;
  v_hosts    text[] := '{}'::text[];
  v_i        integer;
  v_url      text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enableExternalMeetingHandoff') then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid or not public.is_verified_mentor(v_uid) then
    raise exception 'FORBIDDEN';
  end if;
  if v_session.status not in ('scheduled', 'confirmed') then
    raise exception 'SESSION_CLOSED';
  end if;
  -- As with part 1: once people may have joined, a destination is stable.
  if exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.opened_at is not null and lr.closed_at is null
  ) then
    raise exception 'CONFLICT';
  end if;

  select * into v_delivery from public.session_external_deliveries
   where session_id = p_session_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;

  v_count := coalesce(array_length(v_urls, 1), 0);
  if v_count > 5 then raise exception 'VALIDATION_FAILED'; end if;
  -- A continuation opens 5 minutes before the previous meeting's limit.
  if v_count > 0 and v_delivery.time_limit_minutes < 10 then raise exception 'VALIDATION_FAILED'; end if;

  -- Every link is checked before anything is written: all or nothing.
  for v_i in 1 .. v_count loop
    v_url := trim(coalesce(v_urls[v_i], ''));
    v_hosts := v_hosts || public.external_delivery_host(v_delivery.provider, v_url);
    -- Part 1's own link again would send people back to the meeting that is ending.
    if v_url = trim(v_delivery.join_url) then raise exception 'VALIDATION_FAILED'; end if;
  end loop;
  if (select count(distinct trim(u)) from unnest(v_urls) as u) <> v_count then
    raise exception 'VALIDATION_FAILED';
  end if;

  delete from public.session_external_delivery_parts where session_id = p_session_id;
  insert into public.session_external_delivery_parts (session_id, part_no, join_url, created_by)
  select p_session_id, (t.ord + 1)::smallint, trim(t.u), v_uid
    from unnest(v_urls) with ordinality as t(u, ord);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (
    v_uid, 'mentor', 'session.external_delivery_parts_set', 'session_external_delivery', p_session_id::text,
    -- Hosts and a count. Never a URL: it is a bearer credential.
    jsonb_build_object('provider', v_delivery.provider, 'continuation_count', v_count, 'hosts', to_jsonb(v_hosts))
  );

  return public.session_external_delivery_status(p_session_id);
end;
$$;

-- Part 1's provider changed: the continuation links were validated against
-- the old provider and would now fail at join time. Clear them; the mentor
-- re-adds them for the new provider.
create or replace function public.clear_external_parts_on_provider_change()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.provider is distinct from old.provider then
    delete from public.session_external_delivery_parts where session_id = new.session_id;
  end if;
  return new;
end;
$$;

revoke all on function public.clear_external_parts_on_provider_change() from public, anon, authenticated;

create trigger trg_clear_external_parts_on_provider_change
  after update of provider on public.session_external_deliveries
  for each row execute function public.clear_external_parts_on_provider_change();

-- ── status: 293's body, plus the part clock ─────────────────────────────
create or replace function public.session_external_delivery_status(
  p_session_id uuid
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_delivery public.session_external_deliveries%rowtype;
  v_host text;
  v_opened boolean;
  v_clock record;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid and not exists (
    select 1 from public.session_participants p
     where p.session_id = p_session_id and p.user_id = v_uid and p.seat_status = 'confirmed'
  ) then raise exception 'NOT_A_PARTICIPANT'; end if;

  select * into v_delivery from public.session_external_deliveries where session_id = p_session_id;
  if not found then
    -- The lead mentor needs this safe fact even after an operator pauses the
    -- rollout, otherwise the legacy native-room button could silently open a
    -- second delivery for a class that already has a private external setup.
    if not public.flag_on_for_me('enableExternalMeetingHandoff') and v_session.mentor_id <> v_uid then
      raise exception 'FEATURE_DISABLED';
    end if;
    return json_build_object('configured', false);
  end if;

  v_host := public.external_delivery_host(v_delivery.provider, v_delivery.join_url);
  select exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.provider = 'external'
       and lr.opened_at is not null and lr.closed_at is null
  ) into v_opened;

  -- A kill switch stops setup and future openings. It does not strand a paid
  -- class that is already live: that link has already reached the provider
  -- and the only safe recovery path is the same gated Mentorpool join action.
  if not public.flag_on_for_me('enableExternalMeetingHandoff')
     and v_session.mentor_id <> v_uid and not v_opened then
    raise exception 'FEATURE_DISABLED';
  end if;

  -- 302: which part is live. Safe metadata — times and counts, never a URL.
  select * into v_clock from public.external_delivery_part_clock(p_session_id);

  return json_build_object(
    'configured', true, 'provider', v_delivery.provider, 'host', v_host,
    'version', v_delivery.version,
    'time_limit_minutes', v_delivery.time_limit_minutes,
    'opened', v_opened,
    'part_count', coalesce(v_clock.part_count, 1),
    'current_part', coalesce(v_clock.current_part, 1),
    'next_part', v_clock.next_part,
    'next_part_at', v_clock.next_part_at,
    'part_interval_minutes', v_clock.interval_minutes
  );
end;
$$;

-- ── the one release path, now part-aware ────────────────────────────────
-- The signature gains an optional requested part, so the old one-argument
-- form is dropped rather than left as a second, part-blind resolver.
drop function public.session_external_delivery_for_server(uuid);

create function public.session_external_delivery_for_server(
  p_session_id     uuid,
  p_requested_part integer default null
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_session  public.sessions%rowtype;
  v_delivery public.session_external_deliveries%rowtype;
  v_clock    record;
  v_part     integer;
  v_url      text;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.status in ('completed', 'cancelled', 'mentor_no_show', 'not_held') then raise exception 'SESSION_CLOSED'; end if;

  if not exists (
    select 1 from public.live_rooms lr
     where lr.session_id = p_session_id and lr.provider = 'external'
       and lr.opened_at is not null and lr.closed_at is null
  ) then raise exception 'ROOM_NOT_OPEN'; end if;
  -- Match the shared live-room policy: parts can outlast the nominal class
  -- duration, and a genuine overrun is recoverable for four hours. This is a
  -- delivery window, not the provider's separately chosen alert limit.
  if now() > public.session_ends_at(p_session_id) + interval '4 hours' then
    raise exception 'EXTERNAL_DELIVERY_EXPIRED';
  end if;

  select * into v_delivery from public.session_external_deliveries where session_id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;

  -- 302: the server decides the part. The next part is honoured only within
  -- two minutes of its start; anything else resolves to the live part.
  select * into v_clock from public.external_delivery_part_clock(p_session_id);
  v_part := coalesce(v_clock.current_part, 1);
  if p_requested_part is not null
     and v_clock.next_part is not null
     and p_requested_part = v_clock.next_part
     and now() >= v_clock.next_part_at - interval '2 minutes' then
    v_part := v_clock.next_part;
  end if;

  if v_part = 1 then
    v_url := v_delivery.join_url;
  else
    select sp.join_url into v_url
      from public.session_external_delivery_parts sp
     where sp.session_id = p_session_id and sp.part_no = v_part;
    if v_url is null then raise exception 'NOT_FOUND'; end if;
  end if;

  -- Revalidate stored data before each release. A damaged/manual DB row does
  -- not become a generic open redirect merely because it once existed.
  perform public.external_delivery_host(v_delivery.provider, v_url);

  return json_build_object(
    'join_url', v_url,
    'provider', v_delivery.provider,
    'version', v_delivery.version,
    'part', v_part,
    'part_count', coalesce(v_clock.part_count, 1)
  );
end;
$$;

revoke all on function public.set_session_external_delivery_parts(uuid, text[]) from public, anon;
grant execute on function public.set_session_external_delivery_parts(uuid, text[]) to authenticated, service_role;
revoke all on function public.session_external_delivery_for_server(uuid, integer) from public, anon, authenticated;
grant execute on function public.session_external_delivery_for_server(uuid, integer) to service_role;

-- ── proof ───────────────────────────────────────────────────────────────
do $proof$
begin
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.session_external_delivery_parts'::regclass) then
    raise exception '302 proof: RLS is off on the continuation links';
  end if;
  if has_table_privilege('authenticated', 'public.session_external_delivery_parts', 'select')
     or has_table_privilege('anon', 'public.session_external_delivery_parts', 'select') then
    raise exception '302 proof: a client role can read continuation links';
  end if;
  if has_function_privilege('authenticated', 'public.session_external_delivery_for_server(uuid, integer)', 'execute')
     or has_function_privilege('anon', 'public.session_external_delivery_for_server(uuid, integer)', 'execute') then
    raise exception '302 proof: a browser role can call the link resolver';
  end if;
  if to_regprocedure('public.session_external_delivery_for_server(uuid)') is not null then
    raise exception '302 proof: the part-blind resolver still exists';
  end if;

  -- The validator and the clock actually run (not only compile).
  begin
    perform public.external_delivery_host('google_meet', 'https://meet.google.com' || chr(9) || '@evil.example/');
    raise exception '302 proof: a tab inside the authority was accepted';
  exception when others then
    if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
  end;
  if public.external_delivery_host('zoom', 'https://us02web.zoom.us/j/123') <> 'us02web.zoom.us' then
    raise exception '302 proof: an ordinary Zoom link was refused';
  end if;
  if exists (select 1 from public.external_delivery_part_clock(gen_random_uuid())) then
    raise exception '302 proof: the clock invented a part for a class with no setup';
  end if;

  raise notice '302 proof: continuation links private; one part-aware resolver, service role only; validator refuses whitespace';
end
$proof$;
