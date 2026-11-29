-- ═══════════════════════════════════════════════════════════════════════
-- 266 · PAYMENT STAGES ARE AUTHORED THROUGH THEIR OWN CONTROLS ·
--       NO REFUND PATH LOOKS PAST WHAT IS ALREADY ON ITS WAY ·
--       TDS IS READ ON THE INDIAN CALENDAR
-- ═══════════════════════════════════════════════════════════════════════
--
-- ── A · NOTHING IN THE PRODUCT COULD DECLARE A PAYMENT STAGE ───────────
--
-- Verified before anything here was written:
--
--   · No RPC and no repository creates `session_deliverables` rows. The
--     only route touching them marks one delivered
--     (src/app/api/sessions/[id]/milestones/[deliverableId]/complete);
--     `disputesRepo.milestones` only reads (repositories/disputes.ts:131).
--     258's own header says so (258:42-46). Stages existed in seed data.
--   · `deliverables_mentor_write` (018:124-134) is FOR ALL, so the one
--     way a partner could have declared a stage was writing the table over
--     REST: no audit row, no limit, no lock once learners had paid, and a
--     stage could be deleted the day before the class while its tranche
--     plan (040:79-81 counts distinct tranches) had already been sold.
--
-- THE FEATURE, behind `enablePaymentStageAuthoring`, SHIPPED OFF
-- (`rollout = 'none'`):
--
--   add_payment_stage(class, label, part?, reason?)
--   rename_payment_stage(stage, label, reason?)
--   move_payment_stage(stage, position, reason?)
--   remove_payment_stage(stage, reason?)
--   link_payment_stage_part(stage, part | null, reason?)
--   payment_stage_authoring_state(class)          -- what may still change
--
--   WHO. The class's own partner (`sessions.mentor_id`), or finance staff
--   with a written reason of at least 10 characters. Nobody else, and no
--   caller without a JWT: a stage is a promise a person makes.
--
--   THE SHAPE. A stage's tranche IS its position: 1..n, contiguous, the
--   display order (`sort_order = tranche - 1`). At most 12. A label is
--   3 to 120 characters and carries no contact details (216's backstop,
--   because a stage is read before anyone has joined). A part link must
--   be a part of the same class: 258's trigger still decides that.
--
--   WHEN. Frozen once the class has begun (`scheduled_at <= now()` or any
--   status but scheduled/confirmed), mirroring 258's frozen link. Frozen
--   once any stage is delivered or any dispute exists for the class.
--   Once ANY order for the class (or for its series) has money captured
--   (paid_held, released, partially_refunded, charged_back), a stage may
--   still be ADDED and LINKED until the class begins, but not renamed,
--   moved or removed: those change what learners paid for and how the
--   partner's share is split per tranche (040). A fully refunded order
--   holds nothing and locks nothing.
--
--   Every change is audited (`payment_stage.*`, rule 6).
--
--   THE TABLE DOOR CLOSES. A trigger refuses a CLIENT (authenticated,
--   anon: 256's `is_direct_client_write`) inserting, deleting, or changing
--   label / tranche / sort_order / session_id / chapter_id directly. It
--   fires after 258's two triggers (BEFORE triggers fire by name), so a
--   direct mark or a link after the start still gets 258's own refusal.
--   Marking delivered (`completed_at`) and co-teaching (`assigned_to`) are
--   untouched. Definer RPCs, the service role, migrations and seed loads
--   (replica mode) pass. Measured: no code under src/ writes the table.
--
-- ── B · TWO REFUND PATHS IGNORED WHAT WAS ALREADY ON ITS WAY ───────────
--
--   `resolve_dispute` (139:341) refunds `amount - refunded_paise` per order
--   and `exit_flagged_session` (030:552) does the same, both blind to
--   PENDING refunds. Measured consequence, which is not the over-refund
--   reported: the shared primitive nets pending refunds
--   (`queue_refund_intent_internal`, 264:432-438) and RAISES
--   `VALIDATION_FAILED: refund exceeds the unreserved refundable balance`.
--   So no money went out twice, but:
--
--     · a dispute could not be upheld for learners at all while any order
--       on the class had a refund on its way; the whole resolution rolled
--       back, for every learner;
--     · `exit_flagged_session` has been dead for every learner since 264:
--       it calls `request_refund(order, amount, reason)` with no reason
--       code (030:559-562), which 264 refuses to an order's own learner
--       (264:1172-1175, FORBIDDEN). Its seat release rolled back with it.
--
--   Both now refund `order_refund_position(order).unreserved_paise`
--   (264:496): the order's amount less what has been refunded and what is
--   pending, so what is promised plus what is paid can never pass what was
--   paid. The flagged exit calls the primitive directly, keyed
--   `flagged_exit:<class>:<learner>` (the mock's key since 030), and
--   writes its own audit row.
--
-- ── C · TDS READ ITS FINANCIAL YEAR ON THE UTC CALENDAR ────────────────
--
--   264 fixed invoices with `indian_financial_year_at`. TDS still read
--   the session calendar in four places:
--     · compute_payout_tds (021:383) the year whose threshold is crossed,
--       and (021:388) the date the TDS rate is looked up on;
--     · apply_payout_tds (203:93) the year stamped on the ledger row, and
--       (203:121-122) the rate in force;
--     · earnings_statement (194:88, 117, 148) which year a payout belongs
--       to (`paid_at::date`, a UTC date on Supabase).
--   A payout paid at 00:15 IST on 1 April belonged to the year that had
--   just ended. All four now read Asia/Kolkata. Ledger rows already written
--   are not touched.
--
-- ── FUNCTIONS ──────────────────────────────────────────────────────────
--
--   new   payment_stage_gate()                              private
--   new   payment_stage_actor(uuid, text)                   private
--   new   payment_stage_locks(uuid)                         private
--   new   payment_stage_lock_refusal(json, text)            private, pure
--   new   payment_stage_label_refusal(text)                 private, pure
--   new   payment_stage_snapshot(uuid)                      private
--   new   renumber_payment_stages(uuid, uuid[])             private
--   new   add_payment_stage(uuid, text, uuid, text)         authenticated
--   new   rename_payment_stage(uuid, text, text)            authenticated
--   new   move_payment_stage(uuid, integer, text)           authenticated
--   new   remove_payment_stage(uuid, text)                  authenticated
--   new   link_payment_stage_part(uuid, uuid, text)         authenticated
--   new   payment_stage_authoring_state(uuid)               authenticated
--   new   payment_stage_direct_write_refusal(text, jsonb, jsonb)  pure; the
--         non-definer trigger calls it AS THE CLIENT, so clients keep EXECUTE
--   new   refuse_direct_payment_stage_writes()              trigger, NOT definer
--   266   resolve_dispute(uuid, text, text)                 body from 139
--   266   exit_flagged_session(uuid)                        body from 030
--   266   compute_payout_tds(uuid, integer)                 body from 021
--   266   apply_payout_tds(uuid)                            body from 203
--   266   earnings_statement(uuid, text)                    body from 194
--
-- Redefinitions keep their grants (create or replace). New functions are
-- revoked from anon and authenticated BY NAME, because Supabase grants new
-- functions to both separately (225).
--
-- ── PROOFS ─────────────────────────────────────────────────────────────
--
--   PROOF 1  no fixture: the pure rules, every branch; grants; the trigger
--            and its function; every new or redefined function CALLED.
--   PROOF 2  a partner authors stages on a disposable class; a stranger,
--            staff without and with a reason; the table door; a learner
--            pays; the class begins; a dispute; the limit; the switch off.
--   PROOF 3  a dispute upheld and a flagged exit, each with a refund
--            already pending: exact amounts, never past what was paid.
--   PROOF 4  TDS: the bodies, the year on the ledger, and a payout either
--            side of 18:30 UTC on 31 March in the statement.
--
--   Every proof ends with a lower-case sentinel its own handler catches,
--   so the implicit savepoint undoes every write. Nothing is deleted to
--   tidy up (211's lesson). Flags are compared against a snapshot.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  1. THE SWITCH, SHIPPED OFF
-- ═══════════════════════════════════════════════════════════════════════
--
-- Audiences are written as NULL on purpose, and that is the explicit
-- choice: only partners and staff author stages, and the database gate
-- (`flag_on_for_me`) resolves a partner whose stored active role is
-- `learner` through `learner_enabled`. An explicit false there would
-- refuse a real partner who is also a learner while the screen (which
-- reads the cookie's role) offered the control. NULL inherits the master,
-- so `rollout` alone decides: `none` off, `listed` for named partners,
-- `all` on. Nothing here is visible to a learner either way.
do $$
declare
  v_inserted int;
  v_flag     record;
begin
  insert into public.feature_flags (
    key, enabled, rollout, description, label, category, risk_level, lifecycle,
    learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
  ) values (
    'enablePaymentStageAuthoring', false, 'none',
    'A partner declares the payment stages of their own class from its manage page: add, rename, reorder and remove a stage, and say which part it covers. Each stage releases its share of the partner''s payment after its review window. Frozen once the class begins; once a learner has paid, stages can be added but not renamed, moved or removed. Off, the stages a class already has are shown and can be marked delivered as before.',
    'Partners set their own payment stages', 'money', 'medium', 'beta',
    null, null, null, false, true
  )
  on conflict (key) do nothing;
  get diagnostics v_inserted = row_count;

  -- 125: `enabled` is derived from `rollout` by a trigger. Asserted, because
  -- 177 shipped a flag ON while its comment said off.
  if v_inserted > 0 then
    select f.rollout, f.enabled into v_flag
      from public.feature_flags f where f.key = 'enablePaymentStageAuthoring';
    if v_flag.rollout <> 'none' or v_flag.enabled then
      raise exception '266: enablePaymentStageAuthoring must ship off, found rollout % enabled %',
        v_flag.rollout, v_flag.enabled;
    end if;
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  2. WHO MAY CHANGE A CLASS'S STAGES
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.payment_stage_gate()
returns uuid
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED: payment stages are changed by a signed-in partner';
  end if;
  if not coalesce(public.flag_on_for_me('enablePaymentStageAuthoring'), false) then
    raise exception 'FEATURE_DISABLED: payment stages cannot be authored here yet';
  end if;
  return v_uid;
end;
$$;

comment on function public.payment_stage_gate() is
  '266. The caller''s uid when they are signed in and enablePaymentStageAuthoring is on for them; otherwise UNAUTHENTICATED or FEATURE_DISABLED. Private.';

create or replace function public.payment_stage_actor(p_session_id uuid, p_reason text)
returns text
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid    uuid;
  v_mentor uuid;
begin
  v_uid := public.payment_stage_gate();

  select s.mentor_id into v_mentor from public.sessions s where s.id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such class';
  end if;

  if v_mentor = v_uid then
    return 'mentor';
  end if;

  -- Staff act for a partner only with a reason somebody can review.
  if public.has_scope('finance') then
    if length(btrim(coalesce(p_reason, ''))) < 10 then
      raise exception 'REASON_REQUIRED: staff changing a partner''s payment stages say why, in at least 10 characters';
    end if;
    return 'admin';
  end if;

  raise exception 'FORBIDDEN: only this class''s partner changes its payment stages';
end;
$$;

comment on function public.payment_stage_actor(uuid, text) is
  '266. mentor when the caller is the class''s partner; admin for finance staff with a reason of at least 10 characters; otherwise FORBIDDEN (or REASON_REQUIRED, NOT_FOUND, and the gate''s refusals). Private.';


-- ═══════════════════════════════════════════════════════════════════════
--  3. WHAT MAY STILL CHANGE, FROM FACTS
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.payment_stage_locks(p_session_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_session  public.sessions%rowtype;
  v_begun    boolean;
  v_paid     boolean;
  v_settled  boolean;
  v_count    int;
  v_numbered boolean;
  v_max      int := 12;
begin
  select * into v_session from public.sessions s where s.id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such class';
  end if;

  -- 258's frozen-after-start rule, and a class no longer going ahead.
  v_begun := v_session.status not in ('scheduled', 'confirmed')
             or v_session.scheduled_at is null
             or v_session.scheduled_at <= now();

  -- Money captured against the class's order set: its own orders and, for
  -- a class in a series, the series orders that cover it (032). Any payout
  -- at all is money released.
  v_paid := exists (
              select 1
                from public.payment_orders o
               where o.status in ('paid_held', 'released', 'partially_refunded', 'charged_back')
                 and (o.session_id = v_session.id
                      or (v_session.series_id is not null
                          and exists (select 1
                                        from public.series_enrolments e
                                       where e.series_id = v_session.series_id
                                         and e.order_id = o.id))))
            or exists (select 1 from public.payouts p where p.session_id = v_session.id);

  v_settled := exists (select 1 from public.session_deliverables d
                        where d.session_id = v_session.id and d.completed_at is not null)
            or exists (select 1 from public.session_disputes x
                        where x.session_id = v_session.id);

  -- Numbered: every stage's tranche is its position in the order shown.
  select count(*)::int,
         coalesce(bool_and(r.tranche is not distinct from r.rn), true)
    into v_count, v_numbered
    from (select d.tranche,
                 (row_number() over (order by d.sort_order, d.tranche nulls last, d.created_at, d.id))::int as rn
            from public.session_deliverables d
           where d.session_id = v_session.id) r;

  return json_build_object(
    'class_begun',     v_begun,
    'money_held',      v_paid,
    'stage_settled',   v_settled,
    'stage_count',     v_count,
    'max_stages',      v_max,
    'numbered',        v_numbered,
    'can_add',         not v_begun and not v_settled and v_count < v_max and (v_numbered or not v_paid),
    'can_restructure', not v_begun and not v_settled and not v_paid,
    'can_link',        not v_begun and not v_settled,
    'locked_by',       case when v_begun then 'class_begun'
                            when v_settled then 'stage_settled'
                            when v_paid then 'money_held'
                            when v_count >= v_max then 'stage_limit'
                       end);
end;
$$;

comment on function public.payment_stage_locks(uuid) is
  '266. Facts about a class''s payment stages: class_begun, money_held (captured orders for the class or its series, or any payout), stage_settled (a stage delivered or any dispute), stage_count, numbered (tranche = position), and can_add / can_restructure / can_link. Private.';

-- Pure, so PROOF 1 drives every branch. NULL when the change may go ahead.
-- A missing fact reads as locked: fail closed.
create or replace function public.payment_stage_lock_refusal(p_locks json, p_kind text)
returns text
language sql immutable
set search_path = public
as $$
  select case
    when p_locks is null
      then 'NOT_FOUND: no such class'
    when coalesce((p_locks ->> 'class_begun')::boolean, true)
      then 'PAYMENT_STAGES_LOCKED_BEGUN: this class has begun, so its payment stages are settled and can no longer be changed'
    when coalesce((p_locks ->> 'stage_settled')::boolean, true)
      then 'PAYMENT_STAGES_LOCKED_DELIVERED: a payment stage of this class has been marked delivered or disputed, so its stages are settled'
    when p_kind = 'link'
      then null
    when p_kind = 'add' and coalesce((p_locks ->> 'stage_count')::int, 12) >= coalesce((p_locks ->> 'max_stages')::int, 12)
      then 'PAYMENT_STAGE_LIMIT: a class has at most 12 payment stages'
    when p_kind = 'add'
         and coalesce((p_locks ->> 'money_held')::boolean, true)
         and not coalesce((p_locks ->> 'numbered')::boolean, false)
      then 'PAYMENT_STAGES_LOCKED_PAID: a learner has paid for this class and its stages are not numbered in order, so a stage cannot be added without renumbering the ones they paid for'
    when p_kind = 'add'
      then null
    when coalesce((p_locks ->> 'money_held')::boolean, true)
      then 'PAYMENT_STAGES_LOCKED_PAID: a learner has paid for this class as its payment stages stand, so a stage can be added but not renamed, moved or removed'
    else null
  end;
$$;

comment on function public.payment_stage_lock_refusal(json, text) is
  '266. NULL when a change of kind add, link or restructure (rename, move, remove) may go ahead given payment_stage_locks; otherwise the refusal. Pure.';

create or replace function public.payment_stage_label_refusal(p_label text)
returns text
language sql immutable
set search_path = public
as $$
  select case
    when p_label is null or length(btrim(p_label)) < 3
      then 'VALIDATION_FAILED: a payment stage needs a name of at least 3 characters'
    when length(btrim(p_label)) > 120
      then 'VALIDATION_FAILED: a payment stage name is at most 120 characters'
    when public.faq_text_has_contact_details(btrim(p_label))
      then 'CONTACT_DETAILS_NOT_ALLOWED: a payment stage is read before anyone joins, so it cannot carry a phone number, email address or handle'
    else null
  end;
$$;

comment on function public.payment_stage_label_refusal(text) is
  '266. NULL when a payment stage name is 3 to 120 characters (trimmed) and carries no contact details (216''s backstop); otherwise the refusal. Pure.';

create or replace function public.payment_stage_snapshot(p_session_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
    'session_id', p_session_id,
    'stages', coalesce((
      select json_agg(json_build_object(
               'id', d.id, 'session_id', d.session_id, 'label', d.label,
               'sort_order', d.sort_order, 'tranche', d.tranche,
               'completed_at', d.completed_at, 'completed_by', d.completed_by,
               'chapter_id', d.chapter_id)
             order by d.sort_order, d.tranche nulls last, d.created_at, d.id)
        from public.session_deliverables d
       where d.session_id = p_session_id), '[]'::json),
    'authoring', public.payment_stage_locks(p_session_id));
$$;

comment on function public.payment_stage_snapshot(uuid) is
  '266. A class''s payment stages in the order shown, and payment_stage_locks. What every authoring call returns. Private.';

create or replace function public.renumber_payment_stages(p_session_id uuid, p_order uuid[])
returns void
language plpgsql security definer set search_path = public
as $$
begin
  -- Position IS the tranche: 1..n, and the display order follows it.
  update public.session_deliverables d
     set tranche = x.n::int,
         sort_order = (x.n - 1)::int
    from unnest(coalesce(p_order, '{}'::uuid[])) with ordinality as x(stage_id, n)
   where d.id = x.stage_id
     and d.session_id = p_session_id
     and (d.tranche is distinct from x.n::int or d.sort_order is distinct from (x.n - 1)::int);
end;
$$;

comment on function public.renumber_payment_stages(uuid, uuid[]) is
  '266. Sets tranche = position and sort_order = position - 1 for the given stages of one class, in the order given. Reached only where payment_stage_lock_refusal allows a restructure. Private.';


-- ═══════════════════════════════════════════════════════════════════════
--  4. THE AUTHORING CALLS
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.add_payment_stage(
  p_session_id uuid,
  p_label      text,
  p_chapter_id uuid default null,
  p_reason     text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid;
  v_actor   text;
  v_locks   json;
  v_refusal text;
  v_order   uuid[];
  v_id      uuid;
  v_n       int;
  v_label   text;
begin
  v_uid := public.payment_stage_gate();
  v_actor := public.payment_stage_actor(p_session_id, p_reason);

  v_refusal := public.payment_stage_label_refusal(p_label);
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;
  v_label := btrim(p_label);

  -- One author at a time per class: every authoring call takes this lock.
  perform 1 from public.sessions s where s.id = p_session_id for update;

  v_locks := public.payment_stage_locks(p_session_id);
  v_refusal := public.payment_stage_lock_refusal(v_locks, 'add');
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  -- Stages that are not yet numbered in order are numbered first. Only
  -- reachable with no money held: the lock refusal says so above.
  if not coalesce((v_locks ->> 'numbered')::boolean, false) then
    select array_agg(d.id order by d.sort_order, d.tranche nulls last, d.created_at, d.id)
      into v_order
      from public.session_deliverables d
     where d.session_id = p_session_id;
    perform public.renumber_payment_stages(p_session_id, v_order);
  end if;

  v_n := coalesce((v_locks ->> 'stage_count')::int, 0) + 1;

  -- 258's trigger refuses a part of another class (PART_NOT_IN_CLASS).
  insert into public.session_deliverables (session_id, label, sort_order, tranche, chapter_id)
  values (p_session_id, v_label, v_n - 1, v_n, p_chapter_id)
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, v_actor, 'payment_stage.added', 'session_deliverable', v_id::text,
          nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('session_id', p_session_id, 'label', v_label, 'tranche', v_n,
                             'chapter_id', p_chapter_id,
                             'money_held', coalesce((v_locks ->> 'money_held')::boolean, false)));

  return (public.payment_stage_snapshot(p_session_id)::jsonb
          || jsonb_build_object('stage_id', v_id, 'changed', true))::json;
end;
$$;

comment on function public.add_payment_stage(uuid, text, uuid, text) is
  '266. Appends a payment stage (tranche n+1) to a class, optionally covering one of its parts. The class''s partner, or finance staff with a reason. Refused once the class has begun or a stage is delivered or disputed, past 12 stages, and behind enablePaymentStageAuthoring. Allowed after a learner has paid. Audited as payment_stage.added. Returns payment_stage_snapshot plus stage_id.';

create or replace function public.rename_payment_stage(
  p_stage_id uuid,
  p_label    text,
  p_reason   text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid;
  v_session uuid;
  v_actor   text;
  v_stage   public.session_deliverables%rowtype;
  v_locks   json;
  v_refusal text;
  v_label   text;
begin
  v_uid := public.payment_stage_gate();

  select d.session_id into v_session from public.session_deliverables d where d.id = p_stage_id;
  if v_session is null then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;
  v_actor := public.payment_stage_actor(v_session, p_reason);

  v_refusal := public.payment_stage_label_refusal(p_label);
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;
  v_label := btrim(p_label);

  perform 1 from public.sessions s where s.id = v_session for update;
  select * into v_stage from public.session_deliverables d
   where d.id = p_stage_id and d.session_id = v_session
     for update;
  if not found then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;

  -- The same name again changes nothing, so nothing is refused or audited.
  if v_stage.label = v_label then
    return (public.payment_stage_snapshot(v_session)::jsonb
            || jsonb_build_object('stage_id', p_stage_id, 'changed', false))::json;
  end if;

  v_locks := public.payment_stage_locks(v_session);
  v_refusal := public.payment_stage_lock_refusal(v_locks, 'restructure');
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  update public.session_deliverables as d set label = v_label where d.id = p_stage_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, v_actor, 'payment_stage.renamed', 'session_deliverable', p_stage_id::text,
          nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('session_id', v_session, 'tranche', v_stage.tranche,
                             'from', v_stage.label, 'to', v_label));

  return (public.payment_stage_snapshot(v_session)::jsonb
          || jsonb_build_object('stage_id', p_stage_id, 'changed', true))::json;
end;
$$;

comment on function public.rename_payment_stage(uuid, text, text) is
  '266. Renames a payment stage. Refused once a learner has paid, the class has begun, or a stage is delivered or disputed. Audited with both names.';

create or replace function public.move_payment_stage(
  p_stage_id uuid,
  p_position integer,
  p_reason   text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid;
  v_session uuid;
  v_actor   text;
  v_stage   public.session_deliverables%rowtype;
  v_locks   json;
  v_refusal text;
  v_order   uuid[];
  v_rest    uuid[];
  v_new     uuid[];
  v_count   int;
  v_from    int;
begin
  v_uid := public.payment_stage_gate();

  select d.session_id into v_session from public.session_deliverables d where d.id = p_stage_id;
  if v_session is null then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;
  v_actor := public.payment_stage_actor(v_session, p_reason);

  perform 1 from public.sessions s where s.id = v_session for update;
  select * into v_stage from public.session_deliverables d
   where d.id = p_stage_id and d.session_id = v_session
     for update;
  if not found then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;

  select array_agg(d.id order by d.sort_order, d.tranche nulls last, d.created_at, d.id)
    into v_order
    from public.session_deliverables d
   where d.session_id = v_session;
  v_count := coalesce(array_length(v_order, 1), 0);

  if p_position is null or p_position < 1 or p_position > v_count then
    raise exception 'VALIDATION_FAILED: a payment stage moves to a position from 1 to %', v_count;
  end if;

  v_from := array_position(v_order, p_stage_id);
  v_locks := public.payment_stage_locks(v_session);

  -- Already there, and already numbered: nothing changes.
  if v_from = p_position and coalesce((v_locks ->> 'numbered')::boolean, false) then
    return (public.payment_stage_snapshot(v_session)::jsonb
            || jsonb_build_object('stage_id', p_stage_id, 'changed', false))::json;
  end if;

  v_refusal := public.payment_stage_lock_refusal(v_locks, 'restructure');
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  v_rest := array_remove(v_order, p_stage_id);
  v_new := v_rest[1:p_position - 1] || p_stage_id || v_rest[p_position:];
  perform public.renumber_payment_stages(v_session, v_new);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, v_actor, 'payment_stage.moved', 'session_deliverable', p_stage_id::text,
          nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('session_id', v_session, 'from_position', v_from,
                             'to_position', p_position, 'label', v_stage.label));

  return (public.payment_stage_snapshot(v_session)::jsonb
          || jsonb_build_object('stage_id', p_stage_id, 'changed', true))::json;
end;
$$;

comment on function public.move_payment_stage(uuid, integer, text) is
  '266. Moves a payment stage to position 1..n; every stage is renumbered so tranche = position. Refused once a learner has paid, the class has begun, or a stage is delivered or disputed. Audited.';

create or replace function public.remove_payment_stage(
  p_stage_id uuid,
  p_reason   text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid;
  v_session uuid;
  v_actor   text;
  v_stage   public.session_deliverables%rowtype;
  v_locks   json;
  v_refusal text;
  v_order   uuid[];
begin
  v_uid := public.payment_stage_gate();

  select d.session_id into v_session from public.session_deliverables d where d.id = p_stage_id;
  if v_session is null then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;
  v_actor := public.payment_stage_actor(v_session, p_reason);

  perform 1 from public.sessions s where s.id = v_session for update;
  select * into v_stage from public.session_deliverables d
   where d.id = p_stage_id and d.session_id = v_session
     for update;
  if not found then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;

  v_locks := public.payment_stage_locks(v_session);
  v_refusal := public.payment_stage_lock_refusal(v_locks, 'restructure');
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  delete from public.session_deliverables d where d.id = p_stage_id;

  -- The rest close up: tranches stay 1..n.
  select array_agg(d.id order by d.sort_order, d.tranche nulls last, d.created_at, d.id)
    into v_order
    from public.session_deliverables d
   where d.session_id = v_session;
  perform public.renumber_payment_stages(v_session, v_order);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, v_actor, 'payment_stage.removed', 'session_deliverable', p_stage_id::text,
          nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('session_id', v_session, 'label', v_stage.label,
                             'tranche', v_stage.tranche, 'chapter_id', v_stage.chapter_id));

  return (public.payment_stage_snapshot(v_session)::jsonb
          || jsonb_build_object('stage_id', p_stage_id, 'changed', true))::json;
end;
$$;

comment on function public.remove_payment_stage(uuid, text) is
  '266. Removes a payment stage and renumbers the rest 1..n. Refused once a learner has paid, the class has begun, or a stage is delivered or disputed. Audited with the stage''s name and tranche.';

create or replace function public.link_payment_stage_part(
  p_stage_id   uuid,
  p_chapter_id uuid,
  p_reason     text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid;
  v_session uuid;
  v_actor   text;
  v_stage   public.session_deliverables%rowtype;
  v_locks   json;
  v_refusal text;
begin
  v_uid := public.payment_stage_gate();

  select d.session_id into v_session from public.session_deliverables d where d.id = p_stage_id;
  if v_session is null then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;
  v_actor := public.payment_stage_actor(v_session, p_reason);

  perform 1 from public.sessions s where s.id = v_session for update;
  select * into v_stage from public.session_deliverables d
   where d.id = p_stage_id and d.session_id = v_session
     for update;
  if not found then
    raise exception 'NOT_FOUND: no such payment stage';
  end if;

  if v_stage.chapter_id is not distinct from p_chapter_id then
    return (public.payment_stage_snapshot(v_session)::jsonb
            || jsonb_build_object('stage_id', p_stage_id, 'changed', false))::json;
  end if;

  v_locks := public.payment_stage_locks(v_session);
  v_refusal := public.payment_stage_lock_refusal(v_locks, 'link');
  if v_refusal is not null then
    raise exception '%', v_refusal;
  end if;

  -- 258 still decides the part: same class (PART_NOT_IN_CLASS), and never
  -- after the class began (PART_LINK_LOCKED).
  update public.session_deliverables as d set chapter_id = p_chapter_id where d.id = p_stage_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, v_actor,
          case when p_chapter_id is null then 'payment_stage.part_unlinked' else 'payment_stage.part_linked' end,
          'session_deliverable', p_stage_id::text,
          nullif(btrim(coalesce(p_reason, '')), ''),
          jsonb_build_object('session_id', v_session, 'tranche', v_stage.tranche,
                             'from_chapter_id', v_stage.chapter_id, 'to_chapter_id', p_chapter_id));

  return (public.payment_stage_snapshot(v_session)::jsonb
          || jsonb_build_object('stage_id', p_stage_id, 'changed', true))::json;
end;
$$;

comment on function public.link_payment_stage_part(uuid, uuid, text) is
  '266. Says which part of its class a payment stage covers (null: the whole class). Allowed after a learner has paid; refused once the class has begun or a stage is delivered or disputed, and for a part of another class (258). Audited.';

create or replace function public.payment_stage_authoring_state(p_session_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid    uuid;
  v_mentor uuid;
begin
  v_uid := public.payment_stage_gate();

  select s.mentor_id into v_mentor from public.sessions s where s.id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such class';
  end if;
  -- Whether anybody has paid is the partner's and finance's business only.
  if v_mentor is distinct from v_uid and not public.has_scope('finance') then
    raise exception 'FORBIDDEN: only this class''s partner sees what can still change about its payment stages';
  end if;

  return public.payment_stage_snapshot(p_session_id);
end;
$$;

comment on function public.payment_stage_authoring_state(uuid) is
  '266. The class''s payment stages and what may still change about them, for its partner or finance staff, behind enablePaymentStageAuthoring.';


-- ═══════════════════════════════════════════════════════════════════════
--  5. THE TABLE DOOR: A CLIENT CANNOT WRITE A STAGE'S SHAPE DIRECTLY
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.payment_stage_direct_write_refusal(p_op text, p_old jsonb, p_new jsonb)
returns text
language sql immutable
set search_path = public
as $$
  select case
    when p_op = 'INSERT' then 'a new payment stage'
    when p_op = 'DELETE' then 'removing a payment stage'
    when p_op = 'UPDATE' then (
      select nullif(string_agg(c.col, ', ' order by c.col), '')
        from unnest(array['chapter_id', 'label', 'session_id', 'sort_order', 'tranche']::text[]) as c(col)
       where (p_old -> c.col) is distinct from (p_new -> c.col))
    else null
  end;
$$;

comment on function public.payment_stage_direct_write_refusal(text, jsonb, jsonb) is
  '266. What a direct write to session_deliverables would change about a payment stage''s shape (insert, delete, or the changed columns among chapter_id, label, session_id, sort_order, tranche), or NULL. Pure. Clients keep EXECUTE: the non-definer trigger calls it as them.';

-- ⚠️  NOT SECURITY DEFINER: `is_direct_client_write` reads current_user,
--     and as a definer it would always see its owner (256's rule).
create or replace function public.refuse_direct_payment_stage_writes()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_what text;
begin
  -- Definer RPCs, the service role and the owner are not clients. A nested
  -- write (a referential action, another trigger) is not the client's own.
  if not public.is_direct_client_write() or pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  v_what := public.payment_stage_direct_write_refusal(
              tg_op,
              case when tg_op = 'INSERT' then null else to_jsonb(old) end,
              case when tg_op = 'DELETE' then null else to_jsonb(new) end);

  if v_what is not null then
    raise exception 'PAYMENT_STAGE_FIELD_PROTECTED: % goes through the class''s payment-stage controls, not by writing the row', v_what;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

-- Fires after 258's two BEFORE triggers (by name), so a direct mark or a
-- direct link after the start keeps 258's own refusal.
drop trigger if exists trg_payment_stage_changes_through_its_own_controls on public.session_deliverables;
create trigger trg_payment_stage_changes_through_its_own_controls
  before insert or update or delete on public.session_deliverables
  for each row execute function public.refuse_direct_payment_stage_writes();


-- ═══════════════════════════════════════════════════════════════════════
--  6. resolve_dispute: 139's body; each order is refunded what is still
--     unreserved, never past what was paid
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.resolve_dispute(
  p_dispute_id uuid,
  p_direction text,
  p_reason text
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_dispute public.session_disputes%rowtype;
  v_status text;
  v_refunded integer := 0;
  v_order record;
  v_amount integer;
  v_position json;
  v_intent json;
begin
  perform public.require_scope('finance');
  if p_direction not in ('mentor','learners') then
    raise exception 'VALIDATION_FAILED: direction must be mentor or learners';
  end if;
  if p_reason is null or length(trim(p_reason))<10 then
    raise exception 'REASON_REQUIRED: a resolution without a reason is not reviewable';
  end if;
  select * into v_dispute from public.session_disputes where id=p_dispute_id for update;
  if not found then raise exception 'NOT_FOUND: no such dispute'; end if;
  if v_dispute.status not in ('gathering','open') then
    raise exception 'CONFLICT: this dispute is already resolved';
  end if;
  if public.is_session_party(v_dispute.session_id) then
    raise exception 'SEPARATION_OF_DUTIES: you are a party to this session';
  end if;
  v_status := case when p_direction='mentor' then 'upheld_mentor' else 'upheld_learners' end;

  if p_direction='learners' then
    for v_order in
      select * from public.payment_orders
       where session_id=v_dispute.session_id
         and status in ('paid_held','partially_refunded','released')
       for update
    loop
      -- 266: what is still unreserved, net of refunds already paid AND of
      -- refunds on their way (264's position). 139 asked for
      -- amount - refunded_paise, which the primitive refused whenever a
      -- refund was pending, and the whole resolution rolled back.
      v_position := public.order_refund_position(v_order.id);
      v_amount := greatest(0, coalesce((v_position->>'unreserved_paise')::integer, 0));
      if v_amount>0 then
        v_intent := public.queue_refund_intent_internal(
          v_order.id,v_amount,'dispute upheld: '||p_reason,'non_delivery',v_uid,
          'dispute:'||p_dispute_id::text
        );
        if not coalesce((v_intent->>'duplicate')::boolean, false) then
          v_refunded:=v_refunded+v_amount;
        end if;
      end if;
    end loop;
    update public.sessions
       set status='cancelled',cancelled_reason='dispute upheld for learners'
     where id=v_dispute.session_id and status not in ('cancelled','completed');
  end if;

  update public.session_disputes
     set status=v_status,resolved_by=v_uid,resolution=p_reason,resolved_at=now()
   where id=p_dispute_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'admin','dispute.resolved','session_dispute',p_dispute_id::text,p_reason,
    json_build_object('direction',p_direction,'tranche',v_dispute.tranche,
      'refund_queued_paise',v_refunded)::jsonb);
  return json_build_object('dispute_id',p_dispute_id,'status',v_status,
    'refunded_paise',v_refunded,'refund_queued_paise',v_refunded);
end;
$$;

comment on function public.resolve_dispute(uuid, text, text) is
  '266. Finance resolves a dispute; for learners, each paid order is refunded order_refund_position(order).unreserved_paise (amount less refunded less pending) under dispute:<id>, so a refund already on its way is neither repeated nor allowed to block the resolution. Separation of duties as 020/139.';


-- ═══════════════════════════════════════════════════════════════════════
--  7. exit_flagged_session: 030's body; the primitive directly, for what
--     is still unreserved, keyed, and audited
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.exit_flagged_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_flagged timestamptz;
  v_order record;
  v_refunded int := 0;
  v_position json;
  v_amount integer;
  v_total bigint := 0;
  v_intent json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select s.flagged_for_review_at into v_flagged
    from public.sessions s where s.id = p_session_id;

  if v_flagged is null then raise exception 'CONFLICT'; end if;

  if not exists (
    select 1 from public.session_participants sp
     where sp.session_id = p_session_id and sp.user_id = v_uid and sp.seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  update public.session_participants
     set seat_status = 'released', response = 'withdrawn'
   where session_id = p_session_id and user_id = v_uid;

  -- Per learner, so this cannot use `auto_refund_session` (which takes the
  -- whole session). 266: what is still unreserved, net of refunds paid AND
  -- pending, through the shared primitive. 030 went through
  -- `request_refund` with no reason code, which 264 refuses to an order's
  -- own learner, so this exit had stopped working for everybody.
  for v_order in
    select o.id
      from public.payment_orders o
     where o.session_id = p_session_id
       and o.learner_id = v_uid
       and o.status in ('paid_held', 'partially_refunded')
     order by o.created_at, o.id
       for update
  loop
    v_position := public.order_refund_position(v_order.id);
    v_amount := greatest(0, coalesce((v_position->>'unreserved_paise')::integer, 0));
    if v_amount > 0 then
      v_intent := public.queue_refund_intent_internal(
        v_order.id, v_amount,
        'Learner exited a session under review; full refund',
        'admin_discretion', v_uid,
        'flagged_exit:' || p_session_id::text || ':' || v_uid::text
      );
      if not coalesce((v_intent->>'duplicate')::boolean, false) then
        v_refunded := v_refunded + 1;
        v_total := v_total + v_amount;
      end if;
    end if;
  end loop;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'learner', 'session.flagged_exit', 'session', p_session_id::text,
          'Learner exited a session under review',
          jsonb_build_object('orders_refunded', v_refunded, 'refund_queued_paise', v_total,
                             'flagged_for_review_at', v_flagged));

  return json_build_object('refunded', v_refunded, 'refund_queued_paise', v_total);
end;
$$;

comment on function public.exit_flagged_session(uuid) is
  '266. A learner leaves a class under review: the seat is released and each of their held orders is refunded its unreserved remainder (amount less refunded less pending) at once, keyed flagged_exit:<class>:<learner>. Audited as session.flagged_exit.';


-- ═══════════════════════════════════════════════════════════════════════
--  8. TDS ON THE INDIAN CALENDAR
-- ═══════════════════════════════════════════════════════════════════════

-- 021's body; the year and the rate's date are India's.
create or replace function public.compute_payout_tds(
  p_mentor_id uuid,
  p_gross_paise integer
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_rate       public.tax_rates%rowtype;
  v_fy         text := public.indian_financial_year_at(now());
  v_cumulative bigint;
  v_tds        integer := 0;
  v_crossed    boolean;
begin
  select * into v_rate from public.current_tax_rate('tds', (now() at time zone 'Asia/Kolkata')::date);
  if v_rate.id is null then
    return json_build_object('tds_paise', 0, 'reason', 'no TDS rate configured',
                             'threshold_crossed', false);
  end if;

  select coalesce(max(cumulative_gross_paise), 0) into v_cumulative
  from public.tds_ledger where mentor_id = p_mentor_id and financial_year = v_fy;

  v_crossed := (v_cumulative + p_gross_paise) > coalesce(v_rate.threshold_paise, 0);

  if v_crossed then
    -- ::bigint again: gross * rate_bps overflows int4 well below the size
    -- of a realistic quarterly payout.
    v_tds := (p_gross_paise::bigint * v_rate.rate_bps) / 10000;
  end if;

  return json_build_object(
    'tds_paise', v_tds,
    'gross_paise', p_gross_paise,
    'net_paise', p_gross_paise - v_tds,
    'section', v_rate.code,
    'rate_bps', v_rate.rate_bps,
    'threshold_paise', v_rate.threshold_paise,
    'cumulative_gross_paise', v_cumulative + p_gross_paise,
    'financial_year', v_fy,
    'threshold_crossed', v_crossed,
    'reason', case when v_crossed then 'cumulative payouts have crossed the annual threshold'
                   else 'cumulative payouts are below the annual threshold - no deduction' end);
end;
$$;

comment on function public.compute_payout_tds(uuid, integer) is
  '266. Below threshold returns zero WITH a reason. The financial year and the date the TDS rate is read on are Indian (indian_financial_year_at, Asia/Kolkata), as invoices have been since 264.';

-- 203's body; the ledger's year and the rate in force are India's.
create or replace function public.apply_payout_tds(p_payout_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payout public.payouts%rowtype;
  v_calc   json;
  v_tds    integer;
  v_fy     text := public.indian_financial_year_at(now());
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_flag_on boolean := false;
  v_rate   public.tax_rates%rowtype;
  v_tan    text;
begin
  perform public.require_scope('finance');

  select coalesce(f.enabled, false)
    into v_flag_on
    from public.feature_flags_for_current_user('admin') f
   where f.key = 'enableTdsDeductions';

  if not coalesce(v_flag_on, false) then
    raise exception 'FEATURE_DISABLED: TDS deductions are switched off';
  end if;

  select nullif(btrim(t.tan), '')
    into v_tan
    from public.tax_identity t
   where t.id;

  if v_tan is null then
    raise exception 'CONFIGURATION_REQUIRED: set the platform TAN before enabling TDS deductions';
  end if;

  select * into v_rate
    from public.tax_rates
   where kind = 'tds'
     and effective_from <= v_today
     and (effective_to is null or effective_to > v_today)
   order by effective_from desc
   limit 1;

  if not found then
    raise exception 'CONFIGURATION_REQUIRED: no current TDS rate is configured';
  end if;
  if upper(coalesce(v_rate.note, '')) like '%PLACEHOLDER%' then
    raise exception 'CONFIGURATION_REQUIRED: replace the placeholder TDS rate before enabling deductions';
  end if;

  select * into v_payout
    from public.payouts
   where id = p_payout_id
   for update;
  if not found then
    raise exception 'NOT_FOUND: no such payout';
  end if;

  -- One ledger row per payout, enforced by the unique constraint. Asking
  -- twice while the control is active is a no-op, not a double deduction.
  if exists (select 1 from public.tds_ledger where payout_id = p_payout_id) then
    return json_build_object('payout_id', p_payout_id, 'applied', false,
                             'tds_paise', v_payout.tds_paise,
                             'net_paise', v_payout.net_paise);
  end if;

  if v_payout.status not in ('pending', 'processing', 'failed') then
    raise exception 'CONFLICT: TDS must be finalised before a payout is paid or cancelled';
  end if;

  v_calc := public.compute_payout_tds(v_payout.mentor_id, v_payout.amount_paise);
  v_tds  := (v_calc->>'tds_paise')::integer;

  insert into public.tds_ledger
    (mentor_id, payout_id, financial_year, gross_paise, tds_paise,
     section, rate_bps, cumulative_gross_paise)
  values
    (v_payout.mentor_id, p_payout_id, v_fy, v_payout.amount_paise, v_tds,
     v_rate.code, v_rate.rate_bps,
     (v_calc->>'cumulative_gross_paise')::bigint);

  update public.payouts
     set tds_paise = v_tds,
         net_paise = amount_paise - v_tds
   where id = p_payout_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.tds_applied', 'payout', p_payout_id::text,
     jsonb_build_object(
       'gross_paise', v_payout.amount_paise,
       'tds_paise', v_tds,
       'net_paise', v_payout.amount_paise - v_tds,
       'financial_year', v_fy,
       'section', v_rate.code,
       'rate_bps', v_rate.rate_bps,
       'threshold_crossed', (v_calc->>'threshold_crossed')::boolean
     ));

  return json_build_object('payout_id', p_payout_id, 'applied', true,
                           'tds_paise', v_tds,
                           'net_paise', v_payout.amount_paise - v_tds,
                           'threshold_crossed', (v_calc->>'threshold_crossed')::boolean);
end;
$$;

comment on function public.apply_payout_tds(uuid) is
  '266. Finance-scoped, feature-gated and fail-closed (203). Refuses placeholder tax configuration and a missing TAN; writes one immutable TDS ledger row per payout, in the Indian financial year, with the rate in force on the Indian date, and an audit event.';

-- 194's body; which year a payout belongs to is read on India's calendar.
create or replace function public.earnings_statement(
  p_mentor_id uuid,
  p_financial_year text
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_payouts   bigint := 0;   -- what actually reached them, pre-TDS
  v_gross     bigint := 0;   -- what learners paid, for the same payouts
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
    into v_payouts, v_tds
  from public.payouts p
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.indian_financial_year_at(p.paid_at) = p_financial_year;

  /*
   * ⚠️  PROPORTIONAL, NOT `sum(o.platform_fee_paise)` (194).
   *
   *     The fee belongs to the ORDER; the payout is a part of it. Summing
   *     the order's fee once per payout row double-counts every
   *     multi-tranche order, and attributing the whole fee to one year
   *     misstates both years when tranches straddle a year end.
   */
  select coalesce(sum(
           round(
             o.platform_fee_paise::numeric
             * p.amount_paise::numeric
             / nullif(o.mentor_amount_paise, 0)::numeric
           )
         ), 0)::bigint
    into v_fees
  from public.payouts p
  join public.payment_orders o on o.id = p.order_id
  where p.mentor_id = p_mentor_id
    and p.status = 'paid'
    and public.indian_financial_year_at(p.paid_at) = p_financial_year;

  -- The top line is now what the deductions are deductions FROM.
  v_gross := v_payouts + v_fees;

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
    and public.indian_financial_year_at(p.paid_at) = p_financial_year;

  select * into v_ident from public.tax_identity where id;

  return json_build_object(
    'mentor_id', p_mentor_id,
    'financial_year', p_financial_year,
    'gross_paise', v_gross,
    'platform_fee_paise', v_fees,
    'tds_paise', v_tds,
    -- Unchanged in value: still exactly what reached their account, less
    -- TDS. It is also `gross - fee - tds`, so the four numbers on the
    -- screen reconcile without a footnote.
    'net_paise', v_gross - v_fees - v_tds,
    'payouts', v_lines,
    -- Null until the entity registers. A statement must never print a
    -- placeholder TAN, for the same reason an invoice must not print a
    -- placeholder GSTIN.
    'legal_name', v_ident.legal_name,
    'gstin', v_ident.gstin,
    'tan', v_ident.tan);
end;
$$;

comment on function public.earnings_statement(uuid, text) is
  '266. Annual earnings statement. gross - platform fee - TDS = net, on its face (194). A payout belongs to the Indian financial year of its paid_at, read on the Indian calendar (indian_financial_year_at), so a payout at 00:15 IST on 1 April is in the new year.';


-- ═══════════════════════════════════════════════════════════════════════
--  9. GRANTS, BY NAME
-- ═══════════════════════════════════════════════════════════════════════
-- The partner's doors: the request client (`store()`, authenticated) calls
-- them from the manage page and the payment-stages routes.
revoke all on function public.add_payment_stage(uuid, text, uuid, text) from public, anon;
grant execute on function public.add_payment_stage(uuid, text, uuid, text) to authenticated, service_role;
revoke all on function public.rename_payment_stage(uuid, text, text) from public, anon;
grant execute on function public.rename_payment_stage(uuid, text, text) to authenticated, service_role;
revoke all on function public.move_payment_stage(uuid, integer, text) from public, anon;
grant execute on function public.move_payment_stage(uuid, integer, text) to authenticated, service_role;
revoke all on function public.remove_payment_stage(uuid, text) from public, anon;
grant execute on function public.remove_payment_stage(uuid, text) to authenticated, service_role;
revoke all on function public.link_payment_stage_part(uuid, uuid, text) from public, anon;
grant execute on function public.link_payment_stage_part(uuid, uuid, text) to authenticated, service_role;
revoke all on function public.payment_stage_authoring_state(uuid) from public, anon;
grant execute on function public.payment_stage_authoring_state(uuid) to authenticated, service_role;

-- Private: only the definers above call them, as their owner.
revoke all on function public.payment_stage_gate() from public, anon, authenticated;
revoke all on function public.payment_stage_actor(uuid, text) from public, anon, authenticated;
revoke all on function public.payment_stage_locks(uuid) from public, anon, authenticated;
revoke all on function public.payment_stage_lock_refusal(json, text) from public, anon, authenticated;
revoke all on function public.payment_stage_label_refusal(text) from public, anon, authenticated;
revoke all on function public.payment_stage_snapshot(uuid) from public, anon, authenticated;
revoke all on function public.renumber_payment_stages(uuid, uuid[]) from public, anon, authenticated;

-- Pure and harmless, and the non-definer trigger runs it AS THE CLIENT.
-- Revoking it would turn the trigger's refusal into a permission error.
grant execute on function public.payment_stage_direct_write_refusal(text, jsonb, jsonb) to anon, authenticated, service_role;


-- ═══════════════════════════════════════════════════════════════════════
--  Flags the proofs switch, as they stood before. Compared at the end.
-- ═══════════════════════════════════════════════════════════════════════
create temp table m266_flags_before as
select f.key, f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled
  from public.feature_flags f;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · THE RULES, THE GRANTS, THE TRIGGER, AND EVERY FUNCTION CALLED
--            no fixture, never skipped
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_missing uuid := gen_random_uuid();
  v_locks   json;
  v_sig     text;
  v_proc    record;
  v_res     json;
  v_def     text;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- The switch shipped off.
  if (select f.rollout from public.feature_flags f where f.key = 'enablePaymentStageAuthoring') is distinct from 'none' then
    raise exception '266: enablePaymentStageAuthoring is not off';
  end if;

  -- Locks, every branch. An open class with nothing paid.
  v_locks := json_build_object('class_begun', false, 'stage_settled', false, 'money_held', false,
                               'stage_count', 3, 'max_stages', 12, 'numbered', true);
  if public.payment_stage_lock_refusal(v_locks, 'add') is not null
     or public.payment_stage_lock_refusal(v_locks, 'restructure') is not null
     or public.payment_stage_lock_refusal(v_locks, 'link') is not null then
    raise exception '266: an open, unpaid class refused a change';
  end if;
  -- Begun: everything refused, begun named first.
  v_locks := json_build_object('class_begun', true, 'stage_settled', true, 'money_held', true,
                               'stage_count', 3, 'max_stages', 12, 'numbered', true);
  if coalesce(public.payment_stage_lock_refusal(v_locks, 'add'), '') not like 'PAYMENT_STAGES_LOCKED_BEGUN%'
     or coalesce(public.payment_stage_lock_refusal(v_locks, 'link'), '') not like 'PAYMENT_STAGES_LOCKED_BEGUN%'
     or coalesce(public.payment_stage_lock_refusal(v_locks, 'restructure'), '') not like 'PAYMENT_STAGES_LOCKED_BEGUN%' then
    raise exception '266: a class that has begun was not refused first for having begun';
  end if;
  -- Delivered or disputed.
  v_locks := json_build_object('class_begun', false, 'stage_settled', true, 'money_held', false,
                               'stage_count', 3, 'max_stages', 12, 'numbered', true);
  if coalesce(public.payment_stage_lock_refusal(v_locks, 'link'), '') not like 'PAYMENT_STAGES_LOCKED_DELIVERED%'
     or coalesce(public.payment_stage_lock_refusal(v_locks, 'add'), '') not like 'PAYMENT_STAGES_LOCKED_DELIVERED%' then
    raise exception '266: a settled class accepted a change';
  end if;
  -- Paid: add and link still allowed, restructure refused.
  v_locks := json_build_object('class_begun', false, 'stage_settled', false, 'money_held', true,
                               'stage_count', 3, 'max_stages', 12, 'numbered', true);
  if public.payment_stage_lock_refusal(v_locks, 'add') is not null
     or public.payment_stage_lock_refusal(v_locks, 'link') is not null
     or coalesce(public.payment_stage_lock_refusal(v_locks, 'restructure'), '') not like 'PAYMENT_STAGES_LOCKED_PAID%' then
    raise exception '266: once paid, add and link must stay open and restructure must close';
  end if;
  -- Paid and not numbered: add would renumber what was paid for.
  v_locks := json_build_object('class_begun', false, 'stage_settled', false, 'money_held', true,
                               'stage_count', 3, 'max_stages', 12, 'numbered', false);
  if coalesce(public.payment_stage_lock_refusal(v_locks, 'add'), '') not like 'PAYMENT_STAGES_LOCKED_PAID%' then
    raise exception '266: adding to a paid class with unnumbered stages was not refused';
  end if;
  -- The limit, and a missing fact reads as locked.
  v_locks := json_build_object('class_begun', false, 'stage_settled', false, 'money_held', false,
                               'stage_count', 12, 'max_stages', 12, 'numbered', true);
  if coalesce(public.payment_stage_lock_refusal(v_locks, 'add'), '') not like 'PAYMENT_STAGE_LIMIT%' then
    raise exception '266: a thirteenth stage was not refused';
  end if;
  if coalesce(public.payment_stage_lock_refusal('{}'::json, 'restructure'), '') not like 'PAYMENT_STAGES_LOCKED_BEGUN%'
     or coalesce(public.payment_stage_lock_refusal(null, 'add'), '') not like 'NOT_FOUND%' then
    raise exception '266: missing lock facts did not fail closed';
  end if;

  -- Labels.
  if coalesce(public.payment_stage_label_refusal(null), '') not like 'VALIDATION_FAILED%'
     or coalesce(public.payment_stage_label_refusal('  ab  '), '') not like 'VALIDATION_FAILED%'
     or coalesce(public.payment_stage_label_refusal(repeat('x', 121)), '') not like 'VALIDATION_FAILED%'
     or coalesce(public.payment_stage_label_refusal('Call me on 9876543210 for the notes'), '') not like 'CONTACT_DETAILS_NOT_ALLOWED%'
     or public.payment_stage_label_refusal('Week one notes') is not null
     or public.payment_stage_label_refusal(repeat('x', 120)) is not null
     or public.payment_stage_label_refusal('  abc  ') is not null then
    raise exception '266: the label rule is wrong at a boundary';
  end if;

  -- The table door, every branch.
  if public.payment_stage_direct_write_refusal('INSERT', null, '{"label":"x"}'::jsonb) is distinct from 'a new payment stage'
     or public.payment_stage_direct_write_refusal('DELETE', '{"label":"x"}'::jsonb, null) is distinct from 'removing a payment stage'
     or public.payment_stage_direct_write_refusal('UPDATE',
          '{"label":"a","tranche":1,"completed_at":null}'::jsonb,
          '{"label":"b","tranche":2,"completed_at":"2026-10-10T00:00:00+00:00"}'::jsonb) is distinct from 'label, tranche'
     or public.payment_stage_direct_write_refusal('UPDATE',
          '{"label":"a","completed_at":null,"assigned_to":null}'::jsonb,
          '{"label":"a","completed_at":"2026-10-10T00:00:00+00:00","assigned_to":"00000000-0000-0000-0000-000000000001"}'::jsonb) is not null
     or public.payment_stage_direct_write_refusal('UPDATE',
          '{"chapter_id":null,"sort_order":0}'::jsonb, '{"chapter_id":"00000000-0000-0000-0000-000000000002","sort_order":1}'::jsonb)
          is distinct from 'chapter_id, sort_order'
     or public.payment_stage_direct_write_refusal('TRUNCATE', null, null) is not null then
    raise exception '266: the direct-write rule is wrong';
  end if;

  -- The trigger exists, is enabled, and is NOT a definer.
  select p.prosecdef, t.tgenabled into v_proc
    from pg_trigger t join pg_proc p on p.oid = t.tgfoid
   where t.tgrelid = 'public.session_deliverables'::regclass
     and t.tgname = 'trg_payment_stage_changes_through_its_own_controls';
  if not found then raise exception '266: the payment-stage trigger is missing'; end if;
  if v_proc.tgenabled = 'D' then raise exception '266: the payment-stage trigger is disabled'; end if;
  if v_proc.prosecdef then
    raise exception '266: the payment-stage trigger function is SECURITY DEFINER, so it would always see its owner and refuse nothing';
  end if;
  -- …and it sorts after 258's, so their refusals keep their own words.
  -- Postgres orders triggers by name byte-wise, hence COLLATE "C".
  if 'trg_payment_stage_changes_through_its_own_controls' collate "C" <= 'trg_delivered_only_after_the_class_ran' collate "C"
     or 'trg_payment_stage_changes_through_its_own_controls' collate "C" <= 'trg_deliverable_part_in_same_class' collate "C" then
    raise exception '266: the trigger would fire before 258''s';
  end if;

  -- Grants.
  foreach v_sig in array array[
    'public.add_payment_stage(uuid,text,uuid,text)',
    'public.rename_payment_stage(uuid,text,text)',
    'public.move_payment_stage(uuid,integer,text)',
    'public.remove_payment_stage(uuid,text)',
    'public.link_payment_stage_part(uuid,uuid,text)',
    'public.payment_stage_authoring_state(uuid)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute') then
      raise exception '266: an anonymous caller can execute %', v_sig;
    end if;
    if not has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '266: a signed-in partner cannot execute %', v_sig;
    end if;
  end loop;
  foreach v_sig in array array[
    'public.payment_stage_gate()',
    'public.payment_stage_actor(uuid,text)',
    'public.payment_stage_locks(uuid)',
    'public.payment_stage_lock_refusal(json,text)',
    'public.payment_stage_label_refusal(text)',
    'public.payment_stage_snapshot(uuid)',
    'public.renumber_payment_stages(uuid,uuid[])'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute')
       or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '266: a client role can execute %', v_sig;
    end if;
  end loop;
  if not has_function_privilege('authenticated', 'public.payment_stage_direct_write_refusal(text,jsonb,jsonb)', 'execute') then
    raise exception '266: the trigger''s pure helper is not executable by the client it runs as';
  end if;

  -- The live bodies of the refund paths net what is pending.
  foreach v_sig in array array['public.resolve_dispute(uuid,text,text)', 'public.exit_flagged_session(uuid)'] loop
    v_def := pg_get_functiondef(v_sig::regprocedure);
    if position('order_refund_position(' in v_def) = 0 or position('unreserved_paise' in v_def) = 0 then
      raise exception '266: % does not refund what is still unreserved', v_sig;
    end if;
  end loop;
  if position('request_refund(' in pg_get_functiondef('public.exit_flagged_session(uuid)'::regprocedure)) > 0 then
    raise exception '266: exit_flagged_session still goes through request_refund, which 264 refuses to the learner';
  end if;

  -- Every function this file defines, CALLED (207's lesson). With no JWT
  -- the authoring doors refuse before anything is read.
  foreach v_sig in array array['add', 'rename', 'move', 'remove', 'link', 'state', 'gate', 'actor'] loop
    begin
      case v_sig
        when 'add'    then perform public.add_payment_stage(v_missing, 'A stage name', null, null);
        when 'rename' then perform public.rename_payment_stage(v_missing, 'A stage name', null);
        when 'move'   then perform public.move_payment_stage(v_missing, 1, null);
        when 'remove' then perform public.remove_payment_stage(v_missing, null);
        when 'link'   then perform public.link_payment_stage_part(v_missing, null, null);
        when 'state'  then perform public.payment_stage_authoring_state(v_missing);
        when 'gate'   then perform public.payment_stage_gate();
        else               perform public.payment_stage_actor(v_missing, null);
      end case;
      raise exception '266: % ran with no caller', v_sig;
    exception when others then
      if sqlerrm not like 'UNAUTHENTICATED%' then
        raise exception '266: % is not callable: % (%)', v_sig, sqlerrm, sqlstate;
      end if;
    end;
  end loop;

  begin
    perform public.payment_stage_locks(v_missing);
    raise exception '266: payment_stage_locks found a class that does not exist';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '266: payment_stage_locks is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  begin
    perform public.payment_stage_snapshot(v_missing);
    raise exception '266: payment_stage_snapshot found a class that does not exist';
  exception when others then
    if sqlerrm not like 'NOT_FOUND%' then
      raise exception '266: payment_stage_snapshot is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  perform public.renumber_payment_stages(v_missing, array[]::uuid[]);
  perform public.renumber_payment_stages(v_missing, null);

  begin
    perform public.resolve_dispute(v_missing, 'learners', '266 probe: a reason long enough');
    raise exception '266: resolve_dispute ran with no caller';
  exception when others then
    if sqlerrm not like 'FORBIDDEN%' then
      raise exception '266: resolve_dispute is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  begin
    perform public.exit_flagged_session(v_missing);
    raise exception '266: exit_flagged_session ran with no caller';
  exception when others then
    if sqlerrm not like 'UNAUTHENTICATED%' then
      raise exception '266: exit_flagged_session is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  begin
    perform public.apply_payout_tds(v_missing);
    raise exception '266: apply_payout_tds ran with no caller';
  exception when others then
    if sqlerrm not like 'FORBIDDEN%' then
      raise exception '266: apply_payout_tds is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  v_res := public.compute_payout_tds(v_missing, 1000);
  if v_res->>'financial_year' is not null then
    if v_res->>'financial_year' <> public.indian_financial_year_at(now()) then
      raise exception '266: compute_payout_tds used % - the Indian year is %', v_res->>'financial_year', public.indian_financial_year_at(now());
    end if;
  elsif v_res->>'reason' is distinct from 'no TDS rate configured' then
    raise exception '266: compute_payout_tds answered %', v_res;
  end if;

  -- A NULL mentor with no caller passes the statement's own guard and reads
  -- every statement in the body over zero rows.
  v_res := public.earnings_statement(null, public.indian_financial_year_at(now()));
  if (v_res->>'gross_paise')::bigint <> 0 or json_array_length(v_res->'payouts') <> 0 then
    raise exception '266: an empty statement is not empty - %', v_res;
  end if;

  raise notice '266: the stage rules hold at every boundary; the table door and its trigger are in place; the doors are signed-in only and the helpers private; resolve_dispute and exit_flagged_session refund what is unreserved; every function answered';
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · A PARTNER AUTHORS PAYMENT STAGES — rolled back
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_partner  uuid := gen_random_uuid();
  v_partner2 uuid := gen_random_uuid();
  v_stranger uuid := gen_random_uuid();
  v_learner  uuid := gen_random_uuid();
  v_granter  uuid := gen_random_uuid();
  v_admin    uuid := gen_random_uuid();
  v_class    uuid := gen_random_uuid();
  v_class2   uuid := gen_random_uuid();
  v_part1    uuid := gen_random_uuid();
  v_part2    uuid := gen_random_uuid();
  v_partx    uuid := gen_random_uuid();
  v_order    uuid := gen_random_uuid();
  v_s1       uuid;
  v_s2       uuid;
  v_s3       uuid;
  v_s4       uuid;
  v_track    text;
  v_stage    text := 'arrange';
  v_staff_error text;
  v_res      json;
  v_ids      uuid[];
  v_tranches int[];
  v_n        int;
  v_rows     int;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'stage-266-probe-skip: no enabled track to hold a class';
    end if;

    insert into auth.users (id) values
      (v_partner), (v_partner2), (v_stranger), (v_learner), (v_granter), (v_admin);
    insert into public.profiles (id, full_name) values
      (v_partner, '266 probe partner'), (v_partner2, '266 probe second partner'),
      (v_stranger, '266 probe stranger'), (v_learner, '266 probe learner')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_partner, 'mentor', 'active'), (v_partner2, 'mentor', 'active'),
      (v_stranger, 'learner', 'active'), (v_learner, 'learner', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_partner, '266 probe qualifier'), (v_partner2, '266 probe qualifier');
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
      (v_partner, v_track, '266 probe qualifier', 'document'),
      (v_partner2, v_track, '266 probe qualifier', 'document');

    -- Staff the way 005's trigger demands, in its own savepoint (as 263 and
    -- 264): a database that refuses it loses only the staff assertions.
    begin
      insert into public.admin_email_domains (domain, note)
        values ('stages266-probe.invalid', '266 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_granter, '266 probe granter', 'granter@stages266-probe.invalid', true),
        (v_admin,   '266 probe admin',   'admin@stages266-probe.invalid',   true)
        on conflict (id) do update
          set full_name = excluded.full_name, email = excluded.email, is_internal = true;
      insert into public.role_memberships (user_id, role, status, granted_by)
        values (v_admin, 'admin', 'active', v_granter)
        on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
      insert into public.admin_profiles (user_id, granted_by, scopes)
        values (v_admin, v_granter, array['finance']::text[])
        on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;
    exception when others then
      v_staff_error := sqlerrm;
    end;

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_class,  v_partner,  '266 probe class with stages', v_track, 100000, 'video', 'en',
       now() + interval '5 days', 120, 'Asia/Kolkata', 1, 10, 'scheduled'),
      (v_class2, v_partner2, '266 probe second class',      v_track, 100000, 'video', 'en',
       now() + interval '6 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled');

    insert into public.session_chapters (id, session_id, title, sort_order, price_paise, duration_minutes) values
      (v_part1, v_class,  '266 part one',   1, 50000, 60),
      (v_part2, v_class,  '266 part two',   2, 50000, 60),
      (v_partx, v_class2, '266 other part', 1, 100000, 60);

    insert into public.session_participants (session_id, user_id, seat_status)
      values (v_class, v_learner, 'confirmed');

    -- The switch on for everybody, inside this block only.
    update public.feature_flags set rollout = 'all' where key = 'enablePaymentStageAuthoring';

    -- ── A: the partner declares three stages ──
    v_stage := 'author';
    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);

    v_res := public.add_payment_stage(v_class, '  Week one notes  ', null, null);
    v_s1 := (v_res->>'stage_id')::uuid;
    v_res := public.add_payment_stage(v_class, 'Week two notes', v_part2, null);
    v_s2 := (v_res->>'stage_id')::uuid;
    v_res := public.add_payment_stage(v_class, 'Full mock test with feedback', null, null);
    v_s3 := (v_res->>'stage_id')::uuid;

    select array_agg(d.id order by d.tranche), array_agg(d.tranche order by d.tranche)
      into v_ids, v_tranches
      from public.session_deliverables d where d.session_id = v_class;
    if v_ids is distinct from array[v_s1, v_s2, v_s3] or v_tranches is distinct from array[1, 2, 3] then
      raise exception '266: three stages were not numbered 1 to 3 in the order added - % %', v_ids, v_tranches;
    end if;
    if (select d.label from public.session_deliverables d where d.id = v_s1) <> 'Week one notes'
       or (select d.chapter_id from public.session_deliverables d where d.id = v_s2) is distinct from v_part2
       or (select d.sort_order from public.session_deliverables d where d.id = v_s3) <> 2 then
      raise exception '266: a stage was stored with the wrong name, part or order';
    end if;
    if json_array_length(v_res->'stages') <> 3
       or (v_res->'authoring'->>'can_restructure')::boolean is not true
       or (v_res->'authoring'->>'money_held')::boolean is not false
       or (v_res->>'changed')::boolean is not true then
      raise exception '266: the snapshot after adding is wrong - %', v_res;
    end if;
    if (select count(*) from public.audit_log a
         where a.action = 'payment_stage.added' and a.actor_id = v_partner and a.actor_role = 'mentor'
           and a.metadata->>'session_id' = v_class::text) <> 3 then
      raise exception '266: adding a stage was not audited once per stage';
    end if;

    -- ── B: rename, reorder, link, unlink, remove ──
    v_stage := 'restructure';
    v_res := public.rename_payment_stage(v_s1, 'Week one notes and answer key', null);
    if (select d.label from public.session_deliverables d where d.id = v_s1) <> 'Week one notes and answer key'
       or (v_res->>'changed')::boolean is not true then
      raise exception '266: a rename did not take - %', v_res;
    end if;
    v_res := public.rename_payment_stage(v_s1, 'Week one notes and answer key', null);
    if (v_res->>'changed')::boolean is not false then
      raise exception '266: renaming to the same name changed something - %', v_res;
    end if;

    v_res := public.move_payment_stage(v_s3, 1, null);
    select array_agg(d.id order by d.tranche) into v_ids
      from public.session_deliverables d where d.session_id = v_class;
    if v_ids is distinct from array[v_s3, v_s1, v_s2] then
      raise exception '266: moving the third stage first did not renumber the tranches - %', v_ids;
    end if;
    if exists (select 1 from public.session_deliverables d
                where d.session_id = v_class and d.sort_order <> d.tranche - 1) then
      raise exception '266: the order shown and the tranches disagree after a move';
    end if;
    begin
      perform public.move_payment_stage(v_s3, 4, null);
      raise exception '266: a stage was moved past the last position';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;

    v_res := public.link_payment_stage_part(v_s1, v_part1, null);
    if (select d.chapter_id from public.session_deliverables d where d.id = v_s1) is distinct from v_part1 then
      raise exception '266: linking a stage to a part of its class did not take';
    end if;
    begin
      perform public.link_payment_stage_part(v_s1, v_partx, null);
      raise exception '266: a stage was linked to another class''s part';
    exception when others then
      if sqlerrm not like 'PART_NOT_IN_CLASS%' then raise; end if;
    end;
    v_res := public.link_payment_stage_part(v_s2, null, null);
    if (select d.chapter_id from public.session_deliverables d where d.id = v_s2) is not null then
      raise exception '266: unlinking a stage did not take';
    end if;

    v_res := public.remove_payment_stage(v_s1, null);
    select array_agg(d.id order by d.tranche), array_agg(d.tranche order by d.tranche)
      into v_ids, v_tranches
      from public.session_deliverables d where d.session_id = v_class;
    if v_ids is distinct from array[v_s3, v_s2] or v_tranches is distinct from array[1, 2] then
      raise exception '266: removing a stage left the tranches with a gap - % %', v_ids, v_tranches;
    end if;

    if (select count(*) from public.audit_log a where a.action = 'payment_stage.renamed' and a.entity_id = v_s1::text) <> 1
       or not exists (select 1 from public.audit_log a where a.action = 'payment_stage.moved' and a.entity_id = v_s3::text)
       or not exists (select 1 from public.audit_log a where a.action = 'payment_stage.part_linked' and a.entity_id = v_s1::text)
       or not exists (select 1 from public.audit_log a where a.action = 'payment_stage.part_unlinked' and a.entity_id = v_s2::text)
       or not exists (select 1 from public.audit_log a where a.action = 'payment_stage.removed' and a.entity_id = v_s1::text
                         and a.metadata->>'label' = 'Week one notes and answer key') then
      raise exception '266: a change to the stages was not audited exactly once';
    end if;

    -- ── C: names the database refuses ──
    v_stage := 'names';
    begin
      perform public.add_payment_stage(v_class, 'ab', null, null);
      raise exception '266: a two-character stage name was accepted';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;
    begin
      perform public.add_payment_stage(v_class, repeat('x', 121), null, null);
      raise exception '266: a 121-character stage name was accepted';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;
    begin
      perform public.rename_payment_stage(v_s2, 'Call me on 9876543210 for the notes', null);
      raise exception '266: a phone number was published as a stage name';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;

    -- ── D: a stranger, at every door ──
    v_stage := 'stranger';
    perform set_config('request.jwt.claim.sub', v_stranger::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_stranger::text, 'role', 'authenticated')::text, true);
    begin
      perform public.add_payment_stage(v_class, 'A stage from a stranger', null, 'I would like to add this stage');
      raise exception '266: a stranger added a stage';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.remove_payment_stage(v_s2, null);
      raise exception '266: a stranger removed a stage';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.payment_stage_authoring_state(v_class);
      raise exception '266: a stranger read whether anybody had paid';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    -- ── E: staff, without and with a reason ──
    v_stage := 'staff';
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    if v_staff_error is not null or not public.has_scope('finance') then
      raise notice '266: staff part SKIPPED - the admin fixture did not become finance staff (%)',
        coalesce(v_staff_error, 'has_scope is false');
    else
      begin
        perform public.add_payment_stage(v_class, 'Added by staff', null, 'too short');
        raise exception '266: staff changed a partner''s stages without a reason';
      exception when others then
        if sqlerrm not like 'REASON_REQUIRED%' then raise; end if;
      end;
      v_res := public.add_payment_stage(v_class, 'Added by staff on request', null,
                                        'The partner asked support to add a revision stage');
      v_s4 := (v_res->>'stage_id')::uuid;
      if not exists (select 1 from public.audit_log a
                      where a.action = 'payment_stage.added' and a.entity_id = v_s4::text
                        and a.actor_role = 'admin' and a.actor_id = v_admin
                        and a.reason = 'The partner asked support to add a revision stage') then
        raise exception '266: a staff change was not audited with its reason';
      end if;
      perform public.remove_payment_stage(v_s4, 'The partner asked support to take it out again');
    end if;

    -- ── F: the table door, as the client role itself ──
    v_stage := 'table door';
    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);
    begin
      set local role authenticated;
      insert into public.session_deliverables (session_id, label, tranche) values (v_class, 'Written straight to the table', 9);
      reset role;
      raise exception '266: a client inserted a payment stage straight into the table';
    exception
      when insufficient_privilege then
        raise notice '266: direct-insert proof SKIPPED - this role cannot act as authenticated or write the table here (%)', sqlerrm;
      when others then
        if sqlerrm not like 'PAYMENT_STAGE_FIELD_PROTECTED%' then raise; end if;
    end;
    begin
      set local role authenticated;
      update public.session_deliverables set label = 'Renamed straight in the table' where id = v_s2;
      get diagnostics v_rows = row_count;
      reset role;
      if v_rows = 0 then
        raise exception 'stage-266-row-hidden';
      end if;
      raise exception '266: a client renamed a payment stage straight in the table';
    exception
      when insufficient_privilege then
        raise notice '266: direct-update proof SKIPPED - this role cannot act as authenticated or write the table here (%)', sqlerrm;
      when others then
        if sqlerrm like 'stage-266-row-hidden%' then
          raise notice '266: direct-update proof SKIPPED - the client role could not see the row here (no resolvable auth.uid() under SET ROLE)';
        elsif sqlerrm not like 'PAYMENT_STAGE_FIELD_PROTECTED%' then
          raise;
        end if;
    end;
    if public.is_direct_client_write() then
      raise exception '266: the table-door proof left the session acting as a client';
    end if;
    if (select d.label from public.session_deliverables d where d.id = v_s2) <> 'Week two notes' then
      raise exception '266: a direct write changed a stage';
    end if;

    -- ── G: a learner pays. Add and link stay open; restructure closes ──
    v_stage := 'paid';
    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_order, v_class, v_learner, v_learner, v_partner,
       'order_266st' || replace(v_order::text, '-', ''), 'razorpay', 100000, 0, 100000, 'paid_held', now());

    v_res := public.payment_stage_authoring_state(v_class);
    if (v_res->'authoring'->>'money_held')::boolean is not true
       or (v_res->'authoring'->>'can_restructure')::boolean is not false
       or (v_res->'authoring'->>'can_add')::boolean is not true
       or (v_res->'authoring'->>'can_link')::boolean is not true
       or v_res->'authoring'->>'locked_by' is distinct from 'money_held' then
      raise exception '266: what may change once a learner has paid is wrong - %', v_res->'authoring';
    end if;
    begin
      perform public.remove_payment_stage(v_s2, null);
      raise exception '266: a stage was removed after a learner paid';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGES_LOCKED_PAID%' then raise; end if;
    end;
    begin
      perform public.rename_payment_stage(v_s2, 'Renamed after payment', null);
      raise exception '266: a stage was renamed after a learner paid';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGES_LOCKED_PAID%' then raise; end if;
    end;
    begin
      perform public.move_payment_stage(v_s2, 1, null);
      raise exception '266: a stage was re-tranched after a learner paid';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGES_LOCKED_PAID%' then raise; end if;
    end;
    v_res := public.add_payment_stage(v_class, 'Extra revision session', null, null);
    if (select d.tranche from public.session_deliverables d where d.id = (v_res->>'stage_id')::uuid) <> 3 then
      raise exception '266: a stage added after payment was not numbered next';
    end if;
    v_res := public.link_payment_stage_part(v_s2, v_part2, null);
    if (select d.chapter_id from public.session_deliverables d where d.id = v_s2) is distinct from v_part2 then
      raise exception '266: linking before the class began was refused once paid';
    end if;
    select array_agg(d.tranche order by d.tranche) into v_tranches
      from public.session_deliverables d where d.session_id = v_class;
    if v_tranches is distinct from array[1, 2, 3] then
      raise exception '266: the paid class''s tranches are not 1..n - %', v_tranches;
    end if;

    -- ── H: the class begins. Nothing changes any more ──
    v_stage := 'begun';
    update public.sessions set scheduled_at = now() - interval '10 minutes' where id = v_class;
    begin
      perform public.add_payment_stage(v_class, 'Added after the start', null, null);
      raise exception '266: a stage was added after the class began';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGES_LOCKED_BEGUN%' then raise; end if;
    end;
    begin
      perform public.link_payment_stage_part(v_s3, v_part1, null);
      raise exception '266: a stage was re-linked after the class began';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGES_LOCKED_BEGUN%' then raise; end if;
    end;
    begin
      perform public.remove_payment_stage(v_s3, null);
      raise exception '266: a stage was removed after the class began';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGES_LOCKED_BEGUN%' then raise; end if;
    end;

    -- ── I: twelve and no more; then a dispute settles them ──
    v_stage := 'limit';
    perform set_config('request.jwt.claim.sub', v_partner2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_partner2::text, 'role', 'authenticated')::text, true);
    for v_n in 1..12 loop
      perform public.add_payment_stage(v_class2, format('Second class stage %s', v_n), null, null);
    end loop;
    if (select count(*) from public.session_deliverables d where d.session_id = v_class2) <> 12 then
      raise exception '266: twelve stages were not all accepted';
    end if;
    begin
      perform public.add_payment_stage(v_class2, 'A thirteenth stage', null, null);
      raise exception '266: a thirteenth stage was accepted';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGE_LIMIT%' then raise; end if;
    end;
    insert into public.session_disputes (session_id, tranche, status, paid_learners, votes)
      values (v_class2, 1, 'gathering', 1, 1);
    begin
      perform public.remove_payment_stage(
        (select d.id from public.session_deliverables d where d.session_id = v_class2 and d.tranche = 12), null);
      raise exception '266: a stage was removed from a class with a dispute';
    exception when others then
      if sqlerrm not like 'PAYMENT_STAGES_LOCKED_DELIVERED%' then raise; end if;
    end;

    -- ── J: the switch off refuses the partner ──
    v_stage := 'switch off';
    update public.feature_flags set rollout = 'none' where key = 'enablePaymentStageAuthoring';
    begin
      perform public.payment_stage_authoring_state(v_class2);
      raise exception '266: the authoring state answered with the switch off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;
    begin
      perform public.add_payment_stage(v_class2, 'With the switch off', null, null);
      raise exception '266: a stage was added with the switch off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;

    raise exception 'stage-266-probe-rollback';
  exception when others then
    if sqlerrm like 'stage-266-probe-rollback%' then
      raise notice '266: a partner adds, renames, reorders, links and removes stages numbered 1..n, each audited; names, a stranger and staff without a reason are refused; once paid only add and link remain; once begun nothing; twelve is the limit; a dispute settles them; off refuses - all rolled back';
    elsif sqlerrm like 'stage-266-probe-skip%' then
      raise notice '266: stage probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '266:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '266: stage probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '266: the stage path failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.sessions s where s.id in (v_class, v_class2))
     or exists (select 1 from public.session_deliverables d where d.session_id in (v_class, v_class2))
     or exists (select 1 from public.audit_log a where a.metadata->>'session_id' in (v_class::text, v_class2::text))
     or exists (select 1 from public.admin_email_domains x where x.domain = 'stages266-probe.invalid') then
    raise exception '266: the stage probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 3 · A REFUND ON ITS WAY IS COUNTED, NOT REPEATED — rolled back
--
--  A class that ran with a dispute open, two paid orders on it (one with a
--  goodwill refund still pending); a class under review with one paid
--  order (a refund pending on it too). Before 266 the dispute could not be
--  upheld (VALIDATION_FAILED from the primitive) and the flagged exit was
--  FORBIDDEN to every learner (264's request_refund).
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_learner  uuid := gen_random_uuid();
  v_learner2 uuid := gen_random_uuid();
  v_learner3 uuid := gen_random_uuid();
  v_partner  uuid := gen_random_uuid();
  v_partner2 uuid := gen_random_uuid();
  v_granter  uuid := gen_random_uuid();
  v_admin    uuid := gen_random_uuid();
  v_s_done   uuid := gen_random_uuid();
  v_s_flag   uuid := gen_random_uuid();
  v_o_held   uuid := gen_random_uuid();
  v_o_clean  uuid := gen_random_uuid();
  v_o_flag   uuid := gen_random_uuid();
  v_dispute  uuid := gen_random_uuid();
  v_track    text;
  v_stage    text := 'arrange';
  v_staff_error text;
  v_res      json;
  v_n        int;
  v_sum      bigint;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'money-266-probe-skip: no enabled track to hold a class';
    end if;

    insert into auth.users (id) values
      (v_learner), (v_learner2), (v_learner3), (v_partner), (v_partner2), (v_granter), (v_admin);
    insert into public.profiles (id, full_name) values
      (v_learner, '266 probe learner'), (v_learner2, '266 probe learner two'),
      (v_learner3, '266 probe learner three'),
      (v_partner, '266 probe partner'), (v_partner2, '266 probe partner two')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_learner, 'learner', 'active'), (v_learner2, 'learner', 'active'), (v_learner3, 'learner', 'active'),
      (v_partner, 'mentor', 'active'), (v_partner2, 'mentor', 'active')
      on conflict (user_id, role) do update set status = 'active';
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_partner, '266 probe qualifier'), (v_partner2, '266 probe qualifier');
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
      (v_partner, v_track, '266 probe qualifier', 'document'),
      (v_partner2, v_track, '266 probe qualifier', 'document');

    begin
      insert into public.admin_email_domains (domain, note)
        values ('money266-probe.invalid', '266 proof, rolled back') on conflict (domain) do nothing;
      insert into public.profiles (id, full_name, email, is_internal) values
        (v_granter, '266 probe granter', 'granter@money266-probe.invalid', true),
        (v_admin,   '266 probe admin',   'admin@money266-probe.invalid',   true)
        on conflict (id) do update
          set full_name = excluded.full_name, email = excluded.email, is_internal = true;
      insert into public.role_memberships (user_id, role, status, granted_by)
        values (v_admin, 'admin', 'active', v_granter)
        on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
      insert into public.admin_profiles (user_id, granted_by, scopes)
        values (v_admin, v_granter, array['finance']::text[])
        on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;
    exception when others then
      v_staff_error := sqlerrm;
    end;

    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_s_done, v_partner,  '266 probe class that ran',      v_track, 100000, 'video', 'en',
       now() + interval '1 day',  60, 'Asia/Kolkata', 1, 10, 'scheduled'),
      (v_s_flag, v_partner2, '266 probe class under review',  v_track, 100000, 'video', 'en',
       now() + interval '4 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled');

    insert into public.session_participants (session_id, user_id, seat_status) values
      (v_s_done, v_learner, 'confirmed'), (v_s_done, v_learner3, 'confirmed'),
      (v_s_flag, v_learner2, 'confirmed');

    -- Paid while both classes were still ahead.
    insert into public.payment_orders
      (id, session_id, learner_id, payer_user_id, mentor_id, gateway_order_id, gateway,
       amount_paise, platform_fee_paise, mentor_amount_paise, status, paid_at)
    values
      (v_o_held,  v_s_done, v_learner,  v_learner,  v_partner,  'order_266hd' || replace(v_o_held::text, '-', ''),  'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour'),
      (v_o_clean, v_s_done, v_learner3, v_learner3, v_partner,  'order_266cl' || replace(v_o_clean::text, '-', ''), 'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour'),
      (v_o_flag,  v_s_flag, v_learner2, v_learner2, v_partner2, 'order_266fl' || replace(v_o_flag::text, '-', ''),  'razorpay', 100000, 0, 100000, 'paid_held', now() - interval '1 hour');

    -- A refund already on its way on two of them, through the primitive,
    -- as the backend (no caller).
    perform public.queue_refund_intent_internal(v_o_held, 30000,
      '266 probe: an earlier goodwill refund still on its way', 'admin_discretion', null, '266-probe-pending-held');
    perform public.queue_refund_intent_internal(v_o_flag, 40000,
      '266 probe: an earlier goodwill refund still on its way', 'admin_discretion', null, '266-probe-pending-flag');

    -- The class ran, and a dispute about it is open.
    update public.sessions set scheduled_at = now() - interval '3 hours' where id = v_s_done;
    update public.sessions set status = 'live' where id = v_s_done;
    update public.sessions set status = 'completed', completed_at = now() - interval '2 hours' where id = v_s_done;
    insert into public.session_disputes (id, session_id, tranche, status, paid_learners, votes, opened_at)
      values (v_dispute, v_s_done, 1, 'open', 2, 2, now());

    -- The other class's partner is under review.
    update public.sessions
       set flagged_for_review_at = now(), flagged_reason = '266 probe: partner under review'
     where id = v_s_flag;

    -- ── A: the learner leaves the class under review ──
    v_stage := 'flagged exit';
    perform set_config('request.jwt.claim.sub', v_learner2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner2::text, 'role', 'authenticated')::text, true);
    v_res := public.exit_flagged_session(v_s_flag);
    select count(*), coalesce(sum(r.amount_paise), 0) into v_n, v_sum
      from public.refunds r where r.order_id = v_o_flag and r.status in ('pending', 'processed');
    if (v_res->>'refunded')::int <> 1 or (v_res->>'refund_queued_paise')::int <> 60000
       or v_n <> 2 or v_sum <> 100000 then
      raise exception '266: the flagged exit did not refund exactly what was left - % (% refunds, % paise)', v_res, v_n, v_sum;
    end if;
    if not exists (select 1 from public.refunds r
                    where r.order_id = v_o_flag and r.amount_paise = 60000
                      and r.intent_key = 'flagged_exit:' || v_s_flag::text || ':' || v_learner2::text
                      and r.requested_by = v_learner2) then
      raise exception '266: the flagged exit''s refund is not keyed to the class and the learner';
    end if;
    if (select sp.seat_status from public.session_participants sp
         where sp.session_id = v_s_flag and sp.user_id = v_learner2) <> 'released' then
      raise exception '266: the flagged exit kept the seat';
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'session.flagged_exit' and a.entity_id = v_s_flag::text
                      and a.actor_id = v_learner2 and (a.metadata->>'refund_queued_paise')::int = 60000) then
      raise exception '266: the flagged exit wrote no audit row';
    end if;
    begin
      perform public.exit_flagged_session(v_s_flag);
      raise exception '266: a learner exited the same class twice';
    exception when others then
      if sqlerrm not like 'NOT_A_PARTICIPANT%' then raise; end if;
    end;

    -- ── B: finance upholds the dispute for the learners ──
    v_stage := 'dispute';
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    if v_staff_error is not null or not public.has_scope('finance') then
      raise notice '266: dispute part SKIPPED - the admin fixture did not become finance staff (%)',
        coalesce(v_staff_error, 'has_scope is false');
    else
      v_res := public.resolve_dispute(v_dispute, 'learners', '266 probe: upheld for the learners, it was not delivered');
      if (v_res->>'refunded_paise')::int <> 170000 or v_res->>'status' <> 'upheld_learners' then
        raise exception '266: the dispute did not refund what was left on each order - %', v_res;
      end if;
      select coalesce(sum(r.amount_paise), 0) into v_sum
        from public.refunds r where r.order_id = v_o_held and r.status in ('pending', 'processed');
      if v_sum <> 100000 then
        raise exception '266: a pending refund plus the dispute came to % of 100000', v_sum;
      end if;
      select coalesce(sum(r.amount_paise), 0) into v_sum
        from public.refunds r where r.order_id = v_o_clean and r.status in ('pending', 'processed');
      if v_sum <> 100000 then
        raise exception '266: the order with nothing pending was refunded % of 100000', v_sum;
      end if;
      if not exists (select 1 from public.refunds r
                      where r.order_id = v_o_held and r.amount_paise = 70000
                        and r.intent_key = 'dispute:' || v_dispute::text and r.reason_code = 'non_delivery') then
        raise exception '266: the dispute refund is not the unreserved 70000 under its key';
      end if;
    end if;

    -- Whatever ran: no order has more promised and paid back than it took.
    if exists (select 1 from public.payment_orders o
                where o.id in (v_o_held, v_o_clean, v_o_flag)
                  and (select coalesce(sum(r.amount_paise), 0) from public.refunds r
                        where r.order_id = o.id and r.status in ('pending', 'processed')) > o.amount_paise) then
      raise exception '266: an order has refunds past what was paid';
    end if;

    raise exception 'money-266-probe-rollback';
  exception when others then
    if sqlerrm like 'money-266-probe-rollback%' then
      raise notice '266: a flagged exit and an upheld dispute each refund the unreserved remainder beside a pending refund, exactly, keyed and audited, and nothing passes what was paid - all rolled back';
    elsif sqlerrm like 'money-266-probe-skip%' then
      raise notice '266: refund probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '266:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '266: refund probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '266: the refund path failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.payment_orders o where o.id in (v_o_held, v_o_clean, v_o_flag))
     or exists (select 1 from public.sessions s where s.id in (v_s_done, v_s_flag))
     or exists (select 1 from public.admin_email_domains x where x.domain = 'money266-probe.invalid') then
    raise exception '266: the refund probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 4 · TDS ON THE INDIAN CALENDAR — rolled back
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_mentor   uuid := gen_random_uuid();
  v_granter  uuid := gen_random_uuid();
  v_admin    uuid := gen_random_uuid();
  v_pending  uuid := gen_random_uuid();
  v_stage    text := 'bodies';
  v_sig      text;
  v_def      text;
  v_res      json;
  v_key      text;
  v_parent   text;
  v_depth    int;
  v_today    date := (now() at time zone 'Asia/Kolkata')::date;
  v_ledger   public.tds_ledger%rowtype;
