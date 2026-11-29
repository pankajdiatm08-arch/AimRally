-- ═══════════════════════════════════════════════════════════════════════
--  017 — Safety: reporting, blocking, suspension (S4.7)
--
--  We put strangers into live video calls with each other. That is the
--  single highest-consequence thing this product does, and it currently has
--  no controls at all.
--
--  ⚠️  THE PART THAT IS EASY TO GET WRONG: a block that only hides cards in
--      the UI is not a block. `is_blocked_between()` exists so the
--      REPOSITORY can filter, and the enrolment guard below refuses a
--      blocked learner even if they type the URL directly. A safety control
--      that a URL defeats is decoration.
--
--  Reports are append-only in effect: the outcome and reason are recorded
--  immutably, because a safety history that can be quietly edited is not a
--  safety history.
-- ═══════════════════════════════════════════════════════════════════════

create table public.safety_reports (
  id            uuid primary key default gen_random_uuid(),

  reporter_id   uuid not null references public.profiles(id) on delete cascade,
  reported_id   uuid not null references public.profiles(id) on delete cascade,
  session_id    uuid references public.sessions(id) on delete set null,

  category      text not null check (category in
                  ('harassment','inappropriate_content','no_show','misrepresentation',
                   'off_platform_payment','spam','other')),
  detail        text not null check (length(trim(detail)) between 10 and 4000),

  status        text not null default 'open'
                check (status in ('open','upheld','dismissed')),
  resolved_by   uuid references public.profiles(id),
  resolution    text,
  resolved_at   timestamptz,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  -- Nobody reports themselves.
  constraint safety_report_not_self check (reporter_id <> reported_id)
);

comment on table public.safety_reports is
  'One report per incident. The reported party is never told who reported them - that is what makes reporting safe to do.';

create index idx_safety_reports_queue on public.safety_reports (status, created_at)
  where status = 'open';
create index idx_safety_reports_reported on public.safety_reports (reported_id, status);

create trigger trg_touch_safety_reports before update on public.safety_reports
  for each row execute function public.touch_updated_at();

-- ── Blocks ────────────────────────────────────────────────────────────
create table public.user_blocks (
  blocker_id  uuid not null references public.profiles(id) on delete cascade,
  blocked_id  uuid not null references public.profiles(id) on delete cascade,
  reason      text,
  created_at  timestamptz not null default now(),

  primary key (blocker_id, blocked_id),
  constraint block_not_self check (blocker_id <> blocked_id)
);

comment on table public.user_blocks is
  'Directional. A blocks B does not mean B blocks A - but is_blocked_between() treats either direction as a barrier, because the point is to keep two people apart.';

create index idx_user_blocks_blocked on public.user_blocks (blocked_id);

alter table public.safety_reports enable row level security;
alter table public.user_blocks    enable row level security;

-- A reporter sees their own reports. The REPORTED party sees nothing:
-- disclosing who reported them is how retaliation happens.
create policy safety_reports_reporter_read on public.safety_reports
  for select using (reporter_id = auth.uid() or public.is_admin());

create policy safety_reports_self_file on public.safety_reports
  for insert with check (reporter_id = auth.uid() and status = 'open');

-- No client update policy. Resolution goes through the admin RPC so the
-- outcome, the reason and the actor are always recorded together.

