-- ═══════════════════════════════════════════════════════════════════════
--  273 · A PARTNER IS PAID WHAT IS OWED AFTER A PARTIAL REFUND
-- ═══════════════════════════════════════════════════════════════════════
--
--  CAUSE. A processed refund sets the order `partially_refunded`
--  (267:796-798). release_payout admits only `paid_held` (267:879-880) and
--  release_split_payout only `paid_held`/`released` (267:984), so the next
--  stage is refused CONFLICT and the partner's remaining share can never be
--  released. The release console lists only `paid_held` (038:103), so the
--  order also vanished from the screen. payout_eligibility checks the
--  recovery case against `v_order.mentor_id` (213:228-233), not the payee
--  every release actually pays (order_release_payee, 267:843).
--
--  FIX, in place (anchored_edit, single-line anchors so CRLF cannot matter):
--    · release_payout and release_split_payout admit `partially_refunded`.
--      The amount is unchanged arithmetic: plan_tranche_release (040:72) and
--      the split (267:1018) already net refunded_paise and every payout.
--    · release_payout refuses any share above captured − refunded − paid out
--      (implied by the split CHECK; asserted so it cannot drift).
--    · the split path keeps `partially_refunded` instead of resetting it to
--      `paid_held` when a co-mentor is skipped. `paid_held` orders: unchanged.
--    · payout_eligibility's recovery-case block names the payee.
--    · payout_eligibility RETURNS its hard-block reasons. 213 appended them as
--      `v_reasons || '<text>'` (text[] || unknown = an array literal), so it
--      raised 22P02 on any class with an undelivered milestone, an open
--      dispute, an open recovery case, or not yet completed.
--    · admin_releasable_orders lists `partially_refunded` orders too.
--  Keys, amounts, tranche math, the split CHECK, grants: unchanged.
--  NOT changed: sweep_due_payouts (flag rollout='none'; its known tranche-1
--  defect is 257's hand-off). Pending (unprocessed) refunds are still not
--  netted by any release, exactly as for paid_held orders before 273.
--
--  PART 2 · AN UNSIGNED WEBHOOK LEAVES A DURABLE RECORD. record_payment_event
--  writes `rejected:` then raises FORBIDDEN, rolling the row back
--  (267:515-522); handleWebhook never reaches Postgres for a bad signature
--  (service.ts:529-536). NEW record_rejected_payment_event(text,text,text),
--  service role only: one payment_events row, signature_valid=false,
--  order_id NULL, processed_at set, no payload, key `rejected:<id>:<uuid>`
--  so the real id is never consumed. Touches no order, refund or payout.
--  record_payment_event is NOT changed: it still raises FORBIDDEN.
--
--  PART 3 · A RESOLUTION NOTE MUST SAY SOMETHING. resolve_discrepancy checked
--  only length(trim(note)) < 10 (023:450). Now also: at least FIVE
--  whitespace-separated tokens containing a letter or digit. Same rule in
--  Zod (resolveDiscrepancySchema) and the mock.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function pg_temp.anchored_edit(p_fn text, p_old text, p_new text)
returns void
language plpgsql
as $f$
declare
  v_oid   oid;
  v_src   text;
  v_count int;
begin
  select p.oid into strict v_oid from pg_proc p
   where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  select p.prosrc into v_src from pg_proc p where p.oid = v_oid;
  v_count := (length(v_src) - length(replace(v_src, p_old, ''))) / length(p_old);
  if v_count <> 1 then
    raise exception '273: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '273: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

do $$
begin
  if position('-- 273' in (select p.prosrc from pg_proc p
       where p.proname = 'release_payout' and p.pronamespace = 'public'::regnamespace)) = 0 then
    perform pg_temp.anchored_edit('release_payout',
$a$if v_order.status <> 'paid_held' then$a$,
$a$if v_order.status not in ('paid_held', 'partially_refunded') then -- 273: a partly refunded order still owes its partner the rest$a$);

    perform pg_temp.anchored_edit('release_payout',
$a$insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)$a$,
$a$if v_share > v_order.amount_paise - v_order.refunded_paise - (select coalesce(sum(px.amount_paise), 0) from public.payouts px where px.order_id = v_order.id and px.status in ('pending', 'processing', 'paid', 'failed')) then raise exception 'CONFLICT: a release may not pass what was captured less what was refunded and paid out'; end if; -- 273
  insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)$a$);
  end if;

  if position('-- 273' in (select p.prosrc from pg_proc p
       where p.proname = 'release_split_payout' and p.pronamespace = 'public'::regnamespace)) = 0 then
    perform pg_temp.anchored_edit('release_split_payout',
$a$if v_order.status not in ('paid_held','released') then$a$,
$a$if v_order.status not in ('paid_held','released','partially_refunded') then -- 273$a$);

    perform pg_temp.anchored_edit('release_split_payout',
$a$then 'released' else 'paid_held' end,$a$,
$a$then 'released' when v_order.status = 'partially_refunded' then 'partially_refunded' else 'paid_held' end, -- 273$a$);
  end if;

  if position('-- 273' in (select p.prosrc from pg_proc p
       where p.proname = 'payout_eligibility' and p.pronamespace = 'public'::regnamespace)) = 0 then
    perform pg_temp.anchored_edit('payout_eligibility',
$a$where mentor_id = v_order.mentor_id and status = 'open'$a$,
$a$where mentor_id = coalesce(public.order_release_payee(v_order.id), v_order.mentor_id) and status = 'open' -- 273: the payee, as every release pays$a$);

    -- 213 appended each reason as `v_reasons || '<text>'`: text[] || unknown,
    -- which Postgres reads as array || array and so parses the reason as an
    -- ARRAY literal, raising 22P02. Every hard block crashed the function
    -- instead of returning its reason. The two format() appends are typed text
    -- and were never affected.
    perform pg_temp.anchored_edit('payout_eligibility',
$a$v_reasons := v_reasons || 'the class is not completed';$a$,
$a$v_reasons := array_append(v_reasons, 'the class is not completed'::text); -- 273$a$);
    perform pg_temp.anchored_edit('payout_eligibility',
$a$v_reasons := v_reasons || 'a dispute is open on this class';$a$,
$a$v_reasons := array_append(v_reasons, 'a dispute is open on this class'::text); -- 273$a$);
    perform pg_temp.anchored_edit('payout_eligibility',
$a$v_reasons := v_reasons || 'payouts are held while a recovery case is open';$a$,
$a$v_reasons := array_append(v_reasons, 'payouts are held while a recovery case is open'::text); -- 273$a$);
    perform pg_temp.anchored_edit('payout_eligibility',
$a$v_reasons := v_reasons || 'no milestone has been delivered yet';$a$,
$a$v_reasons := array_append(v_reasons, 'no milestone has been delivered yet'::text); -- 273$a$);
  end if;

  if position('-- 273' in (select p.prosrc from pg_proc p
       where p.proname = 'admin_releasable_orders' and p.pronamespace = 'public'::regnamespace)) = 0 then
    perform pg_temp.anchored_edit('admin_releasable_orders',
$a$where o.status = 'paid_held'$a$,
$a$where o.status in ('paid_held', 'partially_refunded') -- 273$a$);
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF · 60000 paid, stage 1 paid 10000, 20000 refunded: stage 2 pays
--  exactly 30000 and releases the order; nothing more moves. Rolled back.
--  RAISES '273:' if the partial-refund refusal were back.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage text := 'arrange';
  v_track text;
  v_tag   text := substr(md5(random()::text), 1, 12);
  v_p  uuid := gen_random_uuid();
  v_l  uuid := gen_random_uuid();
  v_g  uuid := gen_random_uuid();
  v_f  uuid := gen_random_uuid();
  v_t  uuid := gen_random_uuid();
  v_o  uuid := gen_random_uuid();
  v_staff_error text;
  v_res json;
  v_sum bigint;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'refund273-probe-skip: no enabled track to hold a class';
    end if;

    insert into auth.users (id) values (v_p), (v_l), (v_g), (v_f);
    insert into public.profiles (id, full_name) values
      (v_p, '273 probe partner'), (v_l, '273 probe learner')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_p, 'mentor', 'active'), (v_l, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.payout_accounts (user_id, gateway_account_ref, kyc_status)
      values (v_p, 'acc_273p' || v_tag, 'verified');

    begin
      insert into public.admin_email_domains (domain, note)
        values ('refund273-probe.invalid', '273 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_g, '273 probe granter', 'granter@refund273-probe.invalid', true),
        (v_f, '273 probe finance', 'finance@refund273-probe.invalid', true)
        on conflict (id) do update
          set full_name = excluded.full_name, email = excluded.email, is_internal = true;
      insert into public.role_memberships (user_id, role, status, granted_by)
        values (v_f, 'admin', 'active', v_g)
        on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
      insert into public.admin_profiles (user_id, granted_by, scopes)
        values (v_f, v_g, array['finance']::text[])
        on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;
    exception when others then
      v_staff_error := sqlerrm;
    end;

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_t, v_p, '273 probe two-stage class', v_track, 60000, 'video', 'en',
       now() + interval '1 day', 60, 'Asia/Kolkata', 1, 5, 'scheduled');
    insert into public.session_deliverables (session_id, label, sort_order, tranche) values
      (v_t, '273 probe stage one', 0, 1), (v_t, '273 probe stage two', 1, 2);
    insert into public.session_participants (session_id, user_id, seat_status)
      values (v_t, v_l, 'confirmed');

    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway_payment_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_o, v_t, v_l, v_l, v_p, 'order_273' || v_tag, 'pay_273' || v_tag, 'razorpay',
       60000, 0, 60000, 'paid_held', now());

    update public.sessions set scheduled_at = now() - interval '3 hours' where id = v_t;
    update public.sessions set status = 'live' where id = v_t;
    update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = v_t;


    -- Stage 1 already went out; then 20000 was refunded (the state 267:796-798 leaves).
    insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, status, paid_at)
      values (v_p, v_t, v_o, 10000, 1, 'paid', now());
    update public.payment_orders
       set refunded_paise = 20000, status = 'partially_refunded'
     where id = v_o;

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_f::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_f::text, 'role', 'authenticated')::text, true);
    if v_staff_error is not null or not public.has_scope('finance') then
      raise exception 'refund273-probe-skip: the admin fixture did not become finance staff (%)',
        coalesce(v_staff_error, 'has_scope is false');
    end if;

    begin
      v_res := public.release_split_payout(v_o, 2);
    exception when others then
      if sqlerrm like 'CONFLICT%' then
        raise exception '273: a partly refunded order still refuses its next stage (%)', sqlerrm;
      end if;
      raise;
    end;
    if (v_res->>'amount_paise')::int <> 30000 then
      raise exception '273: stage 2 after a 20000 refund paid % (owed 30000)', v_res;
    end if;
    select coalesce(sum(p.amount_paise), 0) into v_sum from public.payouts p where p.order_id = v_o;
    if v_sum <> 40000 then
      raise exception '273: % paid out against 60000 - 20000 refunded', v_sum;
    end if;
    if (select o.status from public.payment_orders o where o.id = v_o) <> 'released' then
      raise exception '273: the last stage did not release the partly refunded order';
    end if;
    begin
      perform public.release_split_payout(v_o, 2);
      raise exception '273: stage 2 was released twice';
    exception when others then
      if sqlerrm like '273:%' then raise; end if;
    end;
    if (select coalesce(sum(p.amount_paise), 0) from public.payouts p where p.order_id = v_o) <> 40000 then
      raise exception '273: money moved after the last stage';
    end if;
    -- payout_eligibility RUNS for a class with undelivered milestones and
    -- returns the reason. Before 273 it raised 22P02 here (213's text[] || literal).
    begin
      v_res := public.payout_eligibility(v_o);
    exception when others then
      raise exception '273: payout_eligibility does not run for an undelivered milestone (% %)', sqlerrm, sqlstate;
    end;
    if not (v_res->'blocked_by')::jsonb ? 'no milestone has been delivered yet' then
      raise exception '273: payout_eligibility did not return the undelivered-milestone reason (%)', v_res;
    end if;
    if (v_res->>'eligible')::boolean is not false then
      raise exception '273: payout_eligibility called an undelivered class eligible (%)', v_res;
    end if;

    raise exception 'refund273-probe-rollback';
  exception when others then
    if sqlerrm like 'refund273-probe-rollback%' then
      raise notice '273: after 20000 refunded and 10000 paid, stage 2 paid 30000 and released the order; nothing after - rolled back';
    elsif sqlerrm like 'refund273-probe-skip%' then
      raise notice '273: partial-refund probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '273:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '273: partial-refund probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '273: a release function is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  if exists (select 1 from public.payment_orders o where o.id = v_o) then
    raise exception '273: the probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 · AN UNSIGNED WEBHOOK LEAVES A DURABLE RECORD
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.record_rejected_payment_event(
  p_external_event_id text,
  p_event_type        text,
  p_reason            text
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_key text;
  v_id  bigint;
begin
  -- Everything here arrived UNSIGNED: bounded, and no payload is kept. The
  -- key is never the claimed id itself, so the genuine event stays free.
  v_key := 'rejected:'
        || coalesce(nullif(left(trim(coalesce(p_external_event_id, '')), 200), ''), 'unknown')
        || ':' || gen_random_uuid()::text;

  insert into public.payment_events
    (external_event_id, event_type, amount_paise, signature_valid, payload, error, processed_at)
  values
    (v_key, left(coalesce(nullif(trim(p_event_type), ''), 'unknown'), 100), null, false,
     '{}'::jsonb, left(coalesce(nullif(trim(p_reason), ''), 'signature invalid'), 200), now())
  on conflict (external_event_id) do nothing
  returning id into v_id;

  return json_build_object('recorded', v_id is not null, 'moved_money', false, 'duplicate', false);
end;
$$;

comment on function public.record_rejected_payment_event(text, text, text) is
  '273. The durable record of a webhook whose signature did not verify: one payment_events row (signature_valid false, no order, no payload, processed). Key rejected:<claimed id>:<gen_random_uuid()>, so the claimed id is never consumed. Moves no money. Service role only.';

revoke all on function public.record_rejected_payment_event(text, text, text) from public, anon, authenticated;
grant execute on function public.record_rejected_payment_event(text, text, text) to service_role;

-- PROOF 2 · rolled back. RAISES '273:' if no durable record would survive.
do $$
declare
  v_id  text := 'evt_273probe' || substr(md5(random()::text), 1, 12);
  v_def text;
  v_res json;
begin
  if has_function_privilege('anon', 'public.record_rejected_payment_event(text,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.record_rejected_payment_event(text,text,text)', 'execute') then
    raise exception '273: the forensic webhook door is callable by a client role';
  end if;
  v_def := pg_get_functiondef('public.record_rejected_payment_event(text,text,text)'::regprocedure);
  if v_def ~* '(insert\s+into|update|delete\s+from)\s+public\.(payment_orders|payouts|refunds|session_participants|payment_requests|credit_notes|invoices)' then
    raise exception '273: the forensic webhook door writes to a money table';
  end if;

  begin
    -- The money door still refuses an unsigned event (unchanged).
    begin
      perform public.record_payment_event(v_id, null, 'payment.captured', 100, false, '{}'::jsonb);
      raise exception '273: record_payment_event accepted an unsigned event';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    v_res := public.record_rejected_payment_event(v_id, 'payment.captured', 'signature invalid');
    if (v_res->>'recorded')::boolean is not true or (v_res->>'moved_money')::boolean is not false then
      raise exception '273: the rejected webhook was not recorded (%)', v_res;
    end if;
    if (select count(*) from public.payment_events e
         where e.external_event_id like 'rejected:' || v_id || ':%'
           and e.signature_valid = false and e.order_id is null and e.processed_at is not null) <> 1 then
      raise exception '273: no single durable forensic row for the rejected webhook';
    end if;
    if exists (select 1 from public.payment_events e where e.external_event_id = v_id) then
      raise exception '273: the rejected webhook consumed the claimed event id';
    end if;

    raise exception 'forensic273-probe-rollback';
  exception when others then
    if sqlerrm like 'forensic273-probe-rollback%' then
      raise notice '273: an unsigned webhook is refused, leaves one durable forensic row, and does not consume its id - rolled back';
    elsif sqlerrm like '273:%' then
      raise;
    else
      raise exception '273: the forensic webhook probe failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PART 3 · A RESOLUTION NOTE MUST SAY WHAT WAS CHECKED
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if position('-- 273' in (select p.prosrc from pg_proc p
       where p.proname = 'resolve_discrepancy' and p.pronamespace = 'public'::regnamespace)) = 0 then
    perform pg_temp.anchored_edit('resolve_discrepancy',
$a$if p_resolution is null or length(trim(p_resolution)) < 10 then$a$,
$a$if p_resolution is null or length(trim(p_resolution)) < 10
     or (select count(*) from regexp_split_to_table(trim(p_resolution), '\s+') as w(word) where w.word ~ '[[:alnum:]]') < 5 then -- 273: five words, not ten characters$a$);
  end if;
end $$;

-- PROOF 3 · rolled back. RAISES '273:' if "Looks fine" would resolve.
do $$
declare
  v_stage text := 'arrange';
  v_g uuid := gen_random_uuid();
  v_f uuid := gen_random_uuid();
  v_staff_error text;
  v_note text;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    insert into auth.users (id) values (v_g), (v_f);
    begin
      insert into public.admin_email_domains (domain, note)
        values ('note273-probe.invalid', '273 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_g, '273 note probe granter', 'granter@note273-probe.invalid', true),
        (v_f, '273 note probe finance', 'finance@note273-probe.invalid', true)
        on conflict (id) do update
          set full_name = excluded.full_name, email = excluded.email, is_internal = true;
      insert into public.role_memberships (user_id, role, status, granted_by)
        values (v_f, 'admin', 'active', v_g)
        on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
      insert into public.admin_profiles (user_id, granted_by, scopes)
        values (v_f, v_g, array['finance']::text[])
        on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;
    exception when others then
      v_staff_error := sqlerrm;
    end;

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_f::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_f::text, 'role', 'authenticated')::text, true);
    if v_staff_error is not null or not public.has_scope('finance') then
      raise exception 'note273-probe-skip: the admin fixture did not become finance staff (%)',
        coalesce(v_staff_error, 'has_scope is false');
    end if;

    -- The gate runs before the lookup, so a random id separates the two.
    foreach v_note in array array['Looks fine', 'checked it all fine', '   ok   ok   '] loop
      begin
        perform public.resolve_discrepancy(gen_random_uuid(), v_note);
        raise exception '273: the note "%" resolved a discrepancy', v_note;
      exception when others then
        if sqlerrm like '273:%' then raise; end if;
        if sqlerrm not like 'REASON_REQUIRED%' then
          raise exception '273: the note "%" passed the reason gate (%)', v_note, sqlerrm;
        end if;
      end;
    end loop;
    begin
      perform public.resolve_discrepancy(gen_random_uuid(), 'Checked the gateway statement; order captured.');
      raise exception '273: a discrepancy that does not exist was resolved';
    exception when others then
      if sqlerrm like '273:%' then raise; end if;
      if sqlerrm not like 'NOT_FOUND%' then
        raise exception '273: a five-word note was refused (%)', sqlerrm;
      end if;
    end;

    raise exception 'note273-probe-rollback';
  exception when others then
    if sqlerrm like 'note273-probe-rollback%' then
      raise notice '273: a two-, four- or empty-word note is REASON_REQUIRED; five words pass the gate - rolled back';
    elsif sqlerrm like 'note273-probe-skip%' then
      raise notice '273: note probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '273:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '273: note probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '273: resolve_discrepancy is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
