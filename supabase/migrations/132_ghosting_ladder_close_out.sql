-- ═══════════════════════════════════════════════════════════════════════
--  132 — CLOSING OUT THE GHOSTING LADDER
-- ═══════════════════════════════════════════════════════════════════════
--  Three fixes, all found by sweeping every persona against every seeded
--  session (src/lib/db/personaMatrix.test.ts) rather than by reading code.
--
--  ── A. A MENTOR COULD CANCEL THEIR OWN NO-SHOW AND ERASE IT ──────────
--
--  ⚠️  THIS DEFEATED THE RELIABILITY DENOMINATOR BUILT IN 128.
--
--      `mentor_reliability()` counts ghosted = sessions with status
--      'mentor_no_show'. `cancel_session` blocked 'completed', 'cancelled'
--      and 'not_held' — but NOT 'mentor_no_show'. So the mentor who
--      ghosted could call cancel_session on their own flagged session and:
--
--        · status 'mentor_no_show' → 'cancelled', so ghosted drops by one
--        · committed drops too, so reliability_bps goes UP
--        · committed can fall under the 5-session floor, which hides the
--          statistic from learners altogether
--        · and `v_penalised` is `status in ('confirmed','live')`, so
--          no abandonment flag is raised either
--
--      The transition itself is legitimate and must stay — 015's state
--      machine allows mentor_no_show → cancelled on purpose (line 120),
--      and 130's `settle_replacement` relies on the state being movable.
--      What was missing is WHO may make it.
--
--      015 already answers that for the sibling transition. Line 498:
--
--        -- Only an admin, resolving a contest, may complete a flagged
--        -- no-show.
--        if v_session.status = 'mentor_no_show' and not public.is_admin()
--
--      `mentor_no_show → completed` requires an admin; `mentor_no_show →
--      cancelled` did not. That asymmetry was the whole bug. Both are an
--      adjudication of a contested no-show, so both need the same guard.
--
--  ── B. A PRICE QUOTE FOR A SESSION THAT DOES NOT EXIST ───────────────
--
--  `remaining_chapter_quote` aggregates over `session_chapter_plan` with
--  no existence check, so an unknown or mistyped id returned
--  {amount_paise: 0, chapters: 0} — a confident wrong answer instead of an
--  error. A caller renders that as "nothing left to pay". Its sibling
--  `quote_remaining_chapters`, the one that actually takes the money, has
--  always raised NOT_FOUND here. The two must agree.
--
--  ── C. "EVERYBODY LEFT" IS NOT THE SAME AS "THE POOL COLLAPSED" ──────
--
--  `settle_replacement` cancelled and refunded only when v_staying = 0.
--  But a pooled class priced for a floor of five does not work with one
--  learner: the remaining learner is paying a group rate for something
--  that is no longer a group. Below the floor, the class did not really
--  survive the handover, so it is cancelled and refunded on the same rule
--  as the empty case — the railway rule the product already follows: if
--  the class does not happen, the money goes back.
-- ═══════════════════════════════════════════════════════════════════════