begin
  -- The live bodies read the Indian calendar and no session date.
  foreach v_sig in array array[
    'public.compute_payout_tds(uuid,integer)',
    'public.apply_payout_tds(uuid)',
    'public.earnings_statement(uuid,text)'
  ] loop
    v_def := pg_get_functiondef(v_sig::regprocedure);
    if position('indian_financial_year_at(' in v_def) = 0 then
      raise exception '266: % does not read the Indian financial year', v_sig;
    end if;
    if v_def ~* '\mcurrent_date\M' or position('paid_at::date' in v_def) > 0
       or position('financial_year_of(' in v_def) > 0 then
      raise exception '266: % still reads a UTC calendar date', v_sig;
    end if;
  end loop;

  begin
    v_stage := 'arrange';
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);

    insert into auth.users (id) values (v_mentor), (v_granter), (v_admin);
    insert into public.profiles (id, full_name) values (v_mentor, '266 probe partner')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.admin_email_domains (domain, note)
      values ('tds266-probe.invalid', '266 proof, rolled back') on conflict (domain) do nothing;
    insert into public.profiles (id, full_name, email, is_internal) values
      (v_granter, '266 probe granter', 'granter@tds266-probe.invalid', true),
      (v_admin,   '266 probe admin',   'admin@tds266-probe.invalid',   true)
      on conflict (id) do update
        set full_name = excluded.full_name, email = excluded.email, is_internal = true;
    insert into public.role_memberships (user_id, role, status, granted_by)
      values (v_admin, 'admin', 'active', v_granter)
      on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
    insert into public.admin_profiles (user_id, granted_by, scopes)
      values (v_admin, v_granter, array['finance']::text[])
      on conflict (user_id) do update set scopes = array['finance']::text[], granted_by = excluded.granted_by;

    -- A TDS rate in force on India's date that is not a placeholder, a TAN,
    -- and the switch on with every ancestor: all undone below.
    update public.tax_rates
       set note = '266 probe rate, rolled back'
     where kind = 'tds' and effective_from <= v_today
       and (effective_to is null or effective_to > v_today);
    if not found then
      insert into public.tax_rates (kind, code, label, rate_bps, threshold_paise, effective_from, note)
      values ('tds', '194J', '266 probe rate', 1000, 3000000, v_today - 1, '266 probe rate, rolled back');
    end if;
    update public.tax_identity set tan = coalesce(nullif(btrim(tan), ''), 'BLRA00000A') where id;
    if not found then
      insert into public.tax_identity (id, tan) values (true, 'BLRA00000A');
    end if;

    v_key := 'enableTdsDeductions';
    v_depth := 0;
    update public.feature_flags set rollout = 'all' where key = v_key;
    if not found then
      raise exception 'tds-266-probe-skip: there is no enableTdsDeductions flag';
    end if;
    loop
      select f.parent_key into v_parent from public.feature_flags f where f.key = v_key;
      v_parent := nullif(btrim(coalesce(v_parent, '')), '');
      exit when v_parent is null or v_depth > 10;
      update public.feature_flags set rollout = 'all' where key = v_parent;
      v_key := v_parent;
      v_depth := v_depth + 1;
    end loop;

    -- A payout waiting to be sent, and two already paid either side of the
    -- instant 1 April 2027 begins in India (18:30 UTC on 31 March).
    insert into public.payouts (id, mentor_id, session_id, amount_paise, tranche, status)
      values (v_pending, v_mentor, null, 50000, 1, 'pending');
    insert into public.payouts (mentor_id, session_id, amount_paise, tranche, status, paid_at) values
      (v_mentor, null, 1000, 1, 'paid', timestamptz '2027-03-31 18:00:00+00'),
      (v_mentor, null, 2000, 1, 'paid', timestamptz '2027-03-31 18:45:00+00');

    -- ── A: the ledger row is stamped with India's year ──
    v_stage := 'apply';
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    v_res := public.apply_payout_tds(v_pending);
    select * into v_ledger from public.tds_ledger l where l.payout_id = v_pending;
    if (v_res->>'applied')::boolean is not true or v_ledger.id is null
       or v_ledger.financial_year <> public.indian_financial_year_at(now()) then
      raise exception '266: the TDS ledger row is not in the Indian year - % / %', v_res, row_to_json(v_ledger);
    end if;
    v_res := public.compute_payout_tds(v_mentor, 1000);
    if v_res->>'financial_year' <> public.indian_financial_year_at(now())
       or (v_res->>'cumulative_gross_paise')::bigint <> 51000 then
      raise exception '266: the cumulative TDS figure is not read from India''s year - %', v_res;
    end if;

    -- ── B: the statement puts each payout in India's year ──
    v_stage := 'statement';
    perform set_config('request.jwt.claim.sub', v_mentor::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_mentor::text, 'role', 'authenticated')::text, true);
    v_res := public.earnings_statement(v_mentor, '2026-27');
    if (v_res->>'gross_paise')::bigint <> 1000 or json_array_length(v_res->'payouts') <> 1 then
      raise exception '266: 23:30 IST on 31 March 2027 is not in 2026-27 - %', v_res;
    end if;
    v_res := public.earnings_statement(v_mentor, '2027-28');
    if (v_res->>'gross_paise')::bigint <> 2000 or json_array_length(v_res->'payouts') <> 1 then
      raise exception '266: 00:15 IST on 1 April 2027 is not in 2027-28 - %', v_res;
    end if;

    raise exception 'tds-266-probe-rollback';
  exception when others then
    if sqlerrm like 'tds-266-probe-rollback%' then
      raise notice '266: TDS is computed, stamped and stated in the Indian financial year; a payout at 00:15 IST on 1 April is in the new year - all rolled back';
    elsif sqlerrm like 'tds-266-probe-skip%' then
      raise notice '266: TDS probe SKIPPED - %', sqlerrm;
    elsif sqlerrm like '266:%' then
      raise;
    elsif v_stage = 'arrange' then
      raise notice '266: TDS probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    else
      raise exception '266: the TDS path failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  if exists (select 1 from public.payouts p where p.mentor_id = v_mentor)
     or exists (select 1 from public.tax_rates t where t.note = '266 probe rate, rolled back')
     or exists (select 1 from public.admin_email_domains x where x.domain = 'tds266-probe.invalid') then
    raise exception '266: the TDS probe left rows behind - the rollback did not take';
  end if;
end $$;


-- ═══════════════════════════════════════════════════════════════════════
--  The flags the proofs switched are exactly as they were.
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if exists (
       select f.key, f.rollout, f.enabled, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled
         from public.feature_flags f
       except
       select b.key, b.rollout, b.enabled, b.learner_enabled, b.mentor_enabled, b.anonymous_enabled
         from m266_flags_before b) then
    raise exception '266: the proofs did not roll back - a feature flag is not as it was';
  end if;
end $$;

drop table m266_flags_before;
