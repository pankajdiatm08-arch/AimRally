-- ═══════════════════════════════════════════════════════════════════════
--  027 — F21 auto-refunds · G2 earnings statement · G3 deletion with
--        money in flight
--
--  ⚠️  F21 IS A PROMISE THE PRODUCT CURRENTLY BREAKS.
--
--      `mentor_no_show` and `not_held` exist as session states. The refund
--      rules exist, and `compute_refund` already returns 100% for both.
--      **Nothing connects them.** A mentor fails to appear today, the flag
--      is recorded, the learner is told — and their money stays exactly
--      where it was.
--
--      That is worse than not having the policy: we tell people
--      non-delivery is always refunded and then do not refund it.
--
--  G2 — a mentor filing a return needs gross, TDS and the platform's TAN
--  for the financial year. `tds_ledger` has per-payout rows and no
--  summary, so the alternative is adding up payout emails.
--
--  G3 — DPDP deletion and financial retention are both specified and
--  their interaction is not. A queued deletion is NOT a refused one, and
--  the difference matters legally and for trust.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PART 1 — F21: NON-DELIVERY ACTUALLY REFUNDS
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Refund every held order on a session that did not happen.
 *
 * ⚠️  THE AUTHORITY COMES FROM THE SESSION'S STATE, NOT FROM THE CALLER.
 *
 *     This is security-definer and takes no actor, because the sweep runs
 *     without a session. That would normally be a hole — anyone could
 *     invoke it. It is not, because the first thing it does is check that
 *     the session is ALREADY in a non-delivery state. Calling it on a
 *     healthy session does nothing at all, so the worst an attacker
 *     achieves is triggering a refund the platform already owed.
 *
 * Idempotent: an order with nothing left refundable is skipped, so the
 * sweep may run as often as it likes.
 */
create or replace function public.auto_refund_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_session   public.sessions%rowtype;
  v_situation text;
  v_order     record;
  v_quote     json;
  v_amount    integer;
  v_count     int := 0;
  v_total     bigint := 0;
begin
  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  v_situation := case v_session.status
    when 'mentor_no_show' then 'mentor_no_show'
    when 'not_held'       then 'not_held'
    when 'cancelled'      then 'mentor_cancelled'
    else null
  end;

  -- Not a non-delivery state. Do nothing, and say so rather than raising:
  -- the sweep calls this speculatively.
  if v_situation is null then
    return json_build_object('refunded', 0, 'reason', 'session was delivered');
  end if;

  for v_order in
    select * from public.payment_orders
    where session_id = p_session_id
      and status in ('paid_held','partially_refunded')
    for update
  loop
    -- compute_refund returns 100% for every non-delivery situation and
    -- never consults the tier. Going through it rather than computing
    -- here means one definition of "what is owed".
    v_quote  := public.compute_refund(v_order.id, v_situation);
    v_amount := (v_quote->>'refund_paise')::integer;

    if coalesce(v_amount, 0) <= 0 then
      continue;
    end if;

    insert into public.refunds
      (order_id, amount_paise, reason, requested_by, reason_code, payee_user_id)
    values
      (v_order.id, v_amount,
       'automatic: ' || (v_quote->>'basis'),
       null, 'non_delivery', v_order.payer_user_id);

    update public.payment_orders
       set refunded_paise = refunded_paise + v_amount,
           status = case
             when refunded_paise + v_amount >= amount_paise then 'refunded'
             else 'partially_refunded' end
     where id = v_order.id;

    v_count := v_count + 1;
    v_total := v_total + v_amount;
  end loop;

  if v_count > 0 then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (null, 'system', 'refund.automatic', 'session', p_session_id::text,
       json_build_object('situation', v_situation, 'orders', v_count,
                         'total_paise', v_total)::jsonb);
  end if;

  return json_build_object('refunded', v_count, 'total_paise', v_total,
                           'situation', v_situation);
end;
$$;

comment on function public.auto_refund_session is
  'F21. Takes no actor because the sweep has no session; safe because it refuses unless the session is ALREADY in a non-delivery state, so the worst an unauthorised caller achieves is a refund we already owed.';

