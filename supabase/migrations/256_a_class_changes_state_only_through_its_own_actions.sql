-- ═══════════════════════════════════════════════════════════════════════
-- 256 · A CLASS CHANGES STATE ONLY THROUGH ITS OWN ACTIONS, NEVER BY A
--       PARTNER WRITING THE ROW
-- ═══════════════════════════════════════════════════════════════════════
--
-- `sessions_owner_update` (014:296) is `for update using (mentor_id =
-- auth.uid() or is_admin())` over EVERY column, and Supabase grants UPDATE
-- on public tables to `authenticated` by default. So a partner holding their
-- own app key could PATCH /rest/v1/sessions and:
--
--   · set `status` scheduled -> live -> completed at any time. The transition
--     trigger (015:100) checks the ORDER of states, never the clock, so this
--     skipped `complete_session`'s SESSION_NOT_STARTED (015:505) — and
--     'completed' is the gate every payout path checks (040, 127, 255);
--   · move `scheduled_at` into the past without `reschedule_session` (015),
--     which is what 255's TOO_EARLY and CLASS_NOT_OVER measure against;
--   · set `mentor_joined_at`, the column `detect_session_outcomes` (015:431)
--     reads to tell delivery from a no-show — writing it hides a no-show;
--   · shorten `duration_minutes`, which moves `session_ends_at` (186), the
--     full-duration check in `payout_eligibility` (213) and the attendance
--     threshold in `close_live_room` (047);
--   · clear `flagged_for_review_at` (030), un-cancel nothing but rewrite
--     `cancelled_*`, reset `reschedule_count` past its cap of 2, and change
--     `price_paise` or `visibility` past the rules in 144 and 148.
--
-- ── WHAT THE APPLICATION ACTUALLY WRITES DIRECTLY ──────────────────────
--
-- Measured by grep over src/lib/db/repositories and src/lib/db/mock:
--   · INSERT  `sessionsRepo.create` (sessions.ts:474) — status 'scheduled',
--             none of the state columns below. Still allowed.
--   · UPDATE  `sessionsRepo.setStatus` (sessions.ts:557) — has NO caller
--             anywhere in src/. It is the one path this refuses; it was
--             already a way around the RPCs.
--   · Nothing else. Rescheduling is `reschedule_session` (015:222), cancel
--             is `cancel_session` (132:111), going live is `open_live_room`
--             (084) / `mark_mentor_joined` (015:402), completing is
--             `complete_session` (015:509), title/price/track are 144's RPCs,
--             visibility is `set_session_visibility` (148). All are SECURITY
--             DEFINER, so inside them `current_user` is the function owner,
--             not `authenticated`, and this trigger lets them through.
--
-- ── WHY A TRIGGER, NOT COLUMN GRANTS ───────────────────────────────────
--
-- A policy cannot do it: USING sees the old row and WITH CHECK the new one,
-- and neither can say "this column did not change". Column-level privileges
-- could, but on Supabase they are a trap (the 225 lesson): `authenticated`
-- holds TABLE-level UPDATE through default privileges, and a table-level
-- grant overrides a column-level revoke — so the fix would have to revoke
-- UPDATE on the whole table from anon and authenticated and re-grant a
-- column list, by hand, forever, for every column a later migration adds.
-- And it would be invisible locally: the PGlite harness re-grants
-- `select, insert, update, delete on all tables` to `authenticated` after the
-- migrations (pglite/instance.ts:182), so no test could ever see it work.
-- A trigger behaves identically on Supabase, PGlite and the fresh chain.
--
-- ⚠️  THE TRIGGER FUNCTION MUST NOT BE SECURITY DEFINER. It reads
--     `current_user`; as a definer it would always see its owner and let
--     everything through. Asserted in the proof below.
--
-- `service_role` (backend code) and the owner (definer RPCs, migrations,
-- seed loaders) are not refused. Seed loaders also run with
-- `session_replication_role = replica`, which does not fire it at all.
-- No audit row for a refusal: nothing changed.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. The protected columns, in one place ─────────────────────────────
create or replace function public.session_protected_columns()
returns text[]
language sql immutable
set search_path = public
as $$
  select array[
    -- the state machine and its clock
    'status', 'scheduled_at', 'duration_minutes',
    -- delivery evidence and outcomes
    'mentor_joined_at', 'completed_at',
    'cancelled_at', 'cancelled_by', 'cancelled_reason',
    'no_show_contest', 'no_show_contested_at',
    'withdrawn_at', 'withdrawn_reason',
    'flagged_for_review_at', 'flagged_reason',
    'reschedule_count',
    -- who is owed and what is charged
    'mentor_id', 'price_paise',
    -- who may see it (148's RPC holds the narrowing rule)
    'visibility'
  ]::text[];
$$;

comment on function public.session_protected_columns() is
  '256: columns of sessions that only security-definer RPCs (and the service role) may change. A direct client write that changes one is refused.';

-- ── 2. Pure checks, so the proof can exercise them without a fixture ───
create or replace function public.session_protected_changes(p_old jsonb, p_new jsonb)
returns text[]
language sql immutable
set search_path = public
as $$
  select coalesce(array_agg(c order by c), '{}'::text[])
    from unnest(public.session_protected_columns()) as c
   where (p_old -> c) is distinct from (p_new -> c);
$$;

-- A NEW row from a client may only be a plan: scheduled, never moved, with
-- no outcome recorded. Everything else is a definer RPC's job.
create or replace function public.session_insert_protected(p_new jsonb)
returns text[]
language sql immutable
set search_path = public
as $$
  select coalesce(array_agg(x.c order by x.c), '{}'::text[])
    from (
      select 'status'::text as c
       where coalesce(p_new ->> 'status', 'scheduled') <> 'scheduled'
      union all
      select 'reschedule_count'
       where coalesce(p_new ->> 'reschedule_count', '0') <> '0'
      union all
      select o.c
        from unnest(array[
               'mentor_joined_at', 'completed_at',
               'cancelled_at', 'cancelled_by', 'cancelled_reason',
               'no_show_contest', 'no_show_contested_at',
               'withdrawn_at', 'withdrawn_reason',
               'flagged_for_review_at', 'flagged_reason'
             ]::text[]) as o(c)
       where coalesce(jsonb_typeof(p_new -> o.c), 'null') <> 'null'
    ) as x;
$$;

-- ⚠️  NOT SECURITY DEFINER, deliberately: `current_user` must be the caller.
create or replace function public.is_direct_client_write()
returns boolean
language sql stable
set search_path = public
as $$
  select current_user::text in ('authenticated', 'anon');
$$;

comment on function public.is_direct_client_write() is
  '256: true when the statement was issued by a client role through PostgREST, false inside a security-definer function, for the service role, and for the owner.';

-- ── 3. The trigger ──────────────────────────────────────────────────────
-- ⚠️  NOT SECURITY DEFINER. See the header.
create or replace function public.refuse_direct_session_state_writes()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cols text[];
begin
  if not public.is_direct_client_write() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_cols := public.session_insert_protected(to_jsonb(new));
  else
    v_cols := public.session_protected_changes(to_jsonb(old), to_jsonb(new));
  end if;

  if coalesce(array_length(v_cols, 1), 0) > 0 then
    raise exception 'SESSION_FIELD_PROTECTED: % can only be changed through the class''s own actions (reschedule, cancel, open the room, complete), not by writing the row',
      array_to_string(v_cols, ', ');
  end if;

  return new;
end;
$$;

-- `trg_a_…` so it sorts, and therefore fires, before every other BEFORE
-- trigger on sessions (Postgres fires them by name): a refusal here names
-- the real reason instead of whichever trigger happened to object first.
drop trigger if exists trg_a_session_state_is_rpc_only on public.sessions;
create trigger trg_a_session_state_is_rpc_only
  before insert or update on public.sessions
  for each row execute function public.refuse_direct_session_state_writes();

-- ── 4. Proof, inside the migration ──────────────────────────────────────
do $$
declare
  v_cols  text[];
  v_proc  record;
  v_as    boolean;
begin
  -- Changes, by column.
  v_cols := public.session_protected_changes(
    '{"status":"scheduled","title":"A"}'::jsonb, '{"status":"live","title":"A"}'::jsonb);
  if v_cols is distinct from array['status']::text[] then
    raise exception '256: a status change was not caught (%)', v_cols;
  end if;
  v_cols := public.session_protected_changes(
    '{"status":"scheduled","title":"A"}'::jsonb, '{"status":"scheduled","title":"B"}'::jsonb);
  if v_cols is distinct from '{}'::text[] then
    raise exception '256: a title change was refused (%)', v_cols;
  end if;
  v_cols := public.session_protected_changes(
    '{"scheduled_at":"2026-10-11T01:00:00+00:00","mentor_joined_at":null,"price_paise":9900}'::jsonb,
    '{"scheduled_at":"2026-10-01T01:00:00+00:00","mentor_joined_at":"2026-10-01T01:00:00+00:00","price_paise":9900}'::jsonb);
  if v_cols is distinct from array['mentor_joined_at', 'scheduled_at']::text[] then
    raise exception '256: a clock and evidence rewrite was not caught (%)', v_cols;
  end if;
  v_cols := public.session_protected_changes(
    '{"price_paise":9900,"mentor_id":"00000000-0000-0000-0000-000000000001"}'::jsonb,
    '{"price_paise":100,"mentor_id":"00000000-0000-0000-0000-000000000002"}'::jsonb);
  if v_cols is distinct from array['mentor_id', 'price_paise']::text[] then
    raise exception '256: a money change was not caught (%)', v_cols;
  end if;

  -- Inserts.
  if public.session_insert_protected('{"status":"scheduled","reschedule_count":0,"mentor_joined_at":null}'::jsonb)
       is distinct from '{}'::text[]
     or public.session_insert_protected('{"title":"no status given"}'::jsonb) is distinct from '{}'::text[] then
    raise exception '256: an ordinary new class was refused';
  end if;
  if public.session_insert_protected('{"status":"completed"}'::jsonb) is distinct from array['status']::text[]
     or public.session_insert_protected('{"status":"scheduled","completed_at":"2026-10-01T00:00:00+00:00","reschedule_count":3}'::jsonb)
          is distinct from array['completed_at', 'reschedule_count']::text[] then
    raise exception '256: a new class arriving with an outcome was not caught';
  end if;

  -- The migration role is not a client.
  if public.is_direct_client_write() then
    raise exception '256: the migration role reads as a client';
  end if;

  -- …and a client is. SET ROLE needs membership of `authenticated`, which
  -- the fresh chain's superuser and Supabase's `postgres` both hold; if a
  -- platform ever withholds it, say so rather than fail the deploy.
  begin
    set local role authenticated;
    v_as := public.is_direct_client_write();
    reset role;
    if v_as is not true then
      raise exception '256: a client role does not read as a client';
    end if;
  exception
    when insufficient_privilege then
      raise notice '256: SKIPPED proof that `authenticated` reads as a client — this role cannot SET ROLE authenticated';
  end;

  -- The trigger exists, is enabled, fires first, and is NOT a definer.
  select p.prosecdef, t.tgenabled into v_proc
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where t.tgrelid = 'public.sessions'::regclass
     and t.tgname = 'trg_a_session_state_is_rpc_only';
  if not found then raise exception '256: the trigger is missing'; end if;
  if v_proc.tgenabled = 'D' then raise exception '256: the trigger is disabled'; end if;
  if v_proc.prosecdef then
    raise exception '256: the trigger function is SECURITY DEFINER, so it would always see its owner and refuse nothing';
  end if;
  if exists (select 1 from pg_proc
              where pronamespace = 'public'::regnamespace
                and proname = 'is_direct_client_write' and prosecdef) then
    raise exception '256: is_direct_client_write is SECURITY DEFINER';
  end if;
end $$;
