-- ═══════════════════════════════════════════════════════════════════════════
--  190 — An expired hold stops counting the instant it expires.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  188 MADE THE SCHEDULER LOAD-BEARING FOR CORRECTNESS. THAT IS WRONG.
--
--     188 releases lapsed holds from the cron sweep, and every capacity
--     check still counted `seat_status <> 'released'`. So a class was only
--     accurate as often as the sweep ran. If the scheduler is late, paused,
--     misconfigured or simply switched off — and `CRON_SECRET` being unset
--     makes it refuse every call, silently — a class shows "0 seats left"
--     while nobody holds a live claim on any of them.
--
--     That is the phantom sell-out 188 exists to prevent, reintroduced
--     through the back door. Raised by the owner's reviewer, and they were
--     right: **the cron is cleanup, the predicate is the truth.**
--
--     After this, a hold stops occupying a seat the moment its deadline
--     passes. The sweep still runs — it tidies the rows, writes the audit
--     trail and frees the unique `(session_id, user_id)` slot so the same
--     learner can start again — but nothing about capacity waits for it.
--
-- ⚠️  ONE FUNCTION, NOT A PREDICATE COPIED INTO SIX PLACES. `seats_taken`
--     is what the capacity checks call now. Copying `seat_status <>
--     'released' and (…)` into each site is how the six copies drift, and
--     this codebase has already paid for that twice (186's five insert
--     sites, 185's five `record_payment_event` definitions).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.seats_taken(p_session_id uuid)
returns integer
language sql stable security definer set search_path = public
as $$
  select count(*)::int
    from public.session_participants p
   where p.session_id = p_session_id
     and p.seat_status <> 'released'
     and (
       p.seat_status <> 'reserved'
       -- A reserved row with no deadline predates 188. Count it: the
       -- alternative is silently freeing a seat somebody may be paying for.
       or p.reserved_until is null
       or p.reserved_until > now()
     );
$$;

revoke all on function public.seats_taken(uuid) from public, anon;
grant execute on function public.seats_taken(uuid) to authenticated, anon, service_role;

comment on function public.seats_taken(uuid) is
  'Seats genuinely occupied right now. An expired hold does not count, '
  'whether or not the sweep has released it - the cron is cleanup, never '
  'correctness (190).';

/**
 * `create_payment_order` — 181's body, with the capacity count replaced.
 *
 * ⚠️  DIFFED AGAINST 181, THE VERSION IN FORCE. 180 restored what 175 lost
 *     (live+window late join, the frozen milestone quote, `order_chapters`,
 *     the chapter-request link, `platform_fee_quote_for_session` and the
 *     fee columns) and 181 added the seat. Rebuilding from anything earlier
 *     drops all of it — `verify:redefinitions` is the check that catches it,
 *     and it has already caught me doing exactly that once in this session.
 */
create or replace function public.create_payment_order(
  p_session_id  uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_order   public.payment_orders%rowtype;
  v_amount  integer;
  v_fee     integer;
  v_bps     integer;
  v_fee_quote json;
  v_id      uuid;
  v_seated  boolean;
  v_quote   public.chapter_join_requests%rowtype;
  v_window_open boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- 119/043: a running class is still purchasable while its join window is
  -- open. Refusing on status alone shut out exactly the late joiner the
  -- feature exists for.
  v_window_open := exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id
       and w.opens_at <= now() and w.closes_at >= now()
  );
  if v_session.status not in ('scheduled','confirmed')
     and not (v_session.status = 'live' and v_window_open) then
    raise exception 'SESSION_CLOSED';
  end if;

  select * into v_order from public.payment_orders
   where session_id = p_session_id and learner_id = v_uid;
  if found then
    return json_build_object('order_id', v_order.id, 'amount_paise', v_order.amount_paise,
                             'status', v_order.status, 'created', false);
  end if;

  v_seated := exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  );

  /**
   * ⚠️  `seats_taken`, NOT a count of everything unreleased (190).
   *
   *     An abandoned hold must not block a genuine buyer merely because the
   *     sweep has not run yet.
   */
  if not v_seated and public.seats_taken(p_session_id) >= v_session.capacity then
    raise exception 'SESSION_FULL';
  end if;

  -- 119: the FROZEN quote is what the learner agreed to pay. Never a
  -- recomputation — by now the remaining set may have shrunk, and freezing
  -- it is the entire point of the quote.
  select * into v_quote from public.chapter_join_requests
   where session_id = p_session_id and learner_id = v_uid
     and status = 'quoted' and expires_at > now()
   order by created_at desc limit 1;

  v_amount := coalesce(v_quote.amount_paise, v_session.price_paise);
  -- Checked on the AMOUNT, not the session price: a class may cost money
  -- while every chapter still left is free.
  if v_amount = 0 then
    raise exception 'CONFLICT: there is nothing left to pay for';
  end if;

  v_fee_quote := public.platform_fee_quote_for_session(p_session_id, v_amount, now());
  v_bps := coalesce((v_fee_quote->>'fee_bps')::int, 0);
  v_fee := (v_amount::bigint * v_bps / 10000)::int;

  insert into public.payment_orders(
    session_id, learner_id, payer_user_id, mentor_id, amount_paise,
    platform_fee_paise, mentor_amount_paise, platform_fee_bps, platform_fee_rule_id
  ) values (
    p_session_id, v_uid, v_uid, v_session.mentor_id, v_amount,
    v_fee, v_amount - v_fee, v_bps, nullif(v_fee_quote->>'rule_id','')::uuid
  ) returning id into v_id;

  -- 181: the seat and the order are ONE transaction. Split apart, a failed
  -- order strands a held seat nobody is paying for.
  if not v_seated then
    insert into public.session_participants (session_id, user_id, seat_status, enrolled_at)
    values (p_session_id, v_uid, 'reserved', now())
    on conflict (session_id, user_id) do update
      set seat_status = 'reserved',
          enrolled_at = coalesce(public.session_participants.enrolled_at, now());
  end if;

  -- 180: the parts this order bought, so the ledger can say which.
  if v_quote.id is not null then
    insert into public.order_chapters (order_id, chapter_id)
    select v_id, i.chapter_id from public.chapter_request_items i
     where i.request_id = v_quote.id
    on conflict do nothing;

    update public.chapter_join_requests set order_id = v_id where id = v_quote.id;
  end if;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'learner', 'order.created', 'payment_order', v_id::text,
          json_build_object('amount_paise', v_amount, 'platform_fee_bps', v_bps,
                            'from_quote', v_quote.id is not null)::jsonb);

  return json_build_object('order_id', v_id, 'amount_paise', v_amount,
                           'platform_fee_paise', v_fee, 'platform_fee_bps', v_bps,
                           'status', 'created', 'created', true);
end;
$$;

revoke all on function public.create_payment_order(uuid,int) from public, anon;
grant execute on function public.create_payment_order(uuid,int) to authenticated;
