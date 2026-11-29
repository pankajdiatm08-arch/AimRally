-- ═══════════════════════════════════════════════════════════════════════
--  052 — LEARNING-PARTNER ADVISORY
--
--  Private, practical guidance for a learner approaching a new role,
--  interview, portfolio review or transition. The workflow is intentionally
--  NOT a channel for disclosing employer/client secrets: the learner must
--  acknowledge the boundary, and the request stores a short, generalised
--  context rather than files or internal project artefacts.
--
--  `mentor` remains the internal role and column name for compatibility.
--  The application presents it as “Learning Partner” / “Industry Advisor”.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.sessions
  add column if not exists engagement_kind text not null default 'class'
    check (engagement_kind in (
      'class','career_advisory','portfolio_review','mock_interview','onboarding_readiness'
    )),
  add column if not exists advisory_request_id uuid;

create table public.advisory_requests (
  id                          uuid primary key default gen_random_uuid(),
  learner_id                  uuid not null references public.profiles(id) on delete cascade,
  preferred_partner_id        uuid references public.profiles(id) on delete set null,
  accepted_by                 uuid references public.profiles(id) on delete set null,
  session_id                  uuid unique references public.sessions(id) on delete set null,

  kind                        text not null default 'career_advisory'
                              check (kind in (
                                'career_advisory','portfolio_review','mock_interview','onboarding_readiness'
                              )),
  title                       text not null check (length(trim(title)) between 5 and 160),
  goal                        text not null check (length(trim(goal)) between 10 and 1200),
  context_summary             text check (context_summary is null or length(trim(context_summary)) <= 1200),
  joining_date                date,
  desired_start_at            timestamptz,
  timezone                    text not null default 'Asia/Kolkata',
  language                    text not null default 'en' check (language in ('en','hi','bn')),
  mode                        text not null default 'video' check (mode in ('video','audio','text')),
  duration_minutes            int not null default 45 check (duration_minutes between 20 and 120),
  budget_max_paise            int not null default 0 check (budget_max_paise >= 0),
  visibility                  text not null default 'selected_partner'
                              check (visibility in ('selected_partner','verified_partners')),

  -- The acknowledgement is evidence that the boundary was displayed and
  -- accepted. It is not a claim that automated text filtering can prove
  -- confidentiality; the UI and moderation copy continue to reinforce it.
  confidentiality_acknowledged_at timestamptz not null,
  partner_note                text check (partner_note is null or length(trim(partner_note)) <= 1200),
  status                      text not null default 'open'
                              check (status in ('open','accepted','scheduled','declined','cancelled','completed')),
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);

alter table public.sessions
  add constraint sessions_advisory_request_fk
  foreign key (advisory_request_id) references public.advisory_requests(id) on delete set null;

create unique index idx_sessions_advisory_request
  on public.sessions(advisory_request_id) where advisory_request_id is not null;
create index idx_advisory_requests_learner on public.advisory_requests(learner_id, created_at desc);
create index idx_advisory_requests_partner on public.advisory_requests(preferred_partner_id, status, created_at desc);
create index idx_advisory_requests_open on public.advisory_requests(status, created_at desc)
  where status = 'open';

create trigger trg_touch_advisory_requests before update on public.advisory_requests
  for each row execute function public.touch_updated_at();

alter table public.advisory_requests enable row level security;

-- All writes go through the functions below. The read policy is intentionally
-- narrow: open-market visibility is only for currently verified partners.
create policy advisory_requests_read on public.advisory_requests
for select using (
  learner_id = auth.uid()
  or preferred_partner_id = auth.uid()
  or accepted_by = auth.uid()
  or (
    visibility = 'verified_partners'
    and status = 'open'
    and public.is_verified_mentor(auth.uid())
  )
  or public.is_admin()
);

create or replace function public.advisory_feature_enabled(p_role text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select enabled from public.feature_flags_for_current_user(p_role)
     where key = 'enableCareerAdvisory'
  ), false);
$$;

