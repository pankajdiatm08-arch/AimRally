-- ═══════════════════════════════════════════════════════════════════════════
--  185 — "Paid" must mean the aggregator captured the money.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  `claim_payment_request` MARKED A REQUEST `paid` THE MOMENT THE PAYER
--     OPENED THE LINK — BEFORE ANY MONEY MOVED.
--
--     024 did this in the same statement that creates the order:
--
--         update public.payment_requests
--            set status = 'paid', paid_by = v_payer, paid_at = now()
--
--     Nothing there had spoken to Razorpay. The payer could close the tab at
--     the payment sheet, or fail the card, and the learner's screen would
--     still say their relative had paid for their seat. They would turn up to
--     a class they had not paid for.
--
--     The application layer above it was already correct and even says so:
--     `payForSomeoneElse` comments "at this point checkout may still be
--     dismissed or fail, so saying paid would be a false financial
--     statement." It then called an RPC that said exactly that. A correct
--     comment above an incorrect call is the most expensive kind of near
--     miss, because it reads as though somebody checked.
--
-- ⚠️  AND THE SAME CLAIM PERMANENTLY BURNED THE LINK.
--
--     Because status went straight to `paid`, a second attempt hit
--     `CONFLICT: that payment link has already been used`. So an abandoned
--     payment sheet destroyed the only live link — and
--     `idx_one_live_payment_request` is unique per (session, learner) on
--     `pending`, so the learner could not raise another either. One
--     mistyped CVV and the feature was over for that person.
--
--     Fixed here by making a claim RESUMABLE: re-claiming an unpaid request
--     returns the SAME order rather than creating a second one, which would
--     double-charge.
--
-- ⚠️  CAPTURE ALSO CONFIRMED ONLY ONE SEAT OUT OF N.
--
--     `record_payment_event` confirmed `v_order.learner_id` only. A parent
--     buying four seats got one confirmed participant and three left
--     `reserved` forever — paid for, not confirmed, and invisible to every
--     check that asks whether a seat is real.
--
-- Found by an external audit of the 7 Sep package. Both defects live on the
-- two screens with no test that ever drove them: `/pay/[token]` and
-- `/sessions/[id]/seats`. That is not a coincidence, and the probe added
-- alongside this migration is the actual remedy.
-- ═══════════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════════
--  ⚠️  AND THE PAYER COULD NOT READ THE ORDER THEY WERE PAYING FOR.
--
--      `payment_orders_party_read` (019) grants select to `learner_id`,
--      `mentor_id` and admins. 024 introduced a THIRD party — the payer —
--      and 175 gave the table a `payer_user_id` column, but no policy ever
--      learned about either.
--
--      So on real Postgres `payForSomeoneElse` read back null and threw
--      "payment request did not create an order". A parent following their
--      child's payment link got a 500. THE ENTIRE PAY-FOR-SOMEONE FEATURE
--      WAS DEAD, and the same gap hid their order from `/orders`, their
--      invoice from `/orders/[id]/invoice` and their refund from the refund
--      list — money they paid, invisible to them and visible to somebody
--      else.
--
--      ⚠️  IT PASSED EVERY TEST WE HAD. The mock driver cannot enforce RLS,
--          it simulates it, and the simulation did not model this policy.
--          Caught the first time the flow was driven over HTTP against
--          `pglite` — which is the whole argument for that driver existing.
--
--      A refund returns to the instrument the money came from, so the payer
--      is not a bystander to these rows: they are the person the money and
--      the tax document belong to.
-- ═══════════════════════════════════════════════════════════════════════════
drop policy if exists payment_orders_party_read on public.payment_orders;
create policy payment_orders_party_read on public.payment_orders
  for select using (
    learner_id = auth.uid()
    or payer_user_id = auth.uid()
    or mentor_id = auth.uid()
    or public.is_admin()
  );

drop policy if exists refunds_party_read on public.refunds;
create policy refunds_party_read on public.refunds
  for select using (
    public.is_admin()
    or exists (select 1 from public.payment_orders o
               where o.id = refunds.order_id
                 and (o.learner_id = auth.uid() or o.payer_user_id = auth.uid()))
  );

/**
 * The invoice follows the money, not the seat.
 *
 * `invoices` has no `payer_user_id` of its own, so this resolves through the
 * order — which is the single place that records who actually paid.
 */
drop policy if exists invoices_learner_read on public.invoices;
create policy invoices_learner_read on public.invoices
  for select using (
    learner_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.payment_orders o
               where o.id = invoices.order_id and o.payer_user_id = auth.uid())
  );

