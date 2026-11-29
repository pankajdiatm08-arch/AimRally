-- ===========================================================================
--  THE OTHER HALF OF 205/206: A SIGNED-IN STRANGER, NOT AN ANONYMOUS ONE
-- ===========================================================================
--
-- 205 and 206 closed the ANONYMOUS door and both recorded the same follow-up,
-- in the same words: the helpers they spared still carry no in-body
-- authorization, so a signed-in person can ask them about a record that is
-- not theirs. This is that work.
--
-- ⚠️  MEASURED FIRST, AND THAT CHANGED THE ANSWER COMPLETELY.
--
--     `npm run probe:cross-tenant` calls each helper as a signed-in stranger
--     — `set local role authenticated` PLUS `request.jwt.claims`, because the
--     role alone makes you *a* caller and not a *particular* one, and without
--     the claim every auth.uid() reads NULL and the whole run is vacuous.
--
--     Seven returned another person's data. But the obvious remedy — add
--     `auth.uid() = p_user_id` to all of them — would have broken FIVE real
--     features, because these helpers are composed by OTHER functions:
--
--       mentor_reliability     <- get_public_mentor (the PUBLIC profile)
--       learner_activity_band  <- mentor_opportunity_feed
--       mentor_domain_evidence <- mentor_opportunity_feed, partner_demand_summary,
--                                 seasonal_spotlights_for_current_user,
--                                 send_partner_learning_invite
--       deletion_blockers      <- process_deletion_queue (a SWEEP: auth.uid() IS NULL)
--
--     A self-only check inside `deletion_blockers` would have made the
--     deletion sweep fail on every row. A check inside `mentor_reliability`
--     would have emptied the public mentor profile. Bulk-patching by
--     signature would have shipped five regressions to fix two leaks.
--
-- ⚠️  SO THE FIX HAS TWO SHAPES, AND WHICH ONE APPLIES IS A FACT ABOUT THE
--     CALLERS, NOT A STYLE CHOICE.
--
--     · A helper only ever reached THROUGH another function loses
--       `authenticated`. Verified on this project, both directions, before
--       relying on it: with EXECUTE revoked, a direct call as `authenticated`
--       raises "permission denied for function", and `get_public_mentor` —
--       a definer owned by postgres — still calls it successfully on that
--       same role's behalf. Nested calls run as the OWNER, so the internal
--       composition is untouched.
--
--     · A helper the APPLICATION calls directly with a user session keeps
--       `authenticated` and grows a relationship check in its body.
--
-- ⚠️  AND ONE OF THE SEVEN IS NOT A LEAK AT ALL. `credentials_of` composes
--     the PUBLIC mentor profile: `repositories/mentors.ts` calls it beside
--     `get_public_mentor` deliberately, with a comment explaining that
--     widening the projection is "the single riskiest edit in the mentor
--     path" and that two calls beat one rewrite. Restricting it would break
--     `/mentors/[id]`. It stays public, and this is the record of that being
--     a decision rather than an oversight.

-- ── Shape 1: internal composition only. Revoke `authenticated`. ───────────
do $$
declare
  fn text;
  sig text;
  internal_only text[] := array[
    -- reached only via get_public_mentor / replacement_candidates /
    -- evaluate_mentor_restriction / admin_restrict_mentor
    'mentor_reliability',
    -- reached only via mentor_opportunity_feed
    'learner_activity_band',
    -- reached only via the partner feeds and the invite path
    'mentor_domain_evidence'
  ];
begin
  foreach fn in array internal_only loop
    for sig in
      select format('%I(%s)', p.proname, pg_get_function_identity_arguments(p.oid))
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = fn
    loop
      execute format('revoke all on function public.%s from public', sig);
      execute format('revoke all on function public.%s from anon', sig);
      execute format('revoke all on function public.%s from authenticated', sig);
      execute format('grant execute on function public.%s to service_role', sig);
    end loop;
  end loop;
end $$;

-- ── Shape 2: the application calls these directly. Check in the body. ─────

/**
 * `deletion_blockers` returns a person's HELD PAYMENT AMOUNTS with session
 * titles, their pending payout amounts, their open recovery cases, the
 * classes they are due to teach and their unresolved disputes. A stranger
 * could read all of it by passing somebody else's id.
 *
 * ⚠️  `auth.uid() is null` IS LOAD-BEARING, NOT LAZY. `process_deletion_queue`
 *     calls this from a sweep that runs as the service role with no session,
 *     and `request_deletion` calls it too. A bare self-only check would make
 *     account deletion stop working entirely — silently, since the sweep
 *     swallows per-row failures.
 *
 * Both application callers already pass the signed-in user's own id
 * (`/api/me/deletion` and `/settings/privacy` both use `identity.userId`),
 * so the self rule costs the product nothing.
 */