/**
 * Database-level mirror of `advisorySafetyIssue()` (src/lib/advisory/service.ts).
 *
 * ⚠️  THE APP-LAYER SCAN IS NOT A BACKSTOP ON ITS OWN. This codebase's own
 *     rule is that a security-definer function does its own check rather
 *     than trusting the caller — no `revoke execute` convention exists, so
 *     anything that can call these functions directly (a future admin
 *     tool, a script using the service key, a bug in the app layer) would
 *     otherwise store an unfiltered secret with nothing in Postgres ever
 *     having looked at it. Not a promise that regex can perfectly classify
 *     confidential information — same caveat the app layer's own comment
 *     makes — just a real check where the review found only a checkbox.
 */
create or replace function public.advisory_content_flagged(p_text text)
returns boolean
language sql immutable as $$
  select p_text is not null and (
    p_text ~* '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----'
    or p_text ~* '\y(password|passwd|api[_ -]?key|access[_ -]?token|client[_ -]?secret)\y\s*[:=]\s*\S+'
    or p_text ~ '\yAKIA[0-9A-Z]{16}\y'
    or p_text ~ '\ygh[pousr]_[A-Za-z0-9_]{30,}\y'
    or p_text ~* '\y(postgres|mysql|mongodb(\+srv)?)://\S+'
    or p_text ~* '\y(https?://)?(jira|confluence)\.\S+'
    or p_text ~* '\y(confidential|proprietary|client secret|customer data|production credential|internal source code|non-public roadmap)\y'
  );
$$;

create or replace function public.create_advisory_request(
  p_kind text,
  p_title text,
  p_goal text,
  p_context_summary text,
  p_preferred_partner_id uuid,
  p_joining_date date,
  p_desired_start_at timestamptz,
  p_timezone text,
  p_language text,
  p_mode text,
  p_duration_minutes int,
  p_budget_max_paise int,
  p_visibility text,
  p_confidentiality_ack boolean
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.advisory_feature_enabled('learner') then raise exception 'FEATURE_DISABLED'; end if;
  if not exists (
    select 1 from public.role_memberships
     where user_id = v_uid and role = 'learner' and status = 'active'
  ) then raise exception 'ROLE_NOT_HELD'; end if;
  if p_confidentiality_ack is not true then raise exception 'ACKNOWLEDGEMENT_REQUIRED'; end if;
  if p_kind not in ('career_advisory','portfolio_review','mock_interview','onboarding_readiness')
     or p_language not in ('en','hi','bn')
     or p_mode not in ('video','audio','text')
     or p_visibility not in ('selected_partner','verified_partners')
     or p_duration_minutes not between 20 and 120
     or coalesce(p_budget_max_paise, 0) < 0
     or length(trim(coalesce(p_title,''))) not between 5 and 160
     or length(trim(coalesce(p_goal,''))) not between 10 and 1200
     or length(trim(coalesce(p_context_summary,''))) > 1200 then
    raise exception 'VALIDATION_FAILED';
  end if;
  if public.advisory_content_flagged(p_title) or public.advisory_content_flagged(p_goal)
     or public.advisory_content_flagged(p_context_summary) then
    raise exception 'SENSITIVE_CONTEXT: remove secrets or confidential details before continuing';
  end if;
  if p_preferred_partner_id = v_uid then raise exception 'CONFLICT'; end if;
  if p_visibility = 'selected_partner' and p_preferred_partner_id is null then
    raise exception 'VALIDATION_FAILED: select a Learning Partner or allow verified partners';
  end if;
  if p_preferred_partner_id is not null and not public.is_verified_mentor(p_preferred_partner_id) then
    raise exception 'VERIFICATION_PENDING';
  end if;

  insert into public.advisory_requests (
    learner_id, preferred_partner_id, kind, title, goal, context_summary,
    joining_date, desired_start_at, timezone, language, mode,
    duration_minutes, budget_max_paise, visibility,
    confidentiality_acknowledged_at
  ) values (
    v_uid, p_preferred_partner_id, p_kind, trim(p_title), trim(p_goal),
    nullif(trim(coalesce(p_context_summary,'')),''), p_joining_date,
    p_desired_start_at, coalesce(nullif(trim(p_timezone),''),'Asia/Kolkata'),
    p_language, p_mode, p_duration_minutes, p_budget_max_paise,
    p_visibility, now()
  ) returning id into v_id;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    v_uid, 'learner', 'advisory.created', 'advisory_request', v_id,
    jsonb_build_object('kind', p_kind, 'visibility', p_visibility,
      'preferred_partner_id', p_preferred_partner_id)
  );

  return v_id;
