-- ═══════════════════════════════════════════════════════════════════════════
--  180 — Undo 175. Restore migration 134's `create_payment_order` and add
--        ONLY the one field it was actually missing.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  175 FIXED A REAL BUG AND SILENTLY DELETED SIX BEHAVIOURS DOING IT.
--
--     019's insert never set `payer_user_id`, which 024 added as NOT NULL, so
--     every new order raised `23502` and checkout answered 500. That was
--     real. But 175 was written by taking **019's** body — the oldest of the
--     four definitions — and adding the missing field, rather than taking
--     **134's**, which was the one actually in force. `create or replace`
--     does not merge; the last definition wins entirely. So repairing one
--     column reverted three migrations of money logic:
--
--       1. Paid late joining during an authorised `live` join window (119).
--          Measured after 175: `POST /api/payments/checkout` on a live class
--          answered `409 SESSION_CLOSED`.
--       2. The frozen milestone quote from `chapter_join_requests` (119).
--          Orders charged the FULL `sessions.price_paise` instead of the
--          remaining-content amount the learner was quoted and shown.
--       3. `order_chapters` rows (119) — so nothing recorded WHICH chapters
--          an order paid for, which is what tranche refunds reason over.
--       4. The `chapter_join_requests.order_id` back-link (119).
--       5. The configurable commission rule (134). This is the expensive one:
--          `payments.ts` calls the RPC with `p_session_id` ALONE, so
--          `p_platform_fee_bps` took its default of 0 and the fee computed to
--          `price * 0 / 10000` = **zero on every single-seat order**. The
--          platform earned nothing and the mentor was credited the full
--          amount. 134's own comment says "p_platform_fee_bps is
--          intentionally ignored. The database owns money policy." 175
--          reintroduced the parameter that comment exists to neutralise.
--       6. `platform_fee_bps` and `platform_fee_rule_id` on the row, so an
--          order no longer records which rule priced it.
--
-- ⚠️  WHY NO GATE CAUGHT IT, WHICH IS THE PART WORTH FIXING.
--
--     `verify:migrations` is a STRUCTURAL check: it parses and validates
--     shape. A later `create or replace` that applies cleanly and does less
--     than its predecessor is structurally perfect. `test:db` applied all 179
--     migrations and passed. The unit suite passed because the mock's own
--     `create_payment_order` still had 134's behaviour — so the mock was
--     MORE correct than Postgres, which is the inversion the whole
--     three-driver setup exists to prevent.
--
--     `scripts/verify-function-redefinitions.mjs` now diffs every
--     redefinition of the same function and fails the build when a later one
--     drops a table write, a status branch or a called function. It reports
--     175 → 180 as a restoration rather than a regression.
--
-- ⚠️  THIS IS 134'S BODY, CHANGED IN EXACTLY ONE WAY.
--
--     `payer_user_id` is added to the insert. Nothing else is edited — not
--     reformatted, not "improved". The whole reason 175 caused this is that
--     it rewrote a function it meant only to patch.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.create_payment_order(
  p_session_id uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_session  public.sessions%rowtype;
  v_fee      integer;
  v_bps      integer;
  v_id       uuid;
  v_existing public.payment_orders%rowtype;
  v_quote    public.chapter_join_requests%rowtype;
  v_amount   integer;
  v_window   boolean;
  v_fee_quote json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- 119: a learner may pay to join late while the class is live, but only
  -- inside a window the mentor authorised.
  v_window := exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id and now() between w.opens_at and w.closes_at
  );
  if v_session.status not in ('scheduled','confirmed')
     and not (v_session.status = 'live' and v_window) then raise exception 'SESSION_CLOSED'; end if;

  if not exists (
    select 1 from public.session_participants
     where session_id=p_session_id and user_id=v_uid and seat_status<>'released'
  ) then raise exception 'NOT_A_PARTICIPANT: take a seat before paying for it'; end if;

  select * into v_existing from public.payment_orders
   where session_id=p_session_id and learner_id=v_uid;
  if found then
    return json_build_object('order_id',v_existing.id,'amount_paise',v_existing.amount_paise,
      'platform_fee_paise',v_existing.platform_fee_paise,'platform_fee_bps',v_existing.platform_fee_bps,
      'status',v_existing.status,'created',false);
  end if;

  -- 119: the frozen quote wins over the sticker price. A learner joining at
  -- chapter three pays for what remains, and pays the amount they were shown.
  select * into v_quote from public.chapter_join_requests
   where session_id=p_session_id and learner_id=v_uid and status='quoted' and expires_at>now();
  v_amount := coalesce(v_quote.amount_paise,v_session.price_paise);
  if v_amount=0 then raise exception 'CONFLICT: there is nothing left to pay for'; end if;

  -- p_platform_fee_bps is intentionally ignored. The database owns money policy.
  v_fee_quote := public.platform_fee_quote_for_session(p_session_id,v_amount,now());
  v_bps := coalesce((v_fee_quote->>'fee_bps')::int,0);
  v_fee := (v_amount::bigint * v_bps / 10000)::int;

  /**
   * `payer_user_id` — THE ONE ADDITION, and the only reason 180 exists.
   *
   * 024 added the column NOT NULL and did not update this insert, so every
   * order raised 23502 from 024 until 175. For a single-seat self-paid order
   * the payer IS the learner. Stated explicitly rather than defaulted: 024
   * records that a refund returns to the payer's instrument and the gateway
   * will not send money anywhere else, so guessing who paid is not an
   * acceptable fallback. Multi-seat and paid-for-someone-else go through
   * `create_seat_order`, which already sets it.
   */
  insert into public.payment_orders(
    session_id,learner_id,payer_user_id,mentor_id,amount_paise,platform_fee_paise,mentor_amount_paise,
    platform_fee_bps,platform_fee_rule_id
  ) values (
    p_session_id,v_uid,v_uid,v_session.mentor_id,v_amount,v_fee,v_amount-v_fee,
    v_bps,nullif(v_fee_quote->>'rule_id','')::uuid
  ) returning id into v_id;

  -- 119: record WHICH chapters this order bought, and link the quote to it.
  -- Tranche refunds and milestone releases both reason over these rows.
  if v_quote.id is not null then
    insert into public.order_chapters(order_id,chapter_id)
      select v_id,chapter_id from public.chapter_request_items where request_id=v_quote.id;
    update public.chapter_join_requests set order_id=v_id where id=v_quote.id;
  end if;

  return json_build_object('order_id',v_id,'amount_paise',v_amount,
    'platform_fee_paise',v_fee,'platform_fee_bps',v_bps,
    'status','created','created',true,'chapter_request_id',v_quote.id);
end; $$;

revoke all on function public.create_payment_order(uuid,int) from public,anon;
grant execute on function public.create_payment_order(uuid,int) to authenticated;

comment on function public.create_payment_order(uuid,int) is
  'Single-seat self-paid order. Restores 134 (configurable commission, frozen '
  'milestone quote, order_chapters, live join window) which 175 reverted by '
  'rebuilding from 019, and keeps 175''s payer_user_id fix (180).';
