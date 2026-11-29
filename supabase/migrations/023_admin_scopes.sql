-- ═══════════════════════════════════════════════════════════════════════
--  023 — Admin scopes, actually enforced (Sprint 6 Gap 2)
--
--  `admin_profiles.scopes` has existed since migration 002, with a default
--  of '{verification,disputes,payouts,safety,flags}'. **Nothing has ever
--  read it.** Every admin can do everything.
--
--  That is tolerable while the founder is the only admin. It stops being
--  tolerable the moment somebody is hired to clear the verification queue,
--  because that person can also release payouts, resolve disputes, close
--  recovery cases and toggle every feature flag. For a platform holding
--  government IDs and instructing a licensed aggregator to move money, an
--  unscoped admin role is the wrong default.
--
--  ⚠️  THIS MIGRATION CHANGES NOTHING FOR ANY EXISTING ADMIN.
--
--      Every current admin_profiles row is migrated to the full scope set,
--      and the column default becomes the full set. Narrowing is an
--      explicit, audited act. A migration that silently locked the only
--      admin out of half the product would be a worse bug than the one it
--      fixes.
--
--  Four scopes, chosen so the boundary is about CONSEQUENCE rather than
--  screen:
--
--    verification  mentor submissions, profile links
--    finance       payouts, refunds, disputes, chargebacks, recovery,
--                  reconciliation, tax
--    safety        reports, blocks, suspensions
--    platform      feature flags, verticals, admin grants
--
--  Disputes sit under `finance` deliberately: a dispute resolution decides
--  who keeps money. It is a financial act wearing a moderation hat.
-- ═══════════════════════════════════════════════════════════════════════

-- ── The canonical set ─────────────────────────────────────────────────
create table public.admin_scopes (
  scope       text primary key,
  label       text not null,
  description text not null,
  sort_order  int not null default 0
);

insert into public.admin_scopes (scope, label, description, sort_order) values
  ('verification', 'Verification',
   'Review mentor submissions and profile links. Sees identity documents.', 10),
  ('finance', 'Finance',
   'Release payouts, issue refunds, resolve disputes and chargebacks, run reconciliation.', 20),
  ('safety', 'Safety',
   'Resolve safety reports, manage blocks and suspensions.', 30),
  ('platform', 'Platform',
   'Feature flags, verticals, and granting the admin role itself.', 40)
on conflict (scope) do nothing;

comment on table public.admin_scopes is
  'The four scopes. A row here is the only valid value for admin_profiles.scopes - enforced by trigger, because Postgres cannot foreign-key the elements of an array.';

-- ── Migrate every existing admin to the full set ──────────────────────
--  The legacy default named five things (verification, disputes, payouts,
--  safety, flags) which map onto the four above. Rather than translate
--  each row, every existing admin gets everything — they had everything
--  yesterday, because nothing checked.
update public.admin_profiles
   set scopes = '{verification,finance,safety,platform}';

alter table public.admin_profiles
  alter column scopes set default '{verification,finance,safety,platform}';

-- ── Only real scopes may be stored ────────────────────────────────────
create or replace function public.enforce_known_scopes()
returns trigger
language plpgsql
as $$
declare
  v_bad text;
begin
  if new.scopes is null or array_length(new.scopes, 1) is null then
    raise exception 'VALIDATION_FAILED: an admin must hold at least one scope';
  end if;

  select s into v_bad
  from unnest(new.scopes) s
  where not exists (select 1 from public.admin_scopes a where a.scope = s)
  limit 1;

  if v_bad is not null then
    raise exception 'VALIDATION_FAILED: unknown admin scope %', v_bad;
  end if;

  return new;
end;
$$;

create trigger trg_known_scopes
  before insert or update on public.admin_profiles
  for each row execute function public.enforce_known_scopes();

alter table public.admin_scopes enable row level security;

create policy admin_scopes_read on public.admin_scopes
  for select using (public.is_admin());

