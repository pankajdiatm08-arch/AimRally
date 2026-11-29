-- ═══════════════════════════════════════════════════════════════════════
--  241 — FREE AI UNDERSTANDING: THE ANSWER CACHE, THE DAILY BUDGET, THE SWITCHES
-- ═══════════════════════════════════════════════════════════════════════
--
--  `ai().structured()` (src/lib/ai) understands free-form multilingual text
--  through FREE providers — Gemini's free tier, then Groq, then OpenRouter
--  `:free` models, then Ollama on a developer's machine. Every caller keeps a
--  deterministic path driven by database vocabulary and takes it whenever the
--  layer answers null. This file holds the three things that layer needs from
--  Postgres:
--
--    ai_answer_cache   sha256(task + model + normalised input) -> the
--                      validated answer. A hit never spends budget. The
--                      INPUT is never stored, only its hash and the answer.
--                      Answers older than 90 days are deleted as new ones
--                      arrive.
--    ai_usage_daily    per day (Asia/Kolkata) and task: calls, cache hits,
--                      fallbacks with their reasons, answers per provider.
--    ai_settings       one row: the daily call budget, staff-editable and
--                      audited. 0 is a second off switch that keeps the
--                      layer configured.
--
--  ── ACCESS ───────────────────────────────────────────────────────────
--
--  RLS ON, NO POLICY, on all three: no session reads or writes a row. The
--  layer runs for signed-out searches and background sweeps, where there is
--  no user to scope a policy to, so it goes through the service role:
--
--    ai_cache_get · ai_begin_call · ai_record_outcome
--        service_role only — revoked from anon AND authenticated by name
--        (225: `revoke ... from public` leaves Supabase's default grants), and
--        each checks `auth.jwt()->>'role' = 'service_role'` in its body too,
--        so a future blanket grant still writes nothing.
--    admin_ai_status · admin_set_ai_settings
--        signed-in callers, `platform` scope checked inside the statements
--        (228's pattern: every statement executes for every caller, writing
--        nothing without the scope, so the function sweep compiles them),
--        and the settings change writes an audit row.
--
--  ── THE SWITCHES ─────────────────────────────────────────────────────
--
--    enableAiUnderstanding                 master: off means no AI anywhere
--      ├─ enableAiSearchUnderstanding      expand_query
--      └─ enableAiDemandUnderstanding      understand_post, match_campaign
--
--  All three ship OFF the documented way — `rollout = 'none'` (125/177);
--  `enabled` is derived and not written. The audiences are explicit `false`,
--  like every flag the sweeps read without a viewer (enableLmsConnectors,
--  enableRecommendationDigests): src/lib/ai/flags.ts reads these rows
--  PLATFORM-WIDE through the service role — on means rollout 'all', and an
--  ancestor that is off suppresses a child — so the audience switches do not
--  apply. A read error is OFF. A switch that is off returns null before any
--  read, write or network call.
--
--  `is_connected = true`: src/lib/ai/flags.ts and /admin/ai read all three.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  TABLES
-- ═══════════════════════════════════════════════════════════════════════
create table if not exists public.ai_answer_cache (
  key        text primary key check (key ~ '^[0-9a-f]{64}$'),
  task       text not null check (task ~ '^[a-z][a-z_]{1,40}$'),
  value      jsonb not null check (octet_length(value::text) <= 16000),
  provider   text not null check (provider ~ '^[A-Za-z0-9_.:-]{1,80}$'),
  model      text not null check (length(model) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists idx_ai_answer_cache_created_at on public.ai_answer_cache (created_at);

comment on table public.ai_answer_cache is
  '241. Validated AI answers keyed by sha256(task + model + normalised input). The input itself is never stored. Service role only, through ai_cache_get / ai_record_outcome.';

create table if not exists public.ai_usage_daily (
  usage_day           date not null,
  task                text not null check (task ~ '^[a-z][a-z_]{1,40}$'),
  calls               integer not null default 0 check (calls >= 0),
  cache_hits          integer not null default 0 check (cache_hits >= 0),
  fallbacks           integer not null default 0 check (fallbacks >= 0),
  fallback_reasons    jsonb not null default '{}'::jsonb,
  answers_by_provider jsonb not null default '{}'::jsonb,
  updated_at          timestamptz not null default now(),
  primary key (usage_day, task)
);

comment on table public.ai_usage_daily is
  '241. Per Asia/Kolkata day and task: provider calls (what the budget counts), cache hits, fallbacks with reasons, and answers per provider.';

create table if not exists public.ai_settings (
  id                smallint primary key default 1 check (id = 1),
  daily_call_budget integer not null default 200 check (daily_call_budget between 0 and 100000),
  updated_by        uuid references public.profiles(id),
  updated_at        timestamptz not null default now()
);
insert into public.ai_settings (id) values (1) on conflict (id) do nothing;

comment on table public.ai_settings is
  '241. The daily AI call budget. Edited only through admin_set_ai_settings (platform scope, audited). 0 stops every provider call and keeps the cache serving.';

alter table public.ai_answer_cache enable row level security;
alter table public.ai_usage_daily enable row level security;
alter table public.ai_settings enable row level security;

-- No policy on purpose (rlsOnlyTables.test.ts records why). And no table
-- grant for a session either: the definer functions below are the only way in.
revoke all on table public.ai_answer_cache from anon, authenticated;
revoke all on table public.ai_usage_daily from anon, authenticated;
revoke all on table public.ai_settings from anon, authenticated;

-- ═══════════════════════════════════════════════════════════════════════
--  THE SERVICE FUNCTIONS — what `ai().structured()` calls
-- ═══════════════════════════════════════════════════════════════════════

-- The first of `p_keys` holding an answer younger than `p_max_age_seconds`,
-- counting the hit, and today's budget position — one round trip.
create or replace function public.ai_cache_get(
  p_task            text,
  p_keys            text[],
  p_max_age_seconds integer default 2592000
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_service boolean := coalesce(auth.jwt()->>'role', '') = 'service_role';
  v_day     date := (now() at time zone 'Asia/Kolkata')::date;
  v_age     integer := greatest(0, least(coalesce(p_max_age_seconds, 2592000), 31536000));
  v_keys    text[] := coalesce(p_keys, '{}'::text[]);
  v_hit     public.ai_answer_cache%rowtype;
  v_budget  integer;
  v_used    integer;
begin
  if p_task is null or p_task !~ '^[a-z][a-z_]{1,40}$' then
    raise exception 'VALIDATION_FAILED: unknown task';
  end if;
  if cardinality(v_keys) > 12 then
    raise exception 'VALIDATION_FAILED: at most twelve cache keys';
  end if;

  select c.* into v_hit
    from public.ai_answer_cache c
   where v_service
     and c.key = any (v_keys)
     and c.task = p_task
     and c.created_at > now() - make_interval(secs => v_age)
   order by array_position(v_keys, c.key)
   limit 1;

  insert into public.ai_usage_daily as u (usage_day, task, cache_hits)
  select v_day, p_task, 1
   where v_service and v_hit.key is not null
  on conflict (usage_day, task) do update
    set cache_hits = u.cache_hits + 1, updated_at = now();

  select s.daily_call_budget into v_budget
    from public.ai_settings s
   where v_service and s.id = 1;
  select coalesce(sum(u.calls), 0)::integer into v_used
    from public.ai_usage_daily u
   where v_service and u.usage_day = v_day;

  if not v_service then
    raise exception 'FORBIDDEN: the AI answer cache is reached by the service role only';
  end if;

  return json_build_object(
    'hit', case when v_hit.key is null then null else json_build_object(
             'key', v_hit.key, 'value', v_hit.value, 'provider', v_hit.provider,
             'model', v_hit.model, 'created_at', v_hit.created_at) end,
    'budget', json_build_object('used', v_used, 'limit', coalesce(v_budget, 0), 'day', v_day));
end;
$$;

-- Take one call from today's budget. A missing settings row is a budget of 0.
create or replace function public.ai_begin_call(p_task text)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_service boolean := coalesce(auth.jwt()->>'role', '') = 'service_role';
  v_day     date := (now() at time zone 'Asia/Kolkata')::date;
  v_budget  integer;
  v_used    integer;
  v_allowed boolean;
begin
  if p_task is null or p_task !~ '^[a-z][a-z_]{1,40}$' then
    raise exception 'VALIDATION_FAILED: unknown task';
  end if;

  -- One lock for the day's allowance: two calls cannot both take the last one.
  select s.daily_call_budget into v_budget
    from public.ai_settings s
   where v_service and s.id = 1
     for update;
  select coalesce(sum(u.calls), 0)::integer into v_used
    from public.ai_usage_daily u
   where v_service and u.usage_day = v_day;
  v_allowed := v_service and coalesce(v_budget, 0) > coalesce(v_used, 0);

  insert into public.ai_usage_daily as u (usage_day, task, calls)
  select v_day, p_task, 1
   where v_allowed
  on conflict (usage_day, task) do update
    set calls = u.calls + 1, updated_at = now();

  if not v_service then
    raise exception 'FORBIDDEN: the AI budget is spent by the service role only';
  end if;

  return json_build_object(
    'allowed', v_allowed,
    'used', coalesce(v_used, 0) + case when v_allowed then 1 else 0 end,
    'limit', coalesce(v_budget, 0),
    'day', v_day);
end;
$$;

-- How a call ended. `answered` and `low_confidence` store the answer; every
-- outcome except `answered` and `stale_cache` is a fallback, counted by reason.
create or replace function public.ai_record_outcome(
  p_task     text,
  p_outcome  text,
  p_key      text default null,
  p_value    jsonb default null,
  p_provider text default null,
  p_model    text default null
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_service  boolean := coalesce(auth.jwt()->>'role', '') = 'service_role';
  v_day      date := (now() at time zone 'Asia/Kolkata')::date;
  v_outcome  text := lower(btrim(coalesce(p_outcome, '')));
  v_provider text := coalesce(p_provider, 'unknown');
  v_stores   boolean;
  v_reason   text;
begin
  if p_task is null or p_task !~ '^[a-z][a-z_]{1,40}$' then
    raise exception 'VALIDATION_FAILED: unknown task';
  end if;
  if v_outcome not in ('answered', 'low_confidence', 'stale_cache', 'scrub_refused', 'budget_spent',
                       'no_provider', 'providers_failed', 'invalid_answer', 'timeout', 'error') then
    raise exception 'VALIDATION_FAILED: unknown outcome';
  end if;
  v_stores := v_outcome in ('answered', 'low_confidence') and p_value is not null;
  if v_outcome = 'answered' and not v_stores then
    raise exception 'VALIDATION_FAILED: an answer carries its value';
  end if;
  if v_stores and (p_key is null or p_key !~ '^[0-9a-f]{64}$') then
    raise exception 'VALIDATION_FAILED: an answer is stored under a sha256 key';
  end if;
  if v_stores and (p_provider is null or p_provider !~ '^[A-Za-z0-9_.:-]{1,80}$'
                   or p_model is null or length(p_model) not between 1 and 200) then
    raise exception 'VALIDATION_FAILED: an answer names its provider and model';
  end if;
  if v_stores and octet_length(p_value::text) > 16000 then
    raise exception 'VALIDATION_FAILED: an answer is at most 16000 bytes';
  end if;

  insert into public.ai_answer_cache as c (key, task, value, provider, model, created_at)
  select p_key, p_task, p_value, v_provider, p_model, now()
   where v_service and v_stores
  on conflict (key) do update
    set task = excluded.task, value = excluded.value, provider = excluded.provider,
        model = excluded.model, created_at = excluded.created_at;

  -- Retention: answers older than 90 days go as new ones arrive.
  delete from public.ai_answer_cache c
   where v_service and v_stores and c.created_at < now() - interval '90 days';

  insert into public.ai_usage_daily as u (usage_day, task, answers_by_provider)
  select v_day, p_task, jsonb_build_object(v_provider, 1)
   where v_service and v_stores
  on conflict (usage_day, task) do update
    set answers_by_provider = jsonb_set(u.answers_by_provider, array[v_provider],
          to_jsonb(coalesce((u.answers_by_provider ->> v_provider)::integer, 0) + 1)),
        updated_at = now();

  v_reason := case when v_outcome in ('answered', 'stale_cache') then 'none' else v_outcome end;
  insert into public.ai_usage_daily as u (usage_day, task, fallbacks, fallback_reasons)
  select v_day, p_task, 1, jsonb_build_object(v_reason, 1)
   where v_service and v_reason <> 'none'
  on conflict (usage_day, task) do update
    set fallbacks = u.fallbacks + 1,
        fallback_reasons = jsonb_set(u.fallback_reasons, array[v_reason],
          to_jsonb(coalesce((u.fallback_reasons ->> v_reason)::integer, 0) + 1)),
        updated_at = now();

  -- A cached answer the caller's schema no longer accepts was counted as a
  -- hit by ai_cache_get. It was not one.
  update public.ai_usage_daily u
     set cache_hits = greatest(u.cache_hits - 1, 0), updated_at = now()
   where v_service and v_outcome = 'stale_cache' and u.usage_day = v_day and u.task = p_task;

  if not v_service then
    raise exception 'FORBIDDEN: AI usage is recorded by the service role only';
  end if;

  return json_build_object('recorded', v_outcome, 'stored', v_stores);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  STAFF — /admin/ai. `platform` scope, inside the statements.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.admin_ai_status()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_allowed  boolean := public.has_scope('platform');
  v_day      date := (now() at time zone 'Asia/Kolkata')::date;
  v_settings public.ai_settings%rowtype;
  v_name     text;
  v_used     integer;
  v_today    json;
  v_week     json;
  v_cache    json;
begin
  select s.* into v_settings from public.ai_settings s where v_allowed and s.id = 1;
  select p.full_name into v_name from public.profiles p where v_allowed and p.id = v_settings.updated_by;

  select coalesce(sum(u.calls), 0)::integer into v_used
    from public.ai_usage_daily u
   where v_allowed and u.usage_day = v_day;

  select coalesce(json_agg(json_build_object(
           'task', u.task, 'calls', u.calls, 'cache_hits', u.cache_hits, 'fallbacks', u.fallbacks,
           'fallback_reasons', u.fallback_reasons, 'answers_by_provider', u.answers_by_provider)
           order by u.task), '[]'::json)
    into v_today
    from public.ai_usage_daily u
   where v_allowed and u.usage_day = v_day;

  select coalesce(json_agg(json_build_object(
           'day', w.usage_day, 'calls', w.calls, 'cache_hits', w.cache_hits, 'fallbacks', w.fallbacks)
           order by w.usage_day desc), '[]'::json)
    into v_week
    from (
      select u.usage_day, sum(u.calls)::integer as calls, sum(u.cache_hits)::integer as cache_hits,
             sum(u.fallbacks)::integer as fallbacks
        from public.ai_usage_daily u
       where v_allowed and u.usage_day > v_day - 7
       group by u.usage_day
    ) w;

  select json_build_object('entries', count(*), 'oldest', min(c.created_at), 'newest', max(c.created_at))
    into v_cache
    from public.ai_answer_cache c
   where v_allowed;

  if not v_allowed then perform public.require_scope('platform'); end if;

  return json_build_object(
    'day', v_day,
    'daily_call_budget', coalesce(v_settings.daily_call_budget, 0),
    'used_today', v_used,
    'updated_at', v_settings.updated_at,
    'updated_by_name', v_name,
    'today', v_today,
    'week', v_week,
    'cache', v_cache);
end;
$$;

create or replace function public.admin_set_ai_settings(
  p_daily_call_budget integer,
  p_reason            text
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_allowed boolean := public.has_scope('platform');
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before  integer;
  v_hit     smallint;
begin
  if p_daily_call_budget is null or p_daily_call_budget not between 0 and 100000 then
    raise exception 'VALIDATION_FAILED: the daily call budget is between 0 and 100000';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the budget is changing';
  end if;
  if length(v_reason) > 300 then
    raise exception 'VALIDATION_FAILED: a reason is at most 300 characters';
  end if;

  select s.daily_call_budget into v_before
    from public.ai_settings s
   where v_allowed and s.id = 1
     for update;

  update public.ai_settings s
     set daily_call_budget = p_daily_call_budget, updated_by = v_uid, updated_at = now()
   where v_allowed and s.id = 1
  returning s.id into v_hit;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin', 'ai.settings_updated', 'ai_settings', '1', v_reason,
         jsonb_build_object('daily_call_budget', jsonb_build_object('before', v_before, 'after', p_daily_call_budget))
   where v_allowed and v_hit is not null;

  if not v_allowed then perform public.require_scope('platform'); end if;
  if v_hit is null then
    raise exception 'CONFIGURATION_MISSING: the AI settings row is missing';
  end if;

  return public.admin_ai_status();
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS — named roles, never `public` alone (225).
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'ai_cache_get(text,text[],integer)',
    'ai_begin_call(text)',
    'ai_record_outcome(text,text,text,jsonb,text,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to service_role', sig);
  end loop;

  foreach sig in array array[
    'admin_ai_status()',
    'admin_set_ai_settings(integer,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', sig);
    execute format('grant execute on function public.%s to authenticated, service_role', sig);
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE SWITCHES — master first, so the children's parent_key resolves.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableAiUnderstanding',
  'AI understanding (free providers)',
  'Let the product understand free-form text in any language - a post on another platform, a search that shares no word with the class it should find - through free AI providers: Gemini''s free tier, then Groq, then OpenRouter free models. Only scrubbed public text is sent, never a phone number, email or handle, and a daily call budget caps use. Every caller keeps its own vocabulary-driven path, so off changes answers back to the database vocabulary and never breaks a page. Read platform-wide, so the audience switches do not apply.',
  'operations', 'medium', 'beta',
  'none', false, false, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = false,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = null,
  rollout = 'none';

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableAiSearchUnderstanding',
  'AI understanding for search',
  'Let search ask the AI layer for the concepts and terms behind a query, so a class that shares no word with it can still be found. Needs AI understanding on. Off, search uses its own vocabulary only.',
  'growth', 'medium', 'beta',
  'none', false, false, false,
  false, true, 'enableAiUnderstanding'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = false,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = 'enableAiUnderstanding',
  rollout = 'none';

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableAiDemandUnderstanding',
  'AI understanding for demand signals',
  'Let demand signals ask the AI layer what a post from another platform is about, whether it asks for help, and how well it fits a pool. Needs AI understanding on. Off, demand signals use the curated vocabulary only.',
  'growth', 'medium', 'beta',
  'none', false, false, false,
  false, true, 'enableAiUnderstanding'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = false,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = 'enableAiUnderstanding',
  rollout = 'none';

-- ═══════════════════════════════════════════════════════════════════════
--  ASSERTED IN THE CHAIN: shape, grants, RLS. Runs before the PGlite
--  harness's blanket re-grant, so this is where a revoke is checked locally.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_sig  text;
  v_flag public.feature_flags%rowtype;
  v_n    integer;
begin
  foreach v_sig in array array[
    'public.ai_cache_get(text,text[],integer)',
    'public.ai_begin_call(text)',
    'public.ai_record_outcome(text,text,text,jsonb,text,text)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute') or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '241: % is callable by a session; it is service-role only', v_sig;
    end if;
    if not has_function_privilege('service_role', v_sig, 'execute') then
      raise exception '241: % is not callable by the service role', v_sig;
    end if;
  end loop;

  foreach v_sig in array array['public.admin_ai_status()', 'public.admin_set_ai_settings(integer,text)'] loop
    if has_function_privilege('anon', v_sig, 'execute') then
      raise exception '241: % is executable signed out', v_sig;
    end if;
    if not has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '241: % is not executable by a signed-in staff member', v_sig;
    end if;
  end loop;

  select count(*) into v_n
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('ai_answer_cache', 'ai_usage_daily', 'ai_settings')
     and c.relrowsecurity;
  if v_n <> 3 then
    raise exception '241: RLS must be on for all three ai_* tables (found %)', v_n;
  end if;
  select count(*) into v_n
    from pg_policies p
   where p.schemaname = 'public' and p.tablename in ('ai_answer_cache', 'ai_usage_daily', 'ai_settings');
  if v_n <> 0 then
    raise exception '241: the ai_* tables must carry NO policy (found %)', v_n;
  end if;

  if not exists (select 1 from public.ai_settings s where s.id = 1) then
    raise exception '241: the settings row must exist';
  end if;

  for v_flag in
    select * from public.feature_flags f
     where f.key in ('enableAiUnderstanding', 'enableAiSearchUnderstanding', 'enableAiDemandUnderstanding')
  loop
    if v_flag.rollout <> 'none' or v_flag.enabled is not false then
      raise exception '241: % must ship off (rollout=%, enabled=%)', v_flag.key, v_flag.rollout, v_flag.enabled;
    end if;
    if v_flag.learner_enabled is not false or v_flag.mentor_enabled is not false or v_flag.anonymous_enabled is not false then
      raise exception '241: % must state every audience as false', v_flag.key;
    end if;
    if v_flag.is_connected is not true or v_flag.is_guardrail is not false then
      raise exception '241: % must be connected and not a guardrail', v_flag.key;
    end if;
    if (v_flag.key = 'enableAiUnderstanding') <> (v_flag.parent_key is null) then
      raise exception '241: % has the wrong parent (%)', v_flag.key, v_flag.parent_key;
    end if;
    if v_flag.key <> 'enableAiUnderstanding' and v_flag.parent_key <> 'enableAiUnderstanding' then
      raise exception '241: % must be a child of enableAiUnderstanding', v_flag.key;
    end if;
  end loop;
  select count(*) into v_n from public.feature_flags f
   where f.key in ('enableAiUnderstanding', 'enableAiSearchUnderstanding', 'enableAiDemandUnderstanding');
  if v_n <> 3 then
    raise exception '241: expected the three AI switches, found %', v_n;
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING.
--
--  One block, one rollback (214's lesson). As the service role: a miss, two
--  calls that fit a budget of 2 and a third that does not, an answer stored
--  and then served, a stale hit taken back, a fallback counted by reason.
--  As a signed-in session and signed out: every service function refuses and
--  writes nothing. As a non-admin: the staff functions refuse.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_key   text := repeat('a1', 32);
  v_res   json;
  v_row   public.ai_usage_daily%rowtype;
  v_day   date := (now() at time zone 'Asia/Kolkata')::date;
  v_stage text := 'service';
begin
  begin
    update public.ai_settings set daily_call_budget = 2 where id = 1;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

    v_res := public.ai_cache_get('expand_query', array[v_key], 3600);
    if coalesce(json_typeof(v_res->'hit'), 'missing') <> 'null' then
      raise exception '241: an empty cache returned a hit';
    end if;
    if (v_res->'budget'->>'limit')::integer is distinct from 2 or (v_res->'budget'->>'used')::integer is distinct from 0 then
      raise exception '241: the budget position is wrong before any call: %', v_res->'budget';
    end if;

    v_res := public.ai_begin_call('expand_query');
    if (v_res->>'allowed')::boolean is not true then raise exception '241: call 1 of 2 was refused'; end if;
    v_res := public.ai_begin_call('understand_post');
    if (v_res->>'allowed')::boolean is not true or (v_res->>'used')::integer is distinct from 2 then
      raise exception '241: call 2 of 2 was refused or miscounted: %', v_res;
    end if;
    v_res := public.ai_begin_call('expand_query');
    if (v_res->>'allowed')::boolean is not false then
      raise exception '241: a third call went past a budget of 2';
    end if;

    perform public.ai_record_outcome('expand_query', 'answered', v_key,
      '{"concepts":["product analytics"],"terms":["sql"],"confidence":0.9}'::jsonb, 'probe', 'probe/model');
    v_res := public.ai_cache_get('expand_query', array[repeat('b2', 32), v_key], 3600);
    if (v_res->'hit'->>'key') is distinct from v_key
       or (v_res->'hit'->'value'->'concepts'->>0) is distinct from 'product analytics' then
      raise exception '241: the stored answer was not served: %', v_res;
    end if;
    v_res := public.ai_cache_get('expand_query', array[v_key], 0);
    if coalesce(json_typeof(v_res->'hit'), 'missing') <> 'null' then
      raise exception '241: a max age of 0 still served a cached answer';
    end if;

    perform public.ai_record_outcome('expand_query', 'stale_cache');
    perform public.ai_record_outcome('expand_query', 'scrub_refused');
    perform public.ai_record_outcome('expand_query', 'scrub_refused');

    select * into v_row from public.ai_usage_daily u where u.usage_day = v_day and u.task = 'expand_query';
    -- expand_query: one call (the third was refused), one hit served and then
    -- taken back by stale_cache, two refusals, one answer from 'probe'.
    if v_row.calls is distinct from 1 or v_row.cache_hits is distinct from 0 or v_row.fallbacks is distinct from 2
       or (v_row.fallback_reasons->>'scrub_refused')::integer is distinct from 2
       or (v_row.answers_by_provider->>'probe')::integer is distinct from 1 then
      raise exception '241: usage is miscounted: calls=% hits=% fallbacks=% reasons=% answers=%',
        v_row.calls, v_row.cache_hits, v_row.fallbacks, v_row.fallback_reasons, v_row.answers_by_provider;
    end if;

    -- ── A signed-in session, then signed out: refused, nothing written ──
    v_stage := 'sessions';
    perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', gen_random_uuid()::text)::text, true);
    begin
      perform public.ai_begin_call('expand_query');
      raise exception '241: a signed-in session spent the AI budget';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.ai_record_outcome('expand_query', 'answered', repeat('c3', 32), '{"x":1}'::jsonb, 'evil', 'evil/model');
      raise exception '241: a signed-in session wrote to the answer cache';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    begin
      perform public.ai_cache_get('expand_query', array[v_key], 3600);
      raise exception '241: a signed-out caller read the answer cache';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    if exists (select 1 from public.ai_answer_cache c where c.key = repeat('c3', 32)) then
      raise exception '241: a refused write left a row behind';
    end if;

    -- ── The staff functions, as a non-admin ──
    v_stage := 'staff';
    begin
      perform public.admin_ai_status();
      raise exception '241: admin_ai_status must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.admin_set_ai_settings(5, 'probe should be refused');
      raise exception '241: admin_set_ai_settings must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;

    -- ── The derived master: rollout 'all' is what turns a switch on (125) ──
    v_stage := 'flags';
    update public.feature_flags set rollout = 'all'
     where key in ('enableAiUnderstanding', 'enableAiSearchUnderstanding');
    if (select count(*) from public.feature_flags f
         where f.key in ('enableAiUnderstanding', 'enableAiSearchUnderstanding') and f.enabled) <> 2 then
      raise exception '241: rollout all must derive enabled = true';
    end if;

    raise exception 'ai-241-probe-rollback';
  exception when others then
    if sqlerrm like 'ai-241-probe-rollback%' then
      raise notice '241: cache, budget, usage, refusals and switches behaved as declared, and were rolled back';
    elsif sqlerrm like '241:%' then
      raise;
    else
      raise exception '241: the probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- And the rollback really happened. Checked by what the probe wrote, so a
-- re-run on a database with real usage still passes.
do $$
begin
  if exists (select 1 from public.ai_answer_cache c where c.key = repeat('a1', 32))
     or exists (select 1 from public.ai_usage_daily u where u.answers_by_provider ? 'probe') then
    raise exception '241: the probe left usage or cache rows behind';
  end if;
  if exists (select 1 from public.feature_flags f
              where f.key in ('enableAiUnderstanding', 'enableAiSearchUnderstanding', 'enableAiDemandUnderstanding')
                and (f.rollout <> 'none' or f.enabled)) then
    raise exception '241: the probe left an AI switch on';
  end if;
end $$;