create policy user_blocks_self on public.user_blocks
  for all using (blocker_id = auth.uid() or public.is_admin())
  with check (blocker_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  The block predicate. Security definer so the repository can filter with
--  it without needing to read another user's block rows.
--
--  Either direction blocks. If A blocked B, B should not be able to reach A
--  by being the one who books.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.is_blocked_between(p_a uuid, p_b uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.user_blocks
    where (blocker_id = p_a and blocked_id = p_b)
       or (blocker_id = p_b and blocked_id = p_a)
  );
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Enrolment guard. THE reason a block is a block.
--
--  RLS on session_participants already restricts who may insert; this adds
--  the rule that a blocked pair cannot end up in the same room even by
--  direct URL, which the policy alone cannot express.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_block_on_enrolment()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_mentor uuid;
begin
  select mentor_id into v_mentor from public.sessions where id = new.session_id;
  if v_mentor is not null and public.is_blocked_between(new.user_id, v_mentor) then
    raise exception 'BLOCKED: you cannot join this mentor''s sessions';
  end if;
  return new;
end;
$$;

create trigger trg_block_on_enrolment
  before insert on public.session_participants
  for each row execute function public.enforce_block_on_enrolment();

-- ═══════════════════════════════════════════════════════════════════════
--  File a report. Participation is required: reporting someone from a
--  session you never joined is a harassment vector, not a safety feature.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.file_safety_report(
  p_reported_id uuid,
  p_session_id  uuid,
  p_category    text,
  p_detail      text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_reported_id = v_uid then
    raise exception 'INVALID_REPORT: you cannot report yourself';
  end if;

  if p_session_id is not null then
    if not exists (
      select 1 from public.sessions s
      where s.id = p_session_id
        and (s.mentor_id = v_uid
             or exists (select 1 from public.session_participants p
                        where p.session_id = s.id and p.user_id = v_uid))
    ) then
      raise exception 'NOT_A_PARTICIPANT: you were not in that session';
    end if;

    -- And the person reported must have been there too.
    if not exists (
      select 1 from public.sessions s
      where s.id = p_session_id
        and (s.mentor_id = p_reported_id
             or exists (select 1 from public.session_participants p
                        where p.session_id = s.id and p.user_id = p_reported_id))
    ) then
      raise exception 'NOT_A_PARTICIPANT: that person was not in that session';
    end if;
  end if;

  insert into public.safety_reports
    (reporter_id, reported_id, session_id, category, detail)
  values (v_uid, p_reported_id, p_session_id, p_category, p_detail)
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, null, 'safety.reported', 'safety_report', v_id::text,
     json_build_object('category', p_category, 'session_id', p_session_id)::jsonb);

  return json_build_object('report_id', v_id, 'status', 'open');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Admin resolution. Three upheld reports in 90 days suspends the mentor.
--
--  Suspension is automatic on purpose: a threshold that requires somebody
--  to notice is a threshold that gets missed on a weekend.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.resolve_safety_report(
  p_report_id  uuid,
  p_outcome    text,
  p_resolution text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_report    public.safety_reports%rowtype;
  v_upheld    int;
  v_suspended boolean := false;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_outcome not in ('upheld','dismissed') then
    raise exception 'VALIDATION_FAILED: outcome must be upheld or dismissed';
  end if;
  if p_resolution is null or length(trim(p_resolution)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  select * into v_report from public.safety_reports where id = p_report_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such report';
  end if;
  if v_report.status <> 'open' then
    raise exception 'ALREADY_REVIEWED';
  end if;

  update public.safety_reports
     set status = p_outcome, resolved_by = v_uid,
         resolution = p_resolution, resolved_at = now()
   where id = p_report_id;

  if p_outcome = 'upheld' then
    select count(*) into v_upheld
    from public.safety_reports
    where reported_id = v_report.reported_id
      and status = 'upheld'
      and created_at > now() - interval '90 days';

    if v_upheld >= 3 then
      update public.role_memberships
         set status = 'suspended',
             status_reason = 'three upheld safety reports within 90 days'
       where user_id = v_report.reported_id and role = 'mentor';
      v_suspended := true;
    end if;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'safety.' || p_outcome, 'safety_report',
     p_report_id::text, p_resolution,
     json_build_object('reported_id', v_report.reported_id,
                       'upheld_in_90d', coalesce(v_upheld, 0),
                       'suspended', v_suspended)::jsonb);

  return json_build_object('report_id', p_report_id, 'status', p_outcome,
                           'mentor_suspended', v_suspended);
end;
$$;
