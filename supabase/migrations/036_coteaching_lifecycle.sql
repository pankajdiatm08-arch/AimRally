-- ═══════════════════════════════════════════════════════════════════════
--  036 — F45: A CO-MENTOR CAN ANSWER
--
--  ⚠️  031 GAVE A CO-MENTOR A SHARE OF THE MONEY AND NO WAY TO AGREE TO IT.
--
--      `add_co_mentor` wrote a row carrying `accepted_at` and `declined_at`
--      and NOTHING IN THE SCHEMA EVER SET EITHER. So the lead mentor named
--      somebody, that somebody was never asked, and `release_split_payout`
--      paid them anyway — it filtered on `declined_at is null`, which is
--      true of an invitation nobody has seen.
--
--      Two failures were reachable from that, and they pull in opposite
--      directions:
--
--        · pay a stranger a share of a session they never agreed to teach
--        · or exclude them, and hand 100% to the lead after the co-mentor
--          actually taught
--
--      Neither is a default worth picking, so this migration refuses to
--      pick one: AN UNANSWERED INVITATION BLOCKS THE RELEASE. Money does
--      not move while who is owed it is unknown. The admin sees
--      `CO_MENTOR_PENDING`; either the co-mentor answers or the lead
--      withdraws the invitation. Both are one click and both are recorded.
--
--      Same instinct as the non-delivery refund floor: when a money
--      question has a wrong answer in both directions, stop and ask.
--
--  The guard is a TRIGGER ON `payouts`, not a line inside one function.
--  There are two release paths and there may be a third; a guard that
--  lives in the caller protects only the callers somebody remembered.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * The invitee decides. `accepted_at` is set only by their own action, so a
 * lead cannot accept on somebody's behalf.
 */
create or replace function public.respond_to_co_mentor_invite(
  p_session_id uuid, p_accept boolean
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_row public.session_co_mentors%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_row from public.session_co_mentors
   where session_id = p_session_id and mentor_id = v_uid;

  if not found then
    raise exception 'NOT_FOUND: no co-mentor invitation for you on that session';
  end if;

  -- Answering twice is not an error, but it must not move the timestamps.
  -- WHEN somebody accepted is evidence in a payout dispute, and a stray
  -- second click would quietly rewrite it.
  if v_row.accepted_at is not null then
    return json_build_object('accepted', true, 'changed', false);
  end if;
  if v_row.declined_at is not null then
    return json_build_object('accepted', false, 'changed', false);
  end if;

  if p_accept then
    update public.session_co_mentors set accepted_at = now()
     where session_id = p_session_id and mentor_id = v_uid;
  else
    update public.session_co_mentors set declined_at = now()
     where session_id = p_session_id and mentor_id = v_uid;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'mentor',
          case when p_accept then 'co_mentor.accepted' else 'co_mentor.declined' end,
          'session', p_session_id::text,
          'co-mentor responded to an invitation',
          json_build_object('share_bps', v_row.share_bps)::jsonb);

  return json_build_object('accepted', p_accept, 'changed', true);
end;
$$;

/**
 * The lead withdraws an invitation.
 *
 * Required BECAUSE the release is now blocked by an unanswered one: without
 * a way to take it back, a single co-mentor who never opens the app would
 * freeze every learner's payout on that session indefinitely. The guard
 * would have created a deadlock instead of a decision.
 *
 * Refused once accepted — at that point it is an agreement about money, and
 * deleting it unilaterally is the lead choosing to keep somebody else's
 * share. That is a support conversation, not a button.
 */
create or replace function public.remove_co_mentor(
  p_session_id uuid, p_mentor_id uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_row public.session_co_mentors%rowtype;
  v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  select * into v_row from public.session_co_mentors
   where session_id = p_session_id and mentor_id = p_mentor_id;
  if not found then raise exception 'NOT_FOUND: not a co-mentor on that session'; end if;

  if v_row.accepted_at is not null then
    raise exception 'CONFLICT: an accepted co-mentor cannot be removed unilaterally';
  end if;

  delete from public.session_co_mentors
   where session_id = p_session_id and mentor_id = p_mentor_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'mentor', 'co_mentor.removed', 'session', p_session_id::text,
          'lead withdrew a co-mentor invitation',
          json_build_object('mentor_id', p_mentor_id, 'share_bps', v_row.share_bps)::jsonb);
end;
$$;

/**
 * ⚠️  THE GUARD THIS MIGRATION EXISTS FOR.
 *
 *     A pending invitation is not a small inconsistency — it is not knowing
 *     who the money belongs to. Raised before any payout row is written, by
 *     every path, because it is a trigger rather than a line in a caller.
 */
create or replace function public.assert_no_pending_co_mentor() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_pending int;
begin
  select count(*) into v_pending
    from public.session_co_mentors
   where session_id = new.session_id
     and accepted_at is null
     and declined_at is null;

  if v_pending > 0 then
    raise exception
      'CO_MENTOR_PENDING: % co-mentor invitation(s) unanswered on this session; they must accept or the lead must withdraw the invitation before funds are released',
      v_pending;
  end if;

  return new;
end;
$$;

create trigger trg_no_pending_co_mentor
before insert on public.payouts
for each row execute function public.assert_no_pending_co_mentor();