-- ═══════════════════════════════════════════════════════════════════════
--  THE CHECK.
--
--  `is_admin()` stays exactly as it was and still means "holds the admin
--  role". `has_scope()` is the narrower question, and the two are
--  deliberately separate: a route that lists a queue can ask the first,
--  and the RPC that acts on it asks the second.
-- ═══════════════════════════════════════════════════════════════════════
/**
 * ⚠️  THE TWO-ARGUMENT OVERLOAD LIVED IN MIGRATION 112 AND IS CALLED FROM 029.
 *
 *     It is named `has_scope_arity_fix` there, so somebody hit the arity
 *     problem and fixed it FORWARD. On their database — where 029 had already
 *     run — that worked. On a fresh deploy the database died at 029 with
 *
 *         function public.has_scope(uuid, unknown) does not exist
 *
 *     83 migrations before the function was created, taking live delivery,
 *     phase G and everything downstream with it. Only a from-scratch run in
 *     dependency order exposes this, and that had never been done until the
 *     first real-Postgres run.
 *
 *     112 stays as it is: the same body under `create or replace`, so it
 *     becomes a harmless no-op rather than a contradiction.
 */
create or replace function public.has_scope(p_user_id uuid, p_scope text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.role_memberships
    where user_id = p_user_id and role = 'admin' and status = 'active'
  ) and exists (
    select 1 from public.admin_profiles
    where user_id = p_user_id and p_scope = any (scopes)
  );
$$;

