-- ═══════════════════════════════════════════════════════════════════════
--  110 — STANDING SEARCH REQUESTS BECOME POOL-FORMING ANCHORS
--
--  A learner's search already produces a `learner_search_signals` row
--  (077). This lets a learner explicitly PROMOTE their own signal into a
--  standing request: "make this search discoverable, notify me if someone
--  else is looking for the same thing." The first person to do that
--  becomes the anchor a pool can form around — the moment a second,
--  INDEPENDENTLY-CONSENTING search matches it, both sides are told, and
--  the anchor gets a one-click, prefilled path to actually open a real
--  learning pool (010 campaigns).
--
--  ⚠️  MUTUAL CONSENT, NOT ONE-SIDED SWEEP-IN. A plain search never makes
--      anyone discoverable and never triggers a match — `check_pool_matches`
--      refuses to run unless the CALLER'S OWN signal has also been
--      explicitly promoted via `hold_pool_request`. Two people who happen
--      to search the same words are not automatically connected; two
--      people who each separately chose "notify me" are.
--
--  ⚠️  DELIBERATELY NOT AUTOMATIC POOL CREATION. A match is a signal, not
--      consent to be grouped — the anchor still decides whether and how to
--      open the pool, exactly as campaigns already require today. This
--      mirrors 032's own restraint: `unmet_demand` is a ranked list
--      somebody acts on, never an auto-formed group.
--
--  ⚠️  IDENTITY STAYS AGGREGATE-ONLY UNTIL A REAL POOL EXISTS. A match
--      tells the anchor "N people want this," never who — the same
--      reasoning `partner_demand_summary` (109) already uses: a real
--      count, no way to correlate a specific person to a specific search.
--
--  ⚠️  THE MATCH WINDOW IS CONFIGURABLE, NOT A CODE CONSTANT. An operator
--      sets a platform default and decides whether a learner may override
--      it per request — same effective-dated-config instinct C1 (107)
--      used for the platform fee rather than an env-var literal.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.learner_search_signals
  add column is_pool_request       boolean not null default false,
  add column pool_status           text check (pool_status is null or pool_status in ('open','converted','cancelled')),
  add column converted_campaign_id uuid references public.campaigns(id) on delete set null,
  -- Distinct from `expires_at` (077's own 30-day search-signal freshness
  -- window, still used by the peer-suggestion feed). Extending how long a
  -- request stays discoverable must not silently extend unrelated features
  -- that read the same row.
  add column pool_expires_at       timestamptz;

create index idx_search_signals_pool_open on public.learner_search_signals(query_fingerprint, vertical_key)
  where is_pool_request and pool_status = 'open';

create table public.pool_match_participants (
  id                       uuid primary key default gen_random_uuid(),
  anchor_signal_id         uuid not null references public.learner_search_signals(id) on delete cascade,
  participant_user_id      uuid not null references public.profiles(id) on delete cascade,
  matched_at               timestamptz not null default now(),
  anchor_notified_at       timestamptz,
  participant_notified_at  timestamptz,
  unique (anchor_signal_id, participant_user_id)
);

alter table public.pool_match_participants enable row level security;

-- A participant can see their own match rows. The anchor's identity is
-- never exposed through this table — an anchor only ever sees an
-- aggregate count, via `pool_request_status`/`my_pool_requests` below.
create policy pool_match_participant_read on public.pool_match_participants
  for select using (participant_user_id = auth.uid());
create policy pool_match_no_direct_write on public.pool_match_participants
  for insert with check (false);

-- ── Configurable match window ────────────────────────────────────────
create table public.pool_request_settings (
  id                     int primary key default 1 check (id = 1),
  default_expiry_days    int not null default 30 check (default_expiry_days between 1 and 90),
  -- If false, `p_expiry_days` passed to `hold_pool_request` is ignored and
  -- the admin's default is used for everyone — "hardcoded" in the sense
  -- the owner asked for, without it actually being a code literal.
  allow_learner_override boolean not null default true,
  updated_by             uuid references public.profiles(id),
  updated_at             timestamptz not null default now()
);

alter table public.pool_request_settings enable row level security;
-- Publicly readable so the search UI can tell a learner what window
-- applies, and whether they are even allowed to change it, before they ask.
create policy pool_request_settings_read on public.pool_request_settings for select using (true);

insert into public.pool_request_settings (id) values (1) on conflict (id) do nothing;