drop policy if exists credit_notes_read on public.credit_notes;
create policy credit_notes_read on public.credit_notes
  for select using (
    public.is_admin()
    or exists (select 1 from public.invoices i
               where i.id = credit_notes.invoice_id
                 and (i.learner_id = auth.uid()
                      or exists (select 1 from public.payment_orders o
                                 where o.id = i.order_id and o.payer_user_id = auth.uid())))
  );

-- ── A claim is not a payment ───────────────────────────────────────────────
alter table public.payment_requests
  add column if not exists claimed_by uuid references public.profiles(id),
  add column if not exists claimed_at timestamptz;

alter table public.payment_requests drop constraint if exists payment_requests_status_check;
alter table public.payment_requests
  add constraint payment_requests_status_check
  check (status in ('pending','claimed','paid','expired','cancelled'));

comment on column public.payment_requests.claimed_by is
  'Who opened the link and began paying. NOT a statement that they paid - '
  'paid_by/paid_at are written only by a captured gateway event (185).';

/**
 * ⚠️  A CLAIMED REQUEST STILL OCCUPIES THE ONE-LIVE-LINK SLOT.
 *
 *     The index was `where status = 'pending'`. Leaving it that way while
 *     introducing `claimed` would let a learner mint a second link the
 *     instant somebody opened the first — and then two relatives each pay.
 *     That is the exact outcome the index exists to prevent, so `claimed`
 *     has to count as live.
 */
drop index if exists idx_one_live_payment_request;
create unique index idx_one_live_payment_request
  on public.payment_requests (session_id, requested_by)
  where status in ('pending','claimed');