-- ── A ─────────────────────────────────────────────────────────────────
create or replace function public.cancel_session(
  p_session_id uuid,
  p_reason     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_session   public.sessions%rowtype;
  v_notice    numeric(8,2);
  v_penalised boolean;
begin
  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.mentor_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN: only the mentor or an admin may cancel';
  end if;

  if v_session.status = 'completed' then
    raise exception 'SESSION_ALREADY_COMPLETED';
  end if;
  if v_session.status in ('cancelled','not_held') then
    raise exception 'SESSION_CANCELLED: already cancelled';
  end if;

  -- ⚠️  THE FIX. Mirrors the guard `confirm_session_delivery` has always
  --     had on the sibling transition: only an admin, resolving a
  --     contest, may move a flagged no-show. Without this the mentor who
  --     ghosted could overwrite the record of it and raise their own
  --     reliability score. SESSION_NO_SHOW is the same code the sibling
  --     raises, so the UI already knows how to say this.
  if v_session.status = 'mentor_no_show' and not public.is_admin() then
    raise exception 'SESSION_NO_SHOW: a flagged no-show is closed out by staff, not by cancelling it';
  end if;

  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  v_notice    := extract(epoch from (v_session.scheduled_at - now())) / 3600.0;
  v_penalised := v_session.status in ('confirmed','live');

  insert into public.session_schedule_changes
    (session_id, changed_by, kind, old_starts_at, new_starts_at, reason, notice_hours, late)
  values
    (p_session_id, v_uid, 'cancel', v_session.scheduled_at, null, p_reason,
     greatest(v_notice, 0), v_notice < 24);

  update public.sessions
     set status = 'cancelled', cancelled_at = now(),
         cancelled_by = v_uid, cancelled_reason = p_reason
   where id = p_session_id;

  update public.session_participants
     set seat_status = 'released'
   where session_id = p_session_id;

  if v_penalised then
    update public.mentor_profiles
       set abandonment_flags = abandonment_flags + 1
     where user_id = v_session.mentor_id;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid,
     case when v_uid = v_session.mentor_id then 'mentor' else 'admin' end,
     'session.cancelled', 'session', p_session_id::text, p_reason,
     json_build_object('penalised', v_penalised,
                       'on_behalf_of_mentor', v_uid <> v_session.mentor_id,
                       'notice_hours', round(v_notice, 2))::jsonb);

  return json_build_object(
    'session_id', p_session_id,
    'abandonment_flagged', v_penalised
  );
end;
$$;