create or replace function public.admin_set_pool_request_settings(
  p_default_expiry_days int, p_allow_learner_override boolean, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.admin_profiles where user_id = v_uid and 'platform' = any(scopes)
  ) then raise exception 'SCOPE_REQUIRED'; end if;
  if p_default_expiry_days < 1 or p_default_expiry_days > 90 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  update public.pool_request_settings
     set default_expiry_days = p_default_expiry_days,
         allow_learner_override = p_allow_learner_override,
         updated_by = v_uid, updated_at = now()
   where id = 1;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'pool_request_settings.updated', 'pool_request_settings', '1', p_reason,
          jsonb_build_object('defaultExpiryDays', p_default_expiry_days, 'allowLearnerOverride', p_allow_learner_override));
end;
$$;

/**
 * Promote one of the caller's own signals into a standing, discoverable
 * request. Idempotent: holding an already-open request just extends its
 * window and returns its id.
 *
 * `p_expiry_days` is honoured only when the platform allows an override;
 * otherwise the admin-configured default silently applies — the caller
 * is not told their number was ignored via an error, because asking
 * "how long should this stay open" is a legitimate question even on a
 * platform that has decided not to let the answer vary.
 */
create or replace function public.hold_pool_request(p_signal_id uuid, p_expiry_days int default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sig public.learner_search_signals;
  v_settings public.pool_request_settings;
  v_days int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.feature_flags_for_current_user('learner')
    where key = 'enableStandingPoolRequests' and enabled
  ) then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_sig from public.learner_search_signals where id = p_signal_id and user_id = v_uid;
  if v_sig.id is null then raise exception 'NOT_FOUND'; end if;
  if v_sig.expires_at <= now() then raise exception 'VALIDATION_FAILED: this search has expired — search again first'; end if;
  if v_sig.pool_status = 'cancelled' then raise exception 'VALIDATION_FAILED: this request was cancelled — search again to start a new one'; end if;

  select * into v_settings from public.pool_request_settings where id = 1;
  v_days := coalesce(v_settings.default_expiry_days, 30);
  if coalesce(v_settings.allow_learner_override, true) and p_expiry_days is not null then
    if p_expiry_days < 1 or p_expiry_days > 90 then raise exception 'VALIDATION_FAILED: choose between 1 and 90 days'; end if;
    v_days := p_expiry_days;
  end if;

  update public.learner_search_signals
     set is_pool_request = true, pool_status = coalesce(pool_status, 'open'),
         pool_expires_at = now() + (v_days || ' days')::interval
   where id = p_signal_id;
  return p_signal_id;
end;
$$;

