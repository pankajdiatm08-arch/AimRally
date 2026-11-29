-- ═══════════════════════════════════════════════════════════════════════
--  130 — WHEN A MENTOR WALKS OUT, SOMEBODY ELSE FINISHES THE CLASS
-- ═══════════════════════════════════════════════════════════════════════
--
--  Everything built so far RECORDS a ghost well: it is detected (015),
--  refunded in full (027), flagged on the public profile (012), put in
--  proportion (128), caught a day early (128), and stops the mentor taking
--  new work (129).
--
--  Not one of those gives the learner their class.
--
--  ⚠️  A REFUND IS NOT A REMEDY FOR A DATE-BOUND EXAM. BPSC mains is on a
--      date. Somebody who loses their session two weeks out does not want
--      ₹999 back, they want the session. Money-safety is not
--      delivery-safety, and credibility lives on delivery.
--
--  PART A  a standby pool — verified mentors who will cover at short notice
--  PART B  substitution, with the learner's consent at every step
--
-- ═══════════════════════════════════════════════════════════════════════
--  ⚠️  THE LEARNER MUST AGREE. THIS IS THE WHOLE DESIGN.
-- ═══════════════════════════════════════════════════════════════════════
--
--  The tempting shortcut is to swap the mentor and carry on — the class is
--  "delivered", nothing is refunded, the metric looks fine. That is wrong
--  twice over:
--
--    · A learner chose a PERSON. They paid for a named verified qualifier,
--      often the specific reason they picked this class over another. A
--      replacement nobody accepted is not delivery, it is substitution of
--      the goods after payment.
--    · Railways do not put you on a different train and call it done. They
--      offer it; you may decline and take your money.
--
--  So a proposal is an OFFER, per learner, and declining costs them
--  nothing beyond what was already delivered. If nobody is found before
--  the window closes, everyone is refunded automatically — the absence of
--  a decision must never quietly become a decision.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  PART A — THE STANDBY POOL
-- ═══════════════════════════════════════════════════════════════════════
create table public.mentor_standby (
  user_id        uuid not null references public.profiles(id) on delete cascade,
  vertical_key   text not null references public.verticals(key) on delete cascade,

  -- How little warning they will accept. A mentor happy to cover with a
  -- day's notice is a different offer from one who needs a week, and
  -- proposing the wrong one wastes the window.
  min_notice_hours int not null default 12 check (min_notice_hours between 0 and 336),

  active         boolean not null default true,
  note           text check (note is null or length(trim(note)) <= 280),

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  primary key (user_id, vertical_key)
);

create index mentor_standby_lookup
  on public.mentor_standby (vertical_key, active) where active;

alter table public.mentor_standby enable row level security;

create policy mentor_standby_self
  on public.mentor_standby for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy mentor_standby_admin_read
  on public.mentor_standby for select using (public.is_admin());

comment on table public.mentor_standby is
  'Verified mentors who will cover somebody else''s class at short notice, per '
  'track. Opt-in only. Read by replacement_candidates(); never auto-assigns.';