create or replace function public.deletion_blockers(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_blockers json;
  v_earliest date;
  v_uid uuid := auth.uid();
begin
  if v_uid is not null
     and v_uid <> p_user_id
     and not public.has_scope('support')
     and not public.is_admin() then
    raise exception 'FORBIDDEN: deletion blockers belong to the person being deleted';
  end if;

  select coalesce(json_agg(b order by b->>'kind'), '[]'::json), max((b->>'until')::date)
    into v_blockers, v_earliest
  from (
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

    select json_build_object(
             'kind', 'pending_payout',
             'detail', format('A payout of ₹%s has not reached you yet',
                              to_char(p.amount_paise / 100.0, 'FM999999990.00')),
             'until', current_date + 14
           )
      from public.payouts p
     where p.mentor_id = p_user_id and p.status in ('pending','processing','failed')

    union all

    select json_build_object(
             'kind', 'recovery_case',
             'detail', 'A payment reversal is being resolved',
             'until', current_date + 30
           )
      from public.recovery_cases c
     where c.mentor_id = p_user_id and c.status = 'open'

    union all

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
 * `seat_paid_by` answers "has this person's seat been paid for, and by whom"
 * — including the PAYER'S FULL NAME. A stranger could walk (session, person)
 * pairs and map who funds whom.
 *
 * ⚠️  NOT A SELF-ONLY CHECK, AND THAT IS THE WHOLE DIFFICULTY.
 *     `/sessions/[id]/seats` calls this for OTHER members —
 *     `seatFunding(id, m.userId)` — so that a group organiser sees which
 *     invited people are already covered and does not pay twice. Self-only
 *     would break exactly the feature the function exists for.
 *
 *     The rule is therefore RELATIONSHIP TO THE SESSION: you may ask if you
 *     are the person, the payer, the partner running it, or somebody already
 *     attached to it as a participant or a named beneficiary. A stranger with
 *     no connection to the session may not.
 */
create or replace function public.seat_paid_by(p_session_id uuid, p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order public.payment_orders%rowtype;
  v_name  text;
  v_uid   uuid := auth.uid();
begin
  if v_uid is not null and v_uid <> p_user_id then
    if not (
      exists (select 1 from public.sessions s
               where s.id = p_session_id and s.mentor_id = v_uid)
      or exists (select 1 from public.session_participants sp
                  where sp.session_id = p_session_id and sp.user_id = v_uid)
      or exists (select 1 from public.payment_orders o
                  where o.session_id = p_session_id
                    and (o.payer_user_id = v_uid or o.learner_id = v_uid))
      or exists (select 1 from public.payment_orders o
                  join public.order_beneficiaries b on b.order_id = o.id
                 where o.session_id = p_session_id and b.user_id = v_uid)
      or public.is_admin()
    ) then
      raise exception 'FORBIDDEN: you are not part of this class';
    end if;
  end if;

  select o.* into v_order
  from public.payment_orders o
  join public.order_beneficiaries b on b.order_id = o.id
  where o.session_id = p_session_id and b.user_id = p_user_id
    and o.status not in ('failed','cancelled')
  limit 1;

  if v_order.id is null then
    return json_build_object('paid', false);
  end if;

  if v_order.payer_user_id = p_user_id then
    return json_build_object('paid', true, 'paid_by_self', true);
  end if;

  select full_name into v_name from public.profiles where id = v_order.payer_user_id;
  return json_build_object('paid', true, 'paid_by_self', false,
                           'payer_name', coalesce(v_name, 'someone else'));
end;
$$;

/*
 * ⚠️  CALL THEM, because `create function` proves nothing about a body — 207
 *     applied cleanly and could never run, and that was the sixth time in
 *     this repository. A failure here aborts the migration instead of
 *     shipping.
 */
do $$
begin
  perform public.deletion_blockers('00000000-0000-0000-0000-000000000000'::uuid);
  perform public.seat_paid_by('00000000-0000-0000-0000-000000000000'::uuid,
                              '00000000-0000-0000-0000-000000000000'::uuid);
exception when others then
  raise exception '209 shipped an uncallable function: % (%)', sqlerrm, sqlstate;
end $$;

-- ⚠️  ACCEPTED AND WRITTEN DOWN, so "we never looked" and "we looked and it
--     is fine" stay distinguishable:
--
--       · `credentials_of` stays public — it composes the public mentor
--         profile by design. See the header.
--       · `refund_breakdown` stays callable by any signed-in user. It is fee
--         ARITHMETIC over an order id — "if X were refunded, the split would
--         be Y" — and reveals no name, amount paid or personal detail. The
--         cohort refund path calls it with a user session, so gating it has a
--         real cost and no matching benefit.
--       · The cohort helpers (`cohort_space_notes`, `cohort_space_posts`,
--         `cohort_session_list`, `cohort_refundable_orders`) were PROBED and
--         already return nothing to a stranger. They needed no change, which
--         is the other thing measuring first buys you.