create or replace function public.cancel_pool_request(p_signal_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  update public.learner_search_signals
     set pool_status = 'cancelled'
   where id = p_signal_id and user_id = v_uid and pool_status = 'open';
  if not found then raise exception 'NOT_FOUND'; end if;
end;
$$;

/**
 * Called right after the CALLER'S OWN signal is promoted via
 * `hold_pool_request` — never after a plain search. Refuses to run at all
 * if the caller's own signal is not itself an open, unexpired pool
 * request: matching requires BOTH sides to have separately consented,
 * not just the anchor being found by an ordinary searcher.
 *
 * Finds every OPEN, unexpired anchor request this signal genuinely
 * matches — same fingerprint, or overlapping topic tokens, within the
 * same vertical — and records the match. Never matches a signal against
 * itself, never double-matches (the unique constraint on
 * pool_match_participants), and never matches an anchor's own repeat
 * search (`s.user_id <> v_uid`).
 *
 * Returns the anchor (signal id, user id) pairs newly matched, so the
 * caller — the application layer — knows exactly who to notify. This
 * function sends nothing itself, matching every other RPC in this
 * codebase: SQL owns data and matching, TypeScript owns dispatch.
 */
create or replace function public.check_pool_matches(p_signal_id uuid)
returns table(anchor_signal_id uuid, anchor_user_id uuid)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sig public.learner_search_signals;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_sig from public.learner_search_signals where id = p_signal_id and user_id = v_uid;
  if v_sig.id is null then raise exception 'NOT_FOUND'; end if;
  if not (v_sig.is_pool_request and v_sig.pool_status = 'open'
          and v_sig.pool_expires_at is not null and v_sig.pool_expires_at > now()) then
    raise exception 'VALIDATION_FAILED: hold this search first before checking for matches';
  end if;

  return query
  with inserted as (
    insert into public.pool_match_participants (anchor_signal_id, participant_user_id)
    select s.id, v_uid
      from public.learner_search_signals s
     where s.is_pool_request
       and s.pool_status = 'open'
       and s.user_id <> v_uid
       and s.pool_expires_at > now()
       and coalesce(s.vertical_key,'') = coalesce(v_sig.vertical_key,'')
       and (s.query_fingerprint = v_sig.query_fingerprint or s.topic_tokens && v_sig.topic_tokens)
    on conflict (anchor_signal_id, participant_user_id) do nothing
    returning anchor_signal_id
  )
  select i.anchor_signal_id, s.user_id
    from inserted i
    join public.learner_search_signals s on s.id = i.anchor_signal_id;
end;
$$;

/**
 * A LIVE, SYMMETRIC count — deliberately NOT derived from
 * `pool_match_participants`. That table records events in the order they
 * happened (whoever held second is "the participant" against whoever held
 * first), so counting only rows where I am `anchor_signal_id` under-counts
 * anyone who joined after someone else: with three people — Ram, Shyam,
 * then Priya — holding the identical request in that order, an
 * event-count would show Ram=2, Shyam=1, Priya=0, even though all three
 * are equally part of one group of three. The match PREDICATE itself
 * (same fingerprint, or overlapping tokens, same vertical) is symmetric
 * by construction, so counting live against it directly gives every
 * member of the group the same, correct number — order of arrival stops
 * mattering. `pool_match_participants` still exists and is still written
 * to by `check_pool_matches`; it now serves ONLY as the per-pair
 * notification-idempotency ledger, not as the count's source of truth.
 */
create or replace function public.pool_group_size(p_signal_id uuid)
returns bigint
language sql stable security definer set search_path = public as $$
  select count(*) from public.learner_search_signals o, public.learner_search_signals s
   where s.id = p_signal_id
     and o.is_pool_request and o.pool_status = 'open' and o.user_id <> s.user_id
     and o.pool_expires_at > now()
     and coalesce(o.vertical_key,'') = coalesce(s.vertical_key,'')
     and (o.query_fingerprint = s.query_fingerprint or o.topic_tokens && s.topic_tokens);
$$;

/** One request's own status and aggregate, symmetric match count — never who matched. */
create or replace function public.pool_request_status(p_signal_id uuid)
returns table(query_text text, vertical_key text, pool_status text, match_count bigint, converted_campaign_id uuid, pool_expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.query_text, s.vertical_key, s.pool_status, public.pool_group_size(s.id), s.converted_campaign_id, s.pool_expires_at
    from public.learner_search_signals s
   where s.id = p_signal_id and s.user_id = auth.uid();
$$;

/** Every standing request the caller currently holds, newest first. */
create or replace function public.my_pool_requests()
returns table(
  signal_id uuid, query_text text, vertical_key text, pool_status text,
  match_count bigint, created_at timestamptz, converted_campaign_id uuid, pool_expires_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select s.id, s.query_text, s.vertical_key, s.pool_status,
         public.pool_group_size(s.id), s.created_at, s.converted_campaign_id, s.pool_expires_at
    from public.learner_search_signals s
   where s.user_id = auth.uid() and s.is_pool_request
   order by s.created_at desc;
$$;

/** Marks a pool request converted once the anchor actually opens a real campaign from it. */
create or replace function public.link_pool_request_campaign(p_signal_id uuid, p_campaign_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (select 1 from public.campaigns where id = p_campaign_id and originator_id = v_uid) then
    raise exception 'FORBIDDEN';
  end if;
  update public.learner_search_signals
     set pool_status = 'converted', converted_campaign_id = p_campaign_id
   where id = p_signal_id and user_id = v_uid;
  if not found then raise exception 'NOT_FOUND'; end if;
end;
$$;

-- ── Seed: off by default, same as every optional discovery feature ─────
insert into public.feature_flags(
  key,enabled,label,description,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
 ('enableStandingPoolRequests',false,'Standing search-to-pool requests',
  'A learner may explicitly mark a saved search discoverable: notify me if someone else, who has also opted in, is looking for the same thing. Matching requires both sides to consent.',
  'growth','low','beta',null,false,false,true,true)
on conflict (key) do nothing;