create or replace function public.has_scope(p_scope text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_admin()
     and exists (
       select 1 from public.admin_profiles
       where user_id = auth.uid()
         and p_scope = any (scopes)
     );
$$;

comment on function public.has_scope(text) is
  'Admin AND scoped. Used inside the security-definer RPCs so the restriction holds at the database, not merely in a route handler somebody can forget to guard.';

-- Raises rather than returns, for the many call sites that only want to
-- assert. Keeps the error code identical everywhere.
create or replace function public.require_scope(p_scope text)
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if not public.has_scope(p_scope) then
    raise exception 'SCOPE_REQUIRED: this action needs the % scope', p_scope;
  end if;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  APPLY IT.
--
--  Each of these was `if not public.is_admin() then raise FORBIDDEN`.
--  Redefined in full rather than patched — forward-only, and the whole
--  body stays readable in one place.
--
--  Only the guard line changes in each. Everything below it is unchanged
--  from the migration that introduced it.
-- ═══════════════════════════════════════════════════════════════════════

-- ── finance: releasing money ──────────────────────────────────────────
create or replace function public.release_payout(
  p_order_id uuid,
  p_tranche  int default 1
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order    public.payment_orders%rowtype;
  v_session  public.sessions%rowtype;
  v_paid_out integer;
  v_available integer;
  v_id       uuid;
  v_held     boolean;
begin
  perform public.require_scope('finance');

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_order.status <> 'paid_held' then
    raise exception 'CONFLICT: only held funds can be released';
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;
  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED: nothing is released before delivery';
  end if;

  if exists (
    select 1 from public.session_disputes d
    where d.session_id = v_order.session_id
      and d.tranche = p_tranche
      and d.status in ('gathering','open')
  ) then
    raise exception 'DISPUTE_OPEN: this tranche is disputed';
  end if;

  if not exists (
    select 1 from public.payout_accounts
    where user_id = v_order.mentor_id and kyc_status = 'verified'
  ) then
    raise exception 'KYC_REQUIRED';
  end if;

  select payouts_held into v_held
  from public.payout_accounts where user_id = v_order.mentor_id;

  if coalesce(v_held, false) then
    raise exception 'PAYOUTS_HELD: an open recovery case is against this mentor';
  end if;

  select coalesce(sum(amount_paise), 0) into v_paid_out
  from public.payouts
  where order_id = v_order.id
    and status in ('pending','processing','paid','failed');

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
  values (v_order.mentor_id, v_order.session_id, v_order.id, v_available, p_tranche)
  returning id into v_id;

  update public.payment_orders
     set status = 'released', released_at = now()
   where id = p_order_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.released', 'payout', v_id::text,
     json_build_object('order_id', p_order_id, 'amount_paise', v_available,
                       'tranche', p_tranche)::jsonb);

  return json_build_object('payout_id', v_id, 'amount_paise', v_available);
end;
$$;

-- ── finance: deciding a dispute ───────────────────────────────────────
create or replace function public.resolve_dispute(
  p_dispute_id uuid,
  p_direction  text,
  p_reason     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_dispute public.session_disputes%rowtype;
  v_status  text;
  v_refunded integer := 0;
  v_order   record;
begin
  perform public.require_scope('finance');

  if p_direction not in ('mentor','learners') then
    raise exception 'VALIDATION_FAILED: direction must be mentor or learners';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: a resolution without a reason is not reviewable';
  end if;

  select * into v_dispute from public.session_disputes where id = p_dispute_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such dispute';
  end if;
  if v_dispute.status not in ('gathering','open') then
    raise exception 'CONFLICT: this dispute is already resolved';
  end if;

  -- Separation of duties survives scoping: a scoped finance admin who is
  -- also a party to the session still cannot decide it.
  if public.is_session_party(v_dispute.session_id) then
    raise exception 'SEPARATION_OF_DUTIES: you are a party to this session';
  end if;

  v_status := case when p_direction = 'mentor' then 'upheld_mentor' else 'upheld_learners' end;

  if p_direction = 'learners' then
    for v_order in
      select * from public.payment_orders
      where session_id = v_dispute.session_id
        and status in ('paid_held','partially_refunded')
      for update
    loop
      insert into public.refunds (order_id, amount_paise, reason, requested_by, reason_code)
      values (v_order.id,
              v_order.amount_paise - v_order.refunded_paise,
              'dispute upheld: ' || p_reason,
              v_uid,
              'non_delivery');
      v_refunded := v_refunded + (v_order.amount_paise - v_order.refunded_paise);
    end loop;

    update public.sessions
       set status = 'cancelled',
           cancelled_reason = 'dispute upheld for learners'
     where id = v_dispute.session_id
       and status not in ('cancelled','completed');
  end if;

  update public.session_disputes
     set status = v_status, resolved_by = v_uid,
         resolution = p_reason, resolved_at = now()
   where id = p_dispute_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'dispute.resolved', 'session_dispute', p_dispute_id::text, p_reason,
     json_build_object('direction', p_direction, 'tranche', v_dispute.tranche,
                       'refunded_paise', v_refunded)::jsonb);

  return json_build_object('dispute_id', p_dispute_id, 'status', v_status,
                           'refunded_paise', v_refunded);
end;
$$;

-- ── finance: recovery, chargebacks, reconciliation ────────────────────
create or replace function public.resolve_recovery_case(
  p_case_id uuid,
  p_outcome text,
  p_note    text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_case public.recovery_cases%rowtype;
  v_open int;
begin
  perform public.require_scope('finance');

  if p_outcome not in ('recovered','written_off','waived') then
    raise exception 'VALIDATION_FAILED: unknown recovery outcome';
  end if;
  if p_note is null or length(trim(p_note)) < 5 then
    raise exception 'REASON_REQUIRED';
  end if;

  select * into v_case from public.recovery_cases where id = p_case_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such recovery case';
  end if;
  if v_case.status <> 'open' then
    raise exception 'CONFLICT: this case is already closed';
  end if;

  update public.recovery_cases
     set status = p_outcome, note = p_note, resolved_by = v_uid,
         resolved_at = now(), exposure_paise = 0
   where id = p_case_id;

  select count(*) into v_open from public.recovery_cases
  where mentor_id = v_case.mentor_id and status = 'open';

  if v_open = 0 then
    update public.payout_accounts
       set payouts_held = false, hold_reason = null
     where user_id = v_case.mentor_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'recovery.' || p_outcome, 'recovery_case', p_case_id::text, p_note,
     json_build_object('mentor_id', v_case.mentor_id,
                       'amount_paise', v_case.amount_paise,
                       'payouts_unheld', v_open = 0)::jsonb);

  return json_build_object('case_id', p_case_id, 'status', p_outcome,
                           'payouts_unheld', v_open = 0);
end;
$$;

create or replace function public.submit_chargeback_evidence(p_chargeback_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_cb  public.chargebacks%rowtype;
begin
  perform public.require_scope('finance');

  select * into v_cb from public.chargebacks where id = p_chargeback_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such chargeback';
  end if;
  if v_cb.status <> 'received' then
    raise exception 'CONFLICT: evidence can only be submitted on a new chargeback';
  end if;

  update public.chargebacks
     set status = 'representing', evidence_submitted_at = now()
   where id = p_chargeback_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'admin', 'chargeback.represented', 'chargeback', p_chargeback_id::text,
     v_cb.evidence);

  return json_build_object('chargeback_id', p_chargeback_id, 'status', 'representing');
end;
$$;

create or replace function public.resolve_discrepancy(
  p_id         uuid,
  p_resolution text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_disc public.reconciliation_discrepancies%rowtype;
begin
  perform public.require_scope('finance');

  if p_resolution is null or length(trim(p_resolution)) < 10 then
    raise exception 'REASON_REQUIRED: say what you checked and what you did';
  end if;

  select * into v_disc from public.reconciliation_discrepancies where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such discrepancy';
  end if;
  if v_disc.status = 'resolved' then
    raise exception 'CONFLICT: already resolved';
  end if;

  update public.reconciliation_discrepancies
     set status = 'resolved', resolved_by = v_uid,
         resolution = p_resolution, resolved_at = now()
   where id = p_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'reconciliation.resolved', 'reconciliation_discrepancy',
     p_id::text, p_resolution,
     json_build_object('kind', v_disc.kind, 'order_id', v_disc.order_id,
                       'our_state', v_disc.our_state,
                       'their_state', v_disc.their_state)::jsonb);

  return json_build_object('id', p_id, 'status', 'resolved');
end;
$$;

-- ── finance: the admin-only dispute rate ──────────────────────────────
create or replace function public.mentor_dispute_rate(p_mentor_id uuid, p_last int default 10)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_total    int;
  v_disputed int;
begin
  perform public.require_scope('finance');

  with recent as (
    select id from public.sessions
    where mentor_id = p_mentor_id and status in ('completed','cancelled')
    order by coalesce(completed_at, updated_at) desc
    limit p_last
  )
  select count(*),
         count(*) filter (where exists (
           select 1 from public.session_disputes d where d.session_id = recent.id))
    into v_total, v_disputed
  from recent;

  return json_build_object('sessions', v_total, 'disputed', v_disputed,
                           'rate_bps', case when v_total = 0 then 0
                                            else (v_disputed * 10000) / v_total end);
end;
$$;

-- ── platform: the refund-policy override is a platform-level act ──────
create or replace function public.admin_set_policy_override(
  p_user_id uuid,
  p_tiers   text[],
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_bad text;
begin
  perform public.require_scope('platform');

  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: say why this mentor is being restricted';
  end if;
  if p_tiers is null or array_length(p_tiers, 1) is null then
    raise exception 'VALIDATION_FAILED: at least one tier must remain available';
  end if;

  select t into v_bad from unnest(p_tiers) t
  where t not in ('flexible','standard','strict') limit 1;
  if v_bad is not null then
    raise exception 'VALIDATION_FAILED: unknown tier %', v_bad;
  end if;

  insert into public.user_policy_overrides (user_id, allowed_tiers, granted_by, reason)
  values (p_user_id, p_tiers, v_uid, p_reason)
  on conflict (user_id) do update
    set allowed_tiers = excluded.allowed_tiers,
        granted_by = excluded.granted_by,
        reason = excluded.reason;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'refund_policy.override', 'profile', p_user_id::text, p_reason,
     json_build_object('allowed_tiers', p_tiers)::jsonb);

  return json_build_object('user_id', p_user_id, 'allowed_tiers', p_tiers);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANT AND REVOKE A SCOPE. `platform` scope required — the ability to
--  widen your own reach must itself be scoped, or the whole thing is
--  decorative.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.admin_set_scopes(
  p_user_id uuid,
  p_scopes  text[],
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old text[];
begin
  perform public.require_scope('platform');

  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED';
  end if;

  -- ⚠️  You cannot narrow yourself. Not paternalism: an admin who removes
  --     their own `platform` scope by accident can no longer grant it
  --     back, and if they are the only platform admin the deployment is
  --     bricked until someone edits the database by hand.
  if p_user_id = v_uid then
    raise exception 'CANNOT_SCOPE_SELF: ask another platform admin to change your scopes';
  end if;

  select scopes into v_old from public.admin_profiles where user_id = p_user_id;
  if v_old is null then
    raise exception 'NOT_FOUND: that user is not an admin';
  end if;

  -- The trigger validates the values; this only has to persist them.
  update public.admin_profiles set scopes = p_scopes where user_id = p_user_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'admin.scopes_changed', 'profile', p_user_id::text, p_reason,
     json_build_object('from', v_old, 'to', p_scopes)::jsonb);

  return json_build_object('user_id', p_user_id, 'scopes', p_scopes);
end;
$$;

-- ── What scopes does the caller hold? For the UI to hide what it must. ─
create or replace function public.my_scopes()
returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select scopes from public.admin_profiles where user_id = auth.uid()),
    '{}'::text[]
  );
$$;