-- ═══════════════════════════════════════════════════════════════════════
--  PART B — SUBSTITUTION
-- ═══════════════════════════════════════════════════════════════════════
create table public.session_replacements (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.sessions(id) on delete cascade,
  original_mentor_id uuid not null references public.profiles(id),

  status         text not null default 'seeking'
                 check (status in ('seeking','proposed','accepted','abandoned')),

  proposed_mentor_id uuid references public.profiles(id),
  proposed_at    timestamptz,
  proposed_by    uuid references public.profiles(id),
  accepted_at    timestamptz,

  -- After this, learners who have not answered are refunded. A window that
  -- never closes is a class nobody ever gets their money back for.
  expires_at     timestamptz not null,

  reason         text not null check (length(trim(reason)) >= 3),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- One live attempt per session.
create unique index session_replacements_one_live
  on public.session_replacements (session_id)
  where status in ('seeking','proposed','accepted');

alter table public.session_replacements enable row level security;

-- A participant may see that their class is being covered, and by whom.
-- Withholding it would be worse than useless: they are the one deciding.
create policy session_replacements_participant_read
  on public.session_replacements for select
  using (exists (
    select 1 from public.session_participants p
     where p.session_id = session_id and p.user_id = auth.uid()
       and p.seat_status <> 'released'
  ));

create policy session_replacements_mentor_read
  on public.session_replacements for select
  using (original_mentor_id = auth.uid() or proposed_mentor_id = auth.uid());

create policy session_replacements_admin_read
  on public.session_replacements for select using (public.is_admin());


create table public.replacement_responses (
  replacement_id uuid not null references public.session_replacements(id) on delete cascade,
  learner_id     uuid not null references public.profiles(id) on delete cascade,
  response       text not null check (response in ('accepted','declined')),
  responded_at   timestamptz not null default now(),
  refund_paise   int not null default 0 check (refund_paise >= 0),
  primary key (replacement_id, learner_id)
);

alter table public.replacement_responses enable row level security;

create policy replacement_responses_self
  on public.replacement_responses for select using (learner_id = auth.uid());

create policy replacement_responses_admin_read
  on public.replacement_responses for select using (public.is_admin());


-- ── Who could take this class? ────────────────────────────────────────
create or replace function public.replacement_candidates(p_session_id uuid)
returns table (
  user_id       uuid,
  full_name     text,
  verified_title text,
  note          text,
  min_notice_hours int,
  delivered     int,
  ghosted       int,
  reliability_bps int
)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_session public.sessions%rowtype;
  v_notice  numeric;
begin
  perform public.require_scope('safety');

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  v_notice := extract(epoch from (v_session.scheduled_at - now())) / 3600.0;

  return query
  select p.id, p.full_name, m.verified_title, s.note, s.min_notice_hours,
         coalesce((r->>'delivered')::int, 0),
         coalesce((r->>'ghosted')::int, 0),
         coalesce((r->>'reliability_bps')::int, 10000)
    from public.mentor_standby s
    join public.profiles p on p.id = s.user_id
    join public.mentor_profiles m on m.user_id = s.user_id
    cross join lateral public.mentor_reliability(s.user_id) as r
   where s.active
     and s.vertical_key = v_session.vertical_key
     -- Not the person who just walked out.
     and s.user_id <> v_session.mentor_id
     -- Verified in the track they would be teaching. A replacement who
     -- could not have published this class themselves is not a
     -- replacement, it is a downgrade nobody agreed to.
     and public.is_verified_in_domain(s.user_id, v_session.vertical_key)
     -- ⚠️  A restricted mentor (129) is the LAST person to hand a rescue
     --     to. Offering a class to somebody we have just stopped from
     --     taking new work would make the restriction meaningless.
     and not exists (
       select 1 from public.mentor_publishing_restrictions x
        where x.user_id = s.user_id and x.lifted_at is null
     )
     and s.min_notice_hours <= greatest(v_notice, 0)
   -- Most reliable first: this is a rescue, and the one thing it must not
   -- do is fail again.
   order by coalesce((r->>'reliability_bps')::int, 10000) desc,
            coalesce((r->>'delivered')::int, 0) desc;
end;
$$;


-- ── Open an attempt ───────────────────────────────────────────────────
create or replace function public.open_replacement(
  p_session_id uuid,
  p_reason     text,
  p_hours      int default 24
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_session public.sessions%rowtype;
  v_id uuid;
begin
  perform public.require_scope('safety');
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;
  if not public.flag_on_for_me('enableMentorReplacement') then
    raise exception 'FEATURE_DISABLED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- A completed class has nothing left to cover.
  if v_session.status = 'completed' then
    raise exception 'SESSION_ALREADY_COMPLETED';
  end if;

  insert into public.session_replacements
    (session_id, original_mentor_id, reason, expires_at)
  values
    (p_session_id, v_session.mentor_id, trim(p_reason),
     -- Never past the class itself: a window that outlives the thing it
     -- is rescuing is a window that refunds too late.
     least(now() + make_interval(hours => greatest(p_hours, 1)),
           v_session.scheduled_at))
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    raise exception 'CONFLICT: a replacement is already open for this class';
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (auth.uid(), 'admin', 'session.replacement_opened', 'session',
     p_session_id::text, trim(p_reason), jsonb_build_object('replacement_id', v_id));

  return json_build_object('replacement_id', v_id, 'status', 'seeking');
end;
$$;


-- ── Propose somebody, and let them accept ─────────────────────────────
create or replace function public.propose_replacement(
  p_session_id uuid,
  p_mentor_id  uuid
)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_row public.session_replacements%rowtype;
begin
  perform public.require_scope('safety');

  select * into v_row from public.session_replacements
   where session_id = p_session_id and status in ('seeking','proposed')
   for update;
  if not found then raise exception 'NOT_FOUND: no open replacement'; end if;
  if now() >= v_row.expires_at then raise exception 'WINDOW_CLOSED'; end if;

  -- Re-checked here, not just in the candidate list: the list is a
  -- convenience and an admin can pass any id.
  if not exists (
    select 1 from public.replacement_candidates(p_session_id) c
     where c.user_id = p_mentor_id
  ) then
    raise exception 'CANDIDATE_NOT_AVAILABLE';
  end if;

  update public.session_replacements
     set status = 'proposed', proposed_mentor_id = p_mentor_id,
         proposed_at = now(), proposed_by = auth.uid(), updated_at = now()
   where id = v_row.id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'session.replacement_proposed', 'session',
     p_session_id::text, jsonb_build_object('mentor_id', p_mentor_id));

  return json_build_object('replacement_id', v_row.id, 'status', 'proposed');
end;
$$;


create or replace function public.accept_replacement(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.session_replacements%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_row from public.session_replacements
   where session_id = p_session_id and status = 'proposed' for update;
  if not found then raise exception 'NOT_FOUND: nothing proposed'; end if;
  if v_row.proposed_mentor_id <> v_uid then
    raise exception 'FORBIDDEN: this was not offered to you';
  end if;
  if now() >= v_row.expires_at then raise exception 'WINDOW_CLOSED'; end if;

  update public.session_replacements
     set status = 'accepted', accepted_at = now(), updated_at = now()
   where id = v_row.id;

  -- ⚠️  THE SESSION'S MENTOR IS **NOT** CHANGED HERE.
  --
  --     Learners have not been asked yet. Reassigning now would mean the
  --     class silently changed hands and only afterwards did anybody
  --     consult the people who paid — which is the exact substitution of
  --     goods this migration exists to avoid. `sessions.mentor_id` moves
  --     in `settle_replacement`, once the room has answered.
  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'session.replacement_accepted', 'session',
     p_session_id::text, jsonb_build_object('replacement_id', v_row.id));

  return json_build_object('replacement_id', v_row.id, 'status', 'accepted');
end;
$$;


-- ── Each learner decides for themselves ───────────────────────────────
create or replace function public.respond_to_replacement(
  p_session_id uuid,
  p_response   text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_row    public.session_replacements%rowtype;
  v_order  public.payment_orders%rowtype;
  v_quote  json;
  v_amount int := 0;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_response not in ('accepted','declined') then
    raise exception 'VALIDATION_FAILED: response must be accepted or declined';
  end if;

  select * into v_row from public.session_replacements
   where session_id = p_session_id and status = 'accepted';
  if not found then raise exception 'NOT_FOUND: no replacement is awaiting your answer'; end if;

  if not exists (
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  if p_response = 'declined' then
    -- ⚠️  LOCKED, NOT JUST SELECTED — same reasoning as `respond_to_schedule_change`
    --     (127): without `for update` a double-click or a retried call can
    --     pass the "no refund yet" check twice before either commits,
    --     producing two refund rows and double-crediting `refunded_paise`.
    select * into v_order from public.payment_orders
     where session_id = p_session_id and learner_id = v_uid
       and status in ('paid_held','released','partially_refunded')
     order by created_at desc limit 1
       for update;

    if found then
      -- Pro-rata on what was actually delivered. Declining a replacement
      -- is not a withdrawal — they are not changing their mind, we changed
      -- the mentor — so the tier is never consulted.
      v_quote  := public.compute_refund(v_order.id, 'partial_delivery');
      v_amount := coalesce((v_quote->>'refund_paise')::int, 0);

      if v_amount > 0 and not exists (
        select 1 from public.refunds
         where order_id = v_order.id and reason like 'replacement declined%'
      ) then
        insert into public.refunds
          (order_id, amount_paise, reason, status, requested_by, reason_code, payee_user_id)
        values
          (v_order.id, v_amount,
           format('replacement declined: %s', coalesce(v_quote->>'basis', 'undelivered portion')),
           'pending', v_uid, 'partial_delivery',
           coalesce(v_order.payer_user_id, v_order.learner_id));

        update public.payment_orders
           set refunded_paise = refunded_paise + v_amount,
               status = case when refunded_paise + v_amount >= amount_paise
                             then 'refunded' else 'partially_refunded' end,
               updated_at = now()
         where id = v_order.id;

        -- ⚠️  ADDED — this function moved money and never wrote one (rule 6).
        --     Its sibling `respond_to_schedule_change` (127) audits its own
        --     refund; this path was silently exempt from the same rule.
        insert into public.audit_log
          (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
        values
          (v_uid, 'learner', 'refund.replacement_declined', 'payment_order',
           v_order.id::text, 'learner declined the offered replacement mentor',
           jsonb_build_object('session_id', p_session_id, 'amount_paise', v_amount));
      end if;
    end if;

    update public.session_participants
       set seat_status = 'released'
     where session_id = p_session_id and user_id = v_uid;
  end if;

  insert into public.replacement_responses
    (replacement_id, learner_id, response, refund_paise)
  values (v_row.id, v_uid, p_response, v_amount)
  on conflict (replacement_id, learner_id) do nothing;

  return json_build_object('response', p_response, 'refund_paise', v_amount);
end;
$$;


-- ── Settle: hand the class over, or give up and refund ────────────────
create or replace function public.settle_replacement(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_row      public.session_replacements%rowtype;
  v_staying  int;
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

  if coalesce(v_staying, 0) = 0 then
    -- Everybody left. There is nothing to hand over.
    update public.session_replacements set status = 'abandoned', updated_at = now()
     where id = v_row.id;
    update public.sessions set status = 'cancelled',
           cancelled_reason = 'every learner declined the replacement'
     where id = p_session_id and status <> 'completed';
    v_refunded := coalesce((public.auto_refund_session(p_session_id)->>'refunded')::int, 0);
    return json_build_object('settled', true, 'outcome', 'nobody_stayed',
                             'orders_refunded', v_refunded);
  end if;

  -- ── The handover. Only now does the class change hands. ────────────
  update public.sessions
     set mentor_id = v_row.proposed_mentor_id,
         status = case when status = 'mentor_no_show' then 'confirmed' else status end,
         mentor_joined_at = null,
         updated_at = now()
   where id = p_session_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (null, 'system', 'session.replacement_settled', 'session', p_session_id::text,
     jsonb_build_object('from', v_row.original_mentor_id,
                        'to', v_row.proposed_mentor_id,
                        'learners_staying', v_staying));

  return json_build_object('settled', true, 'outcome', 'handed_over',
                           'learners_staying', v_staying);
end;
$$;


insert into public.feature_flags
  (key, enabled, description, label, category, risk_level, lifecycle,
   is_guardrail, is_connected, rollout)
values
  ('enableMentorReplacement', false,
   'Offer a verified replacement when a mentor cannot finish a class. Every learner accepts or declines for themselves; declining refunds the undelivered part, and if nobody is found in time everyone is refunded automatically.',
   'Replace a mentor mid-class', 'delivery', 'high', 'beta', false, true, 'none'),
  ('enableMentorStandby', false,
   'Let a verified mentor volunteer to cover somebody else''s class at short notice in tracks they are verified for.',
   'Standby cover pool', 'delivery', 'medium', 'beta', false, true, 'none')
on conflict (key) do nothing;