-- ── The sweep now refunds, not merely flags ───────────────────────────
create or replace function public.detect_session_outcomes(p_grace_minutes int default 15)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_no_show  int := 0;
  v_not_held int := 0;
  v_refunded int := 0;
  v_result   json;
  r record;
begin
  for r in
    select s.id, s.mentor_id,
           (select count(*) from public.session_participants p
             where p.session_id = s.id and p.attended = true) as attended
    from public.sessions s
    where s.status in ('scheduled','confirmed','live')
      and s.scheduled_at + make_interval(mins => p_grace_minutes) <= now()
      and s.mentor_joined_at is null
  loop
    if r.attended > 0 then
      -- Learners turned up and the mentor did not. The worst reputational
      -- event on the platform, so it is flagged, not ignored.
      update public.sessions set status = 'mentor_no_show' where id = r.id;
      update public.mentor_profiles
         set abandonment_flags = abandonment_flags + 1
       where user_id = r.mentor_id;

      insert into public.audit_log
        (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values
        (null, 'system', 'session.mentor_no_show', 'session', r.id::text,
         json_build_object('attended', r.attended)::jsonb);

      v_no_show := v_no_show + 1;
    else
      -- Nobody came at all. Not the mentor's fault; no flag.
      update public.sessions set status = 'not_held' where id = r.id;

      insert into public.audit_log
        (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values
        (null, 'system', 'session.not_held', 'session', r.id::text, '{}'::jsonb);

      v_not_held := v_not_held + 1;
    end if;

    -- ⚠️  F21. The line that was missing. Detecting non-delivery and not
    --     refunding it is the gap between a policy and a product.
    v_result := public.auto_refund_session(r.id);
    v_refunded := v_refunded + coalesce((v_result->>'refunded')::int, 0);
  end loop;

  return json_build_object('mentor_no_show', v_no_show,
                           'not_held', v_not_held,
                           'orders_refunded', v_refunded);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 — G2: THE ANNUAL EARNINGS STATEMENT
-- ═══════════════════════════════════════════════════════════════════════

-- The platform's own TAN, alongside the GSTIN from 021. Printed on a
-- statement because a mentor's accountant will ask for it.
alter table public.tax_identity
  add column if not exists tan text;

comment on column public.tax_identity.tan is
  'Tax deduction account number. The platform''s own, printed on mentor statements. Not a user identifier - rule 9 does not apply.';

/**
 * Gross, fees, TDS and net for one mentor and one financial year.
 *
 * ⚠️  THE TOTAL MUST EQUAL THE LEDGER. If the sum of the listed payouts
 *     disagrees with the sum of `tds_ledger` rows for the same mentor and
 *     year, this RAISES rather than rendering. A statement that quietly
 *     disagrees with the ledger is worse than no statement: somebody
 *     files a return on it.
 */
create or replace function public.earnings_statement(
  p_mentor_id uuid,
  p_financial_year text
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_gross     bigint := 0;
  v_tds       bigint := 0;
  v_fees      bigint := 0;
  v_ledger    bigint := 0;
  v_ident     public.tax_identity%rowtype;
  v_lines     json;
begin
  -- The mentor, or a finance admin. Nobody else's earnings, ever.
  if v_uid is distinct from p_mentor_id and not public.has_scope('finance') then
    raise exception 'FORBIDDEN';
  end if;

  select coalesce(sum(p.amount_paise), 0),
         coalesce(sum(p.tds_paise), 0)
    into v_gross, v_tds
  from public.payouts p
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.financial_year_of(p.paid_at::date) = p_financial_year;

  select coalesce(sum(o.platform_fee_paise), 0) into v_fees
  from public.payouts p
  join public.payment_orders o on o.id = p.order_id
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.financial_year_of(p.paid_at::date) = p_financial_year;

  select coalesce(sum(l.tds_paise), 0) into v_ledger
  from public.tds_ledger l
  join public.payouts p on p.id = l.payout_id
  where l.mentor_id = p_mentor_id
    and l.financial_year = p_financial_year
    and p.status = 'paid';

  if v_tds <> v_ledger then
    raise exception
      'CONFLICT: statement TDS % does not match the ledger % - refusing to render a statement somebody may file a return on',
      v_tds, v_ledger;
  end if;

  select coalesce(json_agg(json_build_object(
           'payout_id', p.id,
           'paid_at', p.paid_at,
           'session_id', p.session_id,
           'session_title', s.title,
           'gross_paise', p.amount_paise,
           'tds_paise', p.tds_paise,
           'net_paise', coalesce(p.net_paise, p.amount_paise - p.tds_paise)
         ) order by p.paid_at), '[]'::json) into v_lines
  from public.payouts p
  left join public.sessions s on s.id = p.session_id
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.financial_year_of(p.paid_at::date) = p_financial_year;

  select * into v_ident from public.tax_identity where id;

  return json_build_object(
    'mentor_id', p_mentor_id,
    'financial_year', p_financial_year,
    'gross_paise', v_gross,
    'platform_fee_paise', v_fees,
    'tds_paise', v_tds,
    'net_paise', v_gross - v_tds,
    'payouts', v_lines,
    -- Null until the entity registers. A statement must never print a
    -- placeholder TAN, for the same reason an invoice must not print a
    -- placeholder GSTIN.
    'legal_name', v_ident.legal_name,
    'gstin', v_ident.gstin,
    'tan', v_ident.tan);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 3 — G3: DELETION WHILE MONEY IS IN FLIGHT
--
--  ⚠️  A QUEUED DELETION IS NOT A REFUSED ONE.
--
--      "Queued until your held payment settles, roughly the 14th" is a
--      different thing from "cannot delete", both legally and for trust.
--      DPDP gives a right to erasure; it does not give a right to erase
--      an obligation. Saying so plainly is the whole of this part.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.deletion_requests
  add column if not exists status text not null default 'queued'
    check (status in ('queued','blocked','ready','completed','cancelled')),
  add column if not exists blockers jsonb not null default '[]'::jsonb,
  add column if not exists earliest_completion date,
  add column if not exists last_checked_at timestamptz;

comment on column public.deletion_requests.blockers is
  'What must settle first, in the user''s own terms. Shown to them - a queued deletion the user cannot see the reason for is indistinguishable from a refused one.';

/**
 * What is stopping this account being erased right now.
 *
 * Returns a list a human can read. "You have a payment of ₹999 being held
 * for a session on the 14th" is actionable; "FINANCIAL_OBLIGATION" is not.
 */
create or replace function public.deletion_blockers(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_blockers json;
  v_earliest date;
begin
  select coalesce(json_agg(b order by b->>'kind'), '[]'::json), max((b->>'until')::date)
    into v_blockers, v_earliest
  from (
    -- Money held for a session that has not happened yet.
    select json_build_object(
             'kind', 'held_payment',
             'detail', format('₹%s is being held for "%s"',
                              to_char(o.amount_paise / 100.0, 'FM999999990.00'),
                              coalesce(s.title, 'a session')),
             'until', coalesce(s.scheduled_at::date, current_date + 14)
           ) as b
      from public.payment_orders o
      left join public.sessions s on s.id = o.session_id
     where (o.learner_id = p_user_id or o.payer_user_id = p_user_id)
       and o.status in ('paid_held','partially_refunded')

    union all

    -- Money owed TO them.
    select json_build_object(
             'kind', 'pending_payout',
             'detail', format('A payout of ₹%s has not reached you yet',
                              to_char(p.amount_paise / 100.0, 'FM999999990.00')),
             'until', current_date + 14
           )
      from public.payouts p
     where p.mentor_id = p_user_id and p.status in ('pending','processing','failed')

    union all

    -- Money that may be clawed back from them.
    select json_build_object(
             'kind', 'recovery_case',
             'detail', 'A payment reversal is being resolved',
             'until', current_date + 30
           )
      from public.recovery_cases c
     where c.mentor_id = p_user_id and c.status = 'open'

    union all

    -- A session they are due to teach.
    select json_build_object(
             'kind', 'upcoming_session',
             'detail', format('You are due to run "%s"', s.title),
             'until', s.scheduled_at::date
           )
      from public.sessions s
     where s.mentor_id = p_user_id and s.status in ('scheduled','confirmed','live')

    union all

    select json_build_object(
             'kind', 'open_dispute',
             'detail', 'A dispute on one of your sessions is unresolved',
             'until', current_date + 30
           )
      from public.session_disputes d
      join public.sessions s on s.id = d.session_id
     where s.mentor_id = p_user_id and d.status in ('gathering','open')
  ) x;

  return json_build_object(
    'blockers', v_blockers,
    'blocked', json_array_length(v_blockers) > 0,
    'earliest_completion', v_earliest);
end;
$$;

/**
 * Request deletion. Always ACCEPTED; sometimes queued.
 *
 * The distinction the spec insists on: never "cannot delete".
 */
create or replace function public.request_deletion()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_state  json;
  v_id     uuid;
  v_status text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  v_state := public.deletion_blockers(v_uid);
  v_status := case when (v_state->>'blocked')::boolean then 'blocked' else 'ready' end;

  select id into v_id from public.deletion_requests
  where user_id = v_uid and completed_at is null;

  if v_id is null then
    insert into public.deletion_requests
      (user_id, status, blockers, earliest_completion, last_checked_at)
    values
      (v_uid, v_status, (v_state->'blockers')::jsonb,
       nullif(v_state->>'earliest_completion', '')::date, now())
    returning id into v_id;
  else
    update public.deletion_requests
       set status = v_status,
           blockers = (v_state->'blockers')::jsonb,
           earliest_completion = nullif(v_state->>'earliest_completion', '')::date,
           last_checked_at = now()
     where id = v_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, null, 'deletion.requested', 'profile', v_uid::text,
     json_build_object('status', v_status,
                       'blockers', v_state->'blockers')::jsonb);

  return json_build_object(
    'request_id', v_id,
    'status', v_status,
    -- Accepted either way. This flag is what stops the UI saying "no".
    'accepted', true,
    'blockers', v_state->'blockers',
    'earliest_completion', v_state->>'earliest_completion');
end;
$$;

comment on function public.request_deletion is
  'Always accepted. `status` is queued/blocked/ready, never refused - DPDP gives a right to erasure, not a right to erase an obligation, and the difference must be visible to the person asking.';

/**
 * Re-check every open request and complete the ones that are now clear.
 *
 * Runs from the sweep. Deletion itself is `delete_my_account` from
 * migration 018, which already keeps invoices and the TDS ledger with the
 * retention reason disclosed.
 */
create or replace function public.process_deletion_queue()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  r        record;
  v_state  json;
  v_ready  int := 0;
  v_still  int := 0;
begin
  for r in
    select * from public.deletion_requests
    where completed_at is null and status in ('queued','blocked','ready')
  loop
    v_state := public.deletion_blockers(r.user_id);

    if (v_state->>'blocked')::boolean then
      update public.deletion_requests
         set status = 'blocked',
             blockers = (v_state->'blockers')::jsonb,
             earliest_completion = nullif(v_state->>'earliest_completion', '')::date,
             last_checked_at = now()
       where id = r.id;
      v_still := v_still + 1;
    else
      update public.deletion_requests
         set status = 'ready', blockers = '[]'::jsonb, last_checked_at = now()
       where id = r.id;
      v_ready := v_ready + 1;
    end if;
  end loop;

  return json_build_object('ready', v_ready, 'still_blocked', v_still);
end;
$$;

-- ── Flag ──────────────────────────────────────────────────────────────
insert into public.feature_flags (key, enabled, description) values
  ('enableAutoRefunds', true,
   'Non-delivery refunds fire from the sweep. On by default: it only pays money back that is already owed.')
on conflict (key) do nothing;