-- ── Claiming: resumable, and honest about what has happened ────────────────
create or replace function public.claim_payment_request(
  p_token text,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payer uuid := auth.uid();
  v_req   public.payment_requests%rowtype;
  v_order public.payment_orders%rowtype;
  v_new   json;
  v_id    uuid;
begin
  if v_payer is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_req from public.payment_requests
  where token = p_token for update;
  if not found then
    raise exception 'NOT_FOUND: that payment link is not valid';
  end if;

  if v_req.status = 'paid' then
    raise exception 'CONFLICT: this seat has already been paid for';
  end if;
  if v_req.status in ('expired','cancelled') then
    raise exception 'CONFLICT: that payment link is no longer valid';
  end if;
  if v_req.expires_at < now() then
    update public.payment_requests set status = 'expired' where id = v_req.id;
    raise exception 'INVITE_EXPIRED: that payment link has expired';
  end if;

  /**
   * Resuming an abandoned attempt.
   *
   * ⚠️  REUSE THE ORDER. Calling `create_seat_order` again would either be
   *     refused by `enforce_one_seat_per_beneficiary` or, worse, succeed and
   *     charge the seat twice.
   *
   * ⚠️  BUT RE-POINT THE PAYER. If a different relative opens the link the
   *     second time, the money is theirs and so is the refund — leaving
   *     `payer_user_id` on the person who gave up would send a refund to
   *     somebody who never paid. Safe only because the order is still
   *     unpaid; once captured, the payer is settled and this cannot run.
   */
  if v_req.status = 'claimed' and v_req.order_id is not null then
    select * into v_order from public.payment_orders
    where id = v_req.order_id for update;

    if found and v_order.status in ('created','attempted') then
      update public.payment_orders
         set payer_user_id = v_payer
       where id = v_order.id and payer_user_id is distinct from v_payer;

      update public.payment_requests
         set claimed_by = v_payer, claimed_at = now()
       where id = v_req.id;

      insert into public.audit_log
        (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values
        (v_payer, null, 'payment_request.resumed', 'payment_request', v_req.id::text,
         json_build_object('order_id', v_order.id, 'beneficiary', v_req.requested_by)::jsonb);

      return json_build_object('order_id', v_order.id,
                               'beneficiary', v_req.requested_by,
                               'amount_paise', v_order.amount_paise,
                               'resumed', true);
    end if;
  end if;

  -- The order is created with the PAYER as payer and the REQUESTER as the
  -- beneficiary. This is the whole point of the feature.
  v_new := public.create_seat_order(
    v_req.session_id, array[v_req.requested_by], p_platform_fee_bps);
  v_id := (v_new->>'order_id')::uuid;

  -- `claimed`, NOT `paid`. Only a captured gateway event writes `paid`.
  update public.payment_requests
     set status = 'claimed', order_id = v_id,
         claimed_by = v_payer, claimed_at = now()
   where id = v_req.id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_payer, null, 'payment_request.claimed', 'payment_request', v_req.id::text,
     json_build_object('order_id', v_id, 'beneficiary', v_req.requested_by)::jsonb);

  return json_build_object('order_id', v_id,
                           'beneficiary', v_req.requested_by,
                           'amount_paise', (v_new->>'amount_paise')::integer,
                           'resumed', false);
end;
$$;

revoke all on function public.claim_payment_request(text,int) from public, anon;
grant execute on function public.claim_payment_request(text,int) to authenticated;

-- ── Capture: the only thing that may write "paid" ──────────────────────────
/**
 * ⚠️  THIS IS 137's BODY, COPIED VERBATIM, WITH THREE ADDITIONS MARKED BELOW.
 *
 *     The first draft of this migration rebuilt it from 019 — which is
 *     precisely what 175 did to `create_payment_order` and precisely what
 *     the external audit flagged as a P0. Rebuilding from the OLDEST
 *     definition silently discards everything the four definitions between
 *     added: gateway refund-intent binding, economic idempotency on a
 *     replayed refund, the `pay_…` payment-id validation, `gateway_payment_id`
 *     capture, matching an order by payment id when the order id is absent,
 *     and the `refund.failed` / `refund.created` branches.
 *
 *     `npm run verify:redefinitions` caught it: "dropped table UPDATEs:
 *     refunds". Nothing else would have — the rebuilt version applies
 *     cleanly, passes the function sweep, and quietly stops settling refunds.
 *
 *     So: when replacing a function, diff against the version IN FORCE, not
 *     against the one you happen to have read.
 */
create or replace function public.record_payment_event(
  p_external_event_id text,
  p_gateway_order_id  text,
  p_event_type        text,
  p_amount_paise      integer,
  p_signature_valid   boolean,
  p_payload           jsonb
)
returns json language plpgsql security definer set search_path=public as $$
declare
  v_order public.payment_orders%rowtype;
  v_event_id bigint;
  v_payment_id text;
  v_refund_id text;
  v_remaining integer;
  v_refund public.refunds%rowtype;
  v_refund_known boolean := false;
  v_moved boolean := false;
begin
  if not coalesce(p_signature_valid,false) then
    insert into public.payment_events
      (external_event_id,event_type,amount_paise,signature_valid,payload,error)
    values
      ('rejected:'||coalesce(nullif(p_external_event_id,''),'unknown')||':'||
       extract(epoch from clock_timestamp())::text,
       p_event_type,p_amount_paise,false,coalesce(p_payload,'{}'::jsonb),'signature invalid');
    raise exception 'FORBIDDEN: webhook signature is not valid';
  end if;

  if nullif(trim(coalesce(p_external_event_id,'')),'') is null then
    raise exception 'VALIDATION_FAILED: signed gateway event has no stable id';
  end if;

  v_payment_id := coalesce(
    p_payload #>> '{payload,payment,entity,id}',
    p_payload #>> '{payload,refund,entity,payment_id}'
  );
  v_refund_id := p_payload #>> '{payload,refund,entity,id}';

  if p_gateway_order_id is not null then
    select * into v_order from public.payment_orders where gateway_order_id=p_gateway_order_id for update;
  end if;
  if v_order.id is null and v_payment_id is not null then
    select * into v_order from public.payment_orders where gateway_payment_id=v_payment_id for update;
  end if;

  insert into public.payment_events
    (external_event_id,order_id,event_type,amount_paise,signature_valid,payload)
  values(p_external_event_id,v_order.id,p_event_type,p_amount_paise,true,coalesce(p_payload,'{}'::jsonb))
  on conflict(external_event_id) do nothing returning id into v_event_id;

  if v_event_id is null then
    return json_build_object('duplicate',true,'moved_money',false);
  end if;
  if v_order.id is null then
    update public.payment_events set processed_at=now(),error='no matching order' where id=v_event_id;
    return json_build_object('duplicate',false,'moved_money',false,'error','no matching order');
  end if;

  if p_event_type in ('payment.captured','order.paid','payment.failed')
     and p_amount_paise is not null and p_amount_paise <> v_order.amount_paise then
    update public.payment_events set processed_at=now(),error='amount mismatch' where id=v_event_id;
    raise exception 'CONFLICT: gateway amount % does not match order amount %',p_amount_paise,v_order.amount_paise;
  end if;

  if p_event_type in ('payment.captured','order.paid') then
    if v_payment_id is null or v_payment_id !~ '^pay_[A-Za-z0-9]+$' then
      update public.payment_events set processed_at=now(),error='missing payment id' where id=v_event_id;
      raise exception 'CONFLICT: signed payment event has no payment id';
    end if;
    update public.payment_orders
       set status='paid_held',paid_at=coalesce(paid_at,now()),
           gateway_payment_id=coalesce(gateway_payment_id,v_payment_id)
     where id=v_order.id and status in ('created','attempted','paid_held');

    /**
     * ⚠️  ADDITION 1 — EVERY SEAT ON THE ORDER, NOT JUST `learner_id`.
     *
     *     Every definition since 019 confirmed only the order's learner. On
     *     a four-seat order bought by a parent, three children stayed
     *     `reserved` — paid for, never confirmed, and invisible to every
     *     check that asks whether a seat is real.
     *
     *     `order_beneficiaries` is the seat list. `learner_id` is merely the
     *     first of them; a single-seat order is the case where the two
     *     coincide, which is why this was invisible for so long.
     */
    update public.session_participants p
       set seat_status='confirmed'
      from public.order_beneficiaries b
     where b.order_id=v_order.id
       and p.session_id=v_order.session_id
       and p.user_id=b.user_id;

    -- The original single-seat statement is KEPT, for any historic order
    -- with no beneficiary rows. Idempotent alongside the one above.
    update public.session_participants set seat_status='confirmed'
     where session_id=v_order.session_id and user_id=v_order.learner_id;

    /**
     * ⚠️  ADDITION 2 — ONLY NOW MAY A PAYMENT REQUEST SAY "PAID".
     *
     *     `paid_by` names whoever actually reached the gateway, because
     *     that is who a refund goes back to.
     */
    update public.payment_requests
       set status='paid',
           paid_by=coalesce(claimed_by,v_order.payer_user_id),
           paid_at=now()
     where order_id=v_order.id and status<>'paid';

    v_moved := true;

  elsif p_event_type='payment.failed' then
    update public.payment_orders set status='failed'
     where id=v_order.id and status in ('created','attempted');

    /**
     * ⚠️  ADDITION 3 — A DECLINED CARD RETURNS THE LINK, IT DOES NOT BURN IT.
     *
     *     The learner still needs the seat and the relative still means to
     *     pay. Killing the only live link after one failure is a support
     *     conversation and a lost sale for no safety benefit.
     */
    update public.payment_requests
       set status='pending', order_id=null, claimed_by=null, claimed_at=null
     where order_id=v_order.id and status='claimed';

    v_moved := found;

  elsif p_event_type='refund.processed' then
    -- Bind a known gateway refund to the EXACT local intent. The gateway is
    -- the source of truth that money moved, but a signed event for 7,000
    -- paise must never satisfy our 6,000-paise intent merely because the
    -- order still has enough aggregate balance.
    if v_refund_id is not null then
      select * into v_refund
        from public.refunds
       where gateway_refund_id=v_refund_id
       for update;
      v_refund_known := found;
      if v_refund_known then
        if p_amount_paise is null or p_amount_paise <> v_refund.amount_paise then
          update public.payment_events set processed_at=now(),error='refund intent amount mismatch' where id=v_event_id;
          raise exception 'CONFLICT: gateway refund amount does not match the local refund intent';
        end if;
        -- Economic idempotency as well as delivery idempotency. Even if a
        -- provider somehow emits a second event id for the same refund id,
        -- do not add the same money twice.
        if v_refund.status='processed' then
          update public.payment_events set processed_at=now(),error='economic duplicate refund' where id=v_event_id;
          return json_build_object('duplicate',true,'moved_money',false,'order_id',v_order.id);
        end if;
      end if;
    end if;

    v_remaining := greatest(0,v_order.amount_paise-v_order.refunded_paise);
    if p_amount_paise is null or p_amount_paise <= 0 or p_amount_paise > v_remaining then
      update public.payment_events set processed_at=now(),error='invalid refund amount' where id=v_event_id;
      raise exception 'CONFLICT: refund amount exceeds remaining captured amount';
    end if;
    update public.payment_orders
       set refunded_paise=refunded_paise+p_amount_paise,
           status=case when refunded_paise+p_amount_paise>=amount_paise then 'refunded' else 'partially_refunded' end
     where id=v_order.id;
    if v_refund_known then
      update public.refunds set status='processed',processed_at=coalesce(processed_at,now())
       where id=v_refund.id;
    end if;
    v_moved := true;

  elsif p_event_type='refund.failed' then
    if v_refund_id is not null then
      update public.refunds set status='failed'
       where gateway_refund_id=v_refund_id and status in ('requested','pending');
    end if;

  elsif p_event_type='refund.created' then
    if v_refund_id is not null then
      update public.refunds set status='pending'
       where gateway_refund_id=v_refund_id and status in ('requested','pending');
    end if;
  end if;

  update public.payment_events set processed_at=now() where id=v_event_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(null,'system','payment.'||p_event_type,'payment_order',v_order.id::text,
    jsonb_build_object('external_event_id',p_external_event_id,'amount_paise',p_amount_paise,
      'gateway_payment_id',v_payment_id,'gateway_refund_id',v_refund_id));
  return json_build_object('duplicate',false,'moved_money',v_moved,'order_id',v_order.id);
end;
$$;

revoke all on function public.record_payment_event(text,text,text,integer,boolean,jsonb) from public;
grant execute on function public.record_payment_event(text,text,text,integer,boolean,jsonb) to service_role;