-- ═══════════════════════════════════════════════════════════════════════
--  The split filter narrows from "not declined" to "accepted".
--
--  031's body is reproduced verbatim apart from that. It is the function
--  that carried the per-session/per-order bug, so it is copied rather than
--  reasoned about — every guard against re-running it must survive intact.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.release_split_payout(
  p_order_id uuid, p_tranche int default 1
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.sessions%rowtype;
  v_available int;
  v_paid_out  int;
  v_co_total  int;
  v_lead_bps  int;
  v_allocated int := 0;
  v_results json[] := '{}';
  r record;
  v_share int;
  v_id uuid;
begin
  perform public.require_scope('finance');

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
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
       and d.status in ('gathering', 'open')
  ) then
    raise exception 'DISPUTE_OPEN: this tranche is disputed';
  end if;

  -- ⚠️  ACCEPTED, not merely "not declined". An unanswered invitation no
  --     longer earns a share; the trigger on `payouts` stops the release
  --     outright while one is outstanding, so this can never silently
  --     redirect a pending co-mentor's money to the lead.
  select coalesce(sum(share_bps), 0) into v_co_total
    from public.session_co_mentors
   where session_id = v_order.session_id and accepted_at is not null;

  -- No co-mentors: this is an ordinary release, and there is exactly one
  -- implementation of that.
  if v_co_total = 0 then
    return public.release_payout(p_order_id, p_tranche);
  end if;

  v_lead_bps := 10000 - v_co_total;
  if v_lead_bps <= 0 then raise exception 'SHARES_MUST_TOTAL_10000'; end if;

  -- PER ORDER, and including `failed` — the 020 fix, restated because this
  -- is a second release path and it must not be the one that regresses.
  select coalesce(sum(amount_paise), 0) into v_paid_out
    from public.payouts
   where order_id = v_order.id
     and status in ('pending', 'processing', 'paid', 'failed');

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  -- Co-mentors first, each a floor division.
  for r in
    select mentor_id, share_bps
      from public.session_co_mentors
     where session_id = v_order.session_id and accepted_at is not null
     order by mentor_id
  loop
    v_share := (v_available::bigint * r.share_bps / 10000)::int;
    if v_share > 0 then
      if not exists (
        select 1 from public.payout_accounts
         where user_id = r.mentor_id and kyc_status = 'verified'
      ) then
        raise exception 'KYC_REQUIRED';
      end if;

      insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
      values (r.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)
      returning id into v_id;

      v_allocated := v_allocated + v_share;
      v_results := v_results || json_build_object(
        'mentor_id', r.mentor_id, 'payout_id', v_id, 'amount_paise', v_share
      );
    end if;
  end loop;

  -- The lead takes their share PLUS the rounding remainder, so the total
  -- allocated equals what was available exactly.
  v_share := v_available - v_allocated;
  if v_share > 0 then
    if not exists (
      select 1 from public.payout_accounts
       where user_id = v_order.mentor_id and kyc_status = 'verified'
    ) then
      raise exception 'KYC_REQUIRED';
    end if;

    insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche)
    values (v_order.mentor_id, v_order.session_id, v_order.id, v_share, p_tranche)
    returning id into v_id;

    v_allocated := v_allocated + v_share;
    v_results := v_results || json_build_object(
      'mentor_id', v_order.mentor_id, 'payout_id', v_id, 'amount_paise', v_share
    );
  end if;

  -- Belt and braces. If this ever fires, the arithmetic above is wrong and
  -- the transaction must not commit.
  if v_allocated > v_available then
    raise exception 'CONFLICT: split exceeded the available amount';
  end if;

  update public.payment_orders
     set status = 'released', updated_at = now()
   where id = v_order.id;

  return json_build_object(
    'released_paise', v_allocated,
    'splits', to_json(v_results)
  );
end;
$$;

-- ── Read projections ───────────────────────────────────────────────────
-- 028's read policy already lets an invited mentor see their own row, but a
-- useful invite list needs the session title and the lead's name, which
-- that policy does not grant. Security-definer projection, as with
-- `get_public_mentor`: RLS grants whole rows and cannot select columns.

create or replace function public.my_co_mentor_invites()
returns table (
  session_id uuid, title text, vertical_key text, scheduled_at timestamptz,
  session_timezone text, lead_name text, share_bps int,
  accepted_at timestamptz, declined_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, s.vertical_key, s.scheduled_at, s.timezone,
         p.full_name, cm.share_bps, cm.accepted_at, cm.declined_at
    from public.session_co_mentors cm
    join public.sessions s on s.id = cm.session_id
    join public.profiles p on p.id = s.mentor_id
   where cm.mentor_id = auth.uid()
   -- Unanswered first: it is the only row that needs an action.
   order by (cm.accepted_at is not null or cm.declined_at is not null),
            s.scheduled_at;
$$;

create or replace function public.session_co_mentor_roster(p_session_id uuid)
returns table (
  mentor_id uuid, mentor_name text, share_bps int,
  accepted_at timestamptz, declined_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select cm.mentor_id, p.full_name, cm.share_bps, cm.accepted_at, cm.declined_at
    from public.session_co_mentors cm
    join public.profiles p on p.id = cm.mentor_id
   where cm.session_id = p_session_id
     and (
       exists (
         select 1 from public.sessions s
          where s.id = p_session_id and s.mentor_id = auth.uid()
       )
       or cm.mentor_id = auth.uid()
     )
   order by p.full_name;
$$;

-- `enableCoTeaching` already exists from 031, and stays OFF. It changes who
-- gets paid, so it does not switch itself on by being deployed.