-- ── B ─────────────────────────────────────────────────────────────────
-- plpgsql rather than sql now: it has to raise, and a `stable sql`
-- function aggregating to zero rows cannot tell "no chapters left" from
-- "no such session".
create or replace function public.remaining_chapter_quote(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public stable as $$
declare
  v_quote json;
begin
  if not exists (select 1 from public.sessions where id = p_session_id) then
    raise exception 'NOT_FOUND: no such session';
  end if;

  select json_build_object(
    'amount_paise', coalesce(sum(price_paise), 0),
    'chapters', count(*),
    'chapter_ids', coalesce(json_agg(chapter_id order by sort_order), '[]'::json),
    'titles', coalesce(json_agg(title order by sort_order), '[]'::json)
  )
    into v_quote
    from public.session_chapter_plan(p_session_id)
   where ends_at > now();

  return v_quote;
end;
$$;

-- ── C ─────────────────────────────────────────────────────────────────
create or replace function public.settle_replacement(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_row      public.session_replacements%rowtype;
  v_staying  int;
  v_floor    int;
  v_refunded int := 0;
  r record;
begin
  select * into v_row from public.session_replacements
   where session_id = p_session_id and status in ('seeking','proposed','accepted')
   for update;
  if not found then return json_build_object('settled', false, 'reason', 'nothing open'); end if;

  -- ── Nobody took it in time → everybody gets their money back. ──────
  if v_row.status <> 'accepted' and now() >= v_row.expires_at then
    update public.session_replacements
       set status = 'abandoned', updated_at = now() where id = v_row.id;
    update public.sessions set status = 'cancelled',
           cancelled_reason = 'no replacement was found in time'
     where id = p_session_id and status <> 'completed';

    v_refunded := coalesce((public.auto_refund_session(p_session_id)->>'refunded')::int, 0);

    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (null, 'system', 'session.replacement_abandoned', 'session',
       p_session_id::text, jsonb_build_object('orders_refunded', v_refunded));

    return json_build_object('settled', true, 'outcome', 'abandoned',
                             'orders_refunded', v_refunded);
  end if;

  if v_row.status <> 'accepted' then
    return json_build_object('settled', false, 'reason', 'still seeking');
  end if;

  -- ── Somebody accepted. Has the room answered? ──────────────────────
  -- Silence is NOT consent: an unanswered seat blocks the handover until
  -- the window closes, and then declines by default.
  if now() < v_row.expires_at and exists (
    select 1 from public.session_participants p
     where p.session_id = p_session_id and p.seat_status <> 'released'
       and not exists (
         select 1 from public.replacement_responses rr
          where rr.replacement_id = v_row.id and rr.learner_id = p.user_id)
  ) then
    return json_build_object('settled', false, 'reason', 'waiting on learners');
  end if;

  -- Anyone who never answered is treated as declining, and refunded.
  for r in
    select p.user_id from public.session_participants p
     where p.session_id = p_session_id and p.seat_status <> 'released'
       and not exists (
         select 1 from public.replacement_responses rr
          where rr.replacement_id = v_row.id and rr.learner_id = p.user_id)
  loop
    insert into public.replacement_responses (replacement_id, learner_id, response)
    values (v_row.id, r.user_id, 'declined')
    on conflict do nothing;
    update public.session_participants set seat_status = 'released'
     where session_id = p_session_id and user_id = r.user_id;
  end loop;

  select count(*) into v_staying
    from public.session_participants
   where session_id = p_session_id and seat_status <> 'released';

  select coalesce(floor_learners, 1) into v_floor
    from public.sessions where id = p_session_id;

  -- ⚠️  BELOW THE FLOOR IS A COLLAPSE, NOT A SMALLER CLASS. Previously
  --     this branch fired only at exactly zero, so a pool priced for five
  --     could hand over to a replacement with one learner left in it —
  --     who then pays a group rate for what is no longer a group. The
  --     floor is the number the class was sold on, so it is the number
  --     that decides whether the class survived the handover.
  if coalesce(v_staying, 0) < greatest(coalesce(v_floor, 1), 1) then
    update public.session_replacements set status = 'abandoned', updated_at = now()
     where id = v_row.id;
    update public.sessions set status = 'cancelled',
           cancelled_reason = case
             when coalesce(v_staying, 0) = 0
               then 'every learner declined the replacement'
             else 'too few learners stayed for the class to run'
           end
     where id = p_session_id and status <> 'completed';

    -- Everyone still holding a seat is released too: the class is off.
    update public.session_participants set seat_status = 'released'
     where session_id = p_session_id and seat_status <> 'released';

    v_refunded := coalesce((public.auto_refund_session(p_session_id)->>'refunded')::int, 0);
    return json_build_object(
      'settled', true,
      'outcome', case when coalesce(v_staying, 0) = 0
                      then 'nobody_stayed' else 'below_floor' end,
      'learners_staying', coalesce(v_staying, 0),
      'floor', greatest(coalesce(v_floor, 1), 1),
      'orders_refunded', v_refunded);
  end if;

  -- ── The handover. Only now does the class change hands. ────────────
  update public.sessions
     set mentor_id = v_row.proposed_mentor_id,
         status = case when status = 'mentor_no_show' then 'confirmed' else status end,
         mentor_joined_at = null,
         updated_at = now()
   where id = p_session_id;

  -- Deliberately NOT marking the replacement row terminal here. The check
  -- constraint on session_replacements.status permits only
  -- ('seeking','proposed','accepted','abandoned') — there is no 'settled'
  -- value, and inventing one in this migration would mean altering the
  -- constraint for no behavioural gain. Re-running settle on an already
  -- handed-over class re-applies the same UPDATE with the same
  -- mentor_id, so it is idempotent as it stands.
  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (null, 'system', 'session.replacement_settled', 'session', p_session_id::text,
     jsonb_build_object('from', v_row.original_mentor_id,
                        'to', v_row.proposed_mentor_id,
                        'learners_staying', v_staying,
                        'floor', greatest(coalesce(v_floor, 1), 1)));

  return json_build_object('settled', true, 'outcome', 'handed_over',
                           'learners_staying', v_staying);
end;
$$;