end;
$$;

create or replace function public.accept_advisory_request(
  p_request_id uuid,
  p_scheduled_at timestamptz,
  p_price_paise int,
  p_partner_note text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_request public.advisory_requests%rowtype;
  v_session_id uuid := gen_random_uuid();
  v_now timestamptz := now();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.advisory_feature_enabled('mentor') then raise exception 'FEATURE_DISABLED'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'VERIFICATION_PENDING'; end if;

  select * into v_request from public.advisory_requests
   where id = p_request_id for update;
  if v_request.id is null then raise exception 'NOT_FOUND'; end if;
  -- ⚠️  Ordinary enrolment (sessions/service.ts's `enrol()`) has always
  --     refused a mentor accepting their own session. This RPC re-implements
  --     the insert instead of calling that shared path and had dropped the
  --     same guard — one profile can hold both an active learner membership
  --     and a verified mentor membership at once (the documented identity
  --     model), so without this a person could open their own advisory
  --     request and accept it as themself. Found by review, fixed here.
  if v_request.learner_id = v_uid then
    raise exception 'FORBIDDEN: cannot accept your own request';
  end if;
  if v_request.status <> 'open' then raise exception 'CONFLICT: request is no longer open'; end if;
  if v_request.preferred_partner_id is not null and v_request.preferred_partner_id <> v_uid then
    raise exception 'FORBIDDEN';
  end if;
  if v_request.visibility = 'selected_partner' and v_request.preferred_partner_id is null then
    raise exception 'FORBIDDEN';
  end if;
  if p_scheduled_at is null or p_scheduled_at <= v_now + interval '30 minutes' then
    raise exception 'VALIDATION_FAILED: choose a future time';
  end if;
  if p_price_paise is null or p_price_paise < 0 then raise exception 'VALIDATION_FAILED'; end if;
  if v_request.budget_max_paise > 0 and p_price_paise > v_request.budget_max_paise then
    raise exception 'PRICE_ABOVE_BUDGET';
  end if;
  if length(trim(coalesce(p_partner_note,''))) > 1200 then raise exception 'VALIDATION_FAILED'; end if;
  if public.advisory_content_flagged(p_partner_note) then
    raise exception 'SENSITIVE_CONTEXT: remove secrets or confidential details before continuing';
  end if;

  insert into public.sessions (
    id, campaign_id, mentor_id, title, vertical_key, description,
    price_paise, mode, language, scheduled_at, duration_minutes, timezone,
    floor_learners, capacity, status, engagement_kind, advisory_request_id,
    created_at, updated_at
  ) values (
    v_session_id, null, v_uid, v_request.title, 'general',
    v_request.goal, p_price_paise, v_request.mode, v_request.language,
    p_scheduled_at, v_request.duration_minutes, v_request.timezone,
    1, 1, 'scheduled', v_request.kind, v_request.id, v_now, v_now
  );

  insert into public.session_participants (
    session_id, user_id, seat_status, attended, enrolled_at
  ) values (
    v_session_id, v_request.learner_id,
    case when p_price_paise = 0 then 'confirmed' else 'reserved' end,
    false, v_now
  );

  update public.advisory_requests
     set accepted_by = v_uid,
         session_id = v_session_id,
         partner_note = nullif(trim(coalesce(p_partner_note,'')),''),
         status = 'scheduled',
         updated_at = v_now
   where id = v_request.id;

  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    v_uid, 'mentor', 'advisory.accepted', 'advisory_request', v_request.id,
    jsonb_build_object('session_id', v_session_id, 'price_paise', p_price_paise)
  );

  return json_build_object('request_id', v_request.id, 'session_id', v_session_id,
    'learner_id', v_request.learner_id, 'price_paise', p_price_paise);
end;
$$;

create or replace function public.decline_advisory_request(
  p_request_id uuid, p_note text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_request public.advisory_requests%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_verified_mentor(v_uid) then raise exception 'VERIFICATION_PENDING'; end if;
  select * into v_request from public.advisory_requests where id = p_request_id for update;
  if v_request.id is null then raise exception 'NOT_FOUND'; end if;
  if v_request.status <> 'open' then raise exception 'CONFLICT'; end if;
  if v_request.preferred_partner_id is distinct from v_uid then raise exception 'FORBIDDEN'; end if;
  update public.advisory_requests
     set status = 'declined', accepted_by = v_uid,
         partner_note = nullif(trim(coalesce(p_note,'')),''), updated_at = now()
   where id = p_request_id;

  -- Every privileged mutation writes an audit row (rule 6) — create and
  -- accept already did; decline was missing it. Found by review.
  insert into public.audit_log (
    actor_id, actor_role, action, entity_type, entity_id, metadata
  ) values (
    v_uid, 'mentor', 'advisory.declined', 'advisory_request', v_request.id,
    jsonb_build_object('note_provided', p_note is not null and trim(p_note) <> '')
  );
end;
$$;

create or replace function public.cancel_advisory_request(
  p_request_id uuid, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_request public.advisory_requests%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_request from public.advisory_requests where id = p_request_id for update;
  if v_request.id is null then raise exception 'NOT_FOUND'; end if;
  if v_request.learner_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_request.status not in ('open','declined') then
    raise exception 'CONFLICT: scheduled advisory must use the ordinary class cancellation flow';
  end if;
  if length(trim(coalesce(p_reason,''))) < 3 then raise exception 'REASON_REQUIRED'; end if;
  update public.advisory_requests set status = 'cancelled', updated_at = now()
   where id = p_request_id;
  insert into public.audit_log (actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values (v_uid,'learner','advisory.cancelled','advisory_request',p_request_id,trim(p_reason),'{}');
end;
$$;

create or replace function public.advisory_requests_for_current_user()
returns table (
  id uuid, learner_id uuid, learner_name text,
  preferred_partner_id uuid, preferred_partner_name text,
  accepted_by uuid, accepted_partner_name text, session_id uuid,
  kind text, title text, goal text, context_summary text, joining_date date,
  desired_start_at timestamptz, timezone text, language text, mode text,
  duration_minutes int, budget_max_paise int, visibility text,
  partner_note text, status text, created_at timestamptz, updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select r.id, r.learner_id, lp.full_name,
         r.preferred_partner_id, pp.full_name,
         r.accepted_by, ap.full_name, r.session_id,
         r.kind, r.title, r.goal, r.context_summary, r.joining_date,
         r.desired_start_at, r.timezone, r.language, r.mode,
         r.duration_minutes, r.budget_max_paise, r.visibility,
         r.partner_note, r.status, r.created_at, r.updated_at
    from public.advisory_requests r
    join public.profiles lp on lp.id = r.learner_id
    left join public.profiles pp on pp.id = r.preferred_partner_id
    left join public.profiles ap on ap.id = r.accepted_by
   where r.learner_id = auth.uid()
      or r.preferred_partner_id = auth.uid()
      or r.accepted_by = auth.uid()
      or (r.visibility = 'verified_partners' and r.status = 'open'
          and public.is_verified_mentor(auth.uid()))
      or public.is_admin()
   order by case when r.status = 'open' then 0 else 1 end, r.created_at desc;
$$;

insert into public.feature_flags (
  key, enabled, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableCareerAdvisory', true,
  'Private career-readiness, onboarding, portfolio and mock-interview requests with an explicit confidential-information boundary.',
  'Career and onboarding advisory', 'learning', 'medium', 'beta',
  null, null, false, true, true
) on conflict (key) do update set
  description = excluded.description, label = excluded.label,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;
