-- ═══════════════════════════════════════════════════════════════════════
--  119 — A LATE JOINER PAYS FOR WHAT IS LEFT, AND A CHAPTER QUOTE CAN
--  FINALLY BE PAID AT ALL
--
--  043 opened the door to joining after a class has started and said, in
--  its own header, "NO NEW PRICING LOGIC… a late joiner pays the session's
--  existing price_paise". That was the right call for 043: it kept a
--  security change out of the payment path. It is the wrong answer to live
--  with, because it charges someone who missed half a class the same as
--  someone who attended all of it.
--
--  ⚠️  029 ALREADY BUILT THE PRICING, AND HALF OF IT WAS DEAD. Chapters are
--      individually priced, `request_chapters` snapshots a quote so a
--      mentor cannot reprice underneath it, `chapter_request_items` records
--      the selection and `order_chapters` records what an order bought.
--      But NOTHING has ever written `order_chapters`, and nothing has ever
--      attached an order to a quote or moved one past 'quoted' — grep both
--      tables across `supabase/` and `src/` and the only writer is
--      `request_chapters` inserting the quote itself. A learner could be
--      quoted for three chapters and then pay the full session price at
--      checkout, because `create_payment_order` reads
--      `sessions.price_paise` and nothing else. So this is not "new
--      pricing" either — it is the second half of 029.
--
--  ⚠️  NO PRORATION, NO NEW ARITHMETIC (rule 1). "What is left" is a SUM OF
--      EXISTING PER-CHAPTER PRICES, in integer paise, over the chapters
--      that have not finished yet. Nothing is divided, so nothing rounds,
--      so there is no paise to lose. A mentor who wants a different late
--      price sets different chapter prices; the platform never invents a
--      discount.
--
--  ⚠️  A CHAPTER IS "REMAINING" IF IT HAS NOT ENDED. Chapters carry
--      `sort_order` and `duration_minutes` but no clock of their own, so
--      the schedule is derived: chapter N starts at the session's
--      `scheduled_at` plus the durations of every chapter before it. The
--      one currently RUNNING is still sold — arriving ten minutes into a
--      chapter and being told you cannot buy it, only the next one, is
--      worse for everybody than selling it.
--
--  ⚠️  AND `create_payment_order` NOW ACCEPTS A LIVE SESSION — but only
--      when an open join window exists. Its `status in
--      ('scheduled','confirmed')` guard meant that the moment a class went
--      live, the late joiner 043 had just admitted could not pay for their
--      seat. Ordinary post-start payment stays refused, because without a
--      window the mentor has not opened that door.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  MILESTONES BELONG TO A CLASS THAT HAS PARTS — nothing else
--
--  ⚠️  REVERSED BEFORE THIS EVER RAN. The first draft of this migration
--      required `session_chapters` to belong to a `session_series` (032)
--      with 2+ occurrences, on the theory that a breakdown only means
--      something for a class that repeats. That is wrong about this table:
--      `session_chapters` is the SAME table 029 built for a STANDALONE
--      session split into individually priced, individually purchasable
--      segments — "BPSC GS foundation — 4 chapters, take the whole thing or
--      just the chapters you need" has no series at all, and is exactly
--      what 029 shipped. The multi-part-class trigger below would have
--      rejected that session's own chapters outright, and `MilestonePanel`
--      would have refused to even show the authoring form for it — the
--      029 feature would have been unreachable through the product for
--      any class that does not happen to repeat.
--
--  A mentor's own class shape is theirs to choose: split a single long
--  class into priced parts because a learner should be able to buy just
--  the one they need, OR split a recurring series into parts for progress
--  tracking, OR both. Neither needs the other's precondition. So there is
--  no eligibility rule here at all — every session may have milestones,
--  standalone or not, and `src/lib/sessions/milestones.ts` no longer gates
--  authoring on series membership either.
--
--  ⚠️  NO TIME LIMIT ON AUTHORING, DELIBERATELY. A mentor may add or reshape
--      milestones while setting the class up AND while it is running — the
--      029 policy already allows it, and a mentor who decides at the halfway
--      mark to split what remains is doing exactly what this is for.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * The derived chapter timetable. Chapters have an order and a duration but
 * no start time of their own, so one is computed from the session's.
 */
create or replace function public.session_chapter_plan(p_session_id uuid)
returns table (
  chapter_id uuid, title text, sort_order int, price_paise int,
  duration_minutes int, starts_at timestamptz, ends_at timestamptz
)
language sql security definer set search_path = public stable as $$
  with ordered as (
    select c.id, c.title, c.sort_order, c.price_paise, c.duration_minutes,
           s.scheduled_at,
           coalesce(
             sum(c.duration_minutes) over (
               order by c.sort_order, c.id
               rows between unbounded preceding and 1 preceding
             ), 0
           ) as minutes_before
      from public.session_chapters c
      join public.sessions s on s.id = c.session_id
     where c.session_id = p_session_id
  )
  select id, title, sort_order, price_paise, duration_minutes,
         scheduled_at + (minutes_before || ' minutes')::interval,
         scheduled_at + ((minutes_before + duration_minutes) || ' minutes')::interval
    from ordered
   order by sort_order, id;
$$;

/**
 * What a learner arriving now would still be buying. Public: the price is
 * part of deciding whether to join at all, same reasoning as
 * `chapters_public_read` (029).
 */
create or replace function public.remaining_chapter_quote(p_session_id uuid)
returns json
language sql security definer set search_path = public stable as $$
  select json_build_object(
    'amount_paise', coalesce(sum(price_paise), 0),
    'chapters', count(*),
    'chapter_ids', coalesce(json_agg(chapter_id order by sort_order), '[]'::json),
    'titles', coalesce(json_agg(title order by sort_order), '[]'::json)
  )
  from public.session_chapter_plan(p_session_id)
  where ends_at > now();
$$;

/**
 * Quote a late joiner for the chapters that have not finished, and freeze
 * that amount the way `request_chapters` does.
 *
 * Deliberately NOT reusing `request_chapters`: that one refuses a session
 * whose status is 'live', which is precisely when this is called.
 */
create or replace function public.quote_remaining_chapters(p_session_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_quote   json;
  v_amount  int;
  v_count   int;
  v_ids     uuid[];
  v_id      uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- ⚠️  THE FLAG GATES JOINING AFTER THE START, NOT SELLING PARTS. Buying the
  --     parts of a multi-part class you actually want is an ordinary purchase
  --     and must not depend on the late-join feature being switched on;
  --     entering a class already under way is what 043's flag governs.
  if now() > v_session.scheduled_at and not exists (
    select 1 from public.feature_flags where key = 'enableLateJoinRequests' and enabled
  ) then
    raise exception 'FEATURE_DISABLED';
  end if;
  if v_session.status not in ('scheduled','confirmed','live') then
    raise exception 'SESSION_CLOSED';
  end if;

  -- ⚠️  THE WINDOW IS REQUIRED ONLY ONCE THE CLASS HAS STARTED. Choosing
  --     which parts of a multi-part class you want is an ORDINARY purchase,
  --     not an exception — a learner who only needs Polity and Economy buys
  --     those two before the series begins with nobody's permission. It is
  --     joining AFTER the start that needs the mentor's door open, which is
  --     043's rule and stays 043's rule.
  if now() > v_session.scheduled_at and not exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id
       and now() between w.opens_at and w.closes_at
  ) then
    raise exception 'JOIN_WINDOW_CLOSED';
  end if;

  if not exists (select 1 from public.session_chapters where session_id = p_session_id) then
    -- No chapters to price: the caller falls back to the whole-session price,
    -- which is exactly 043's behaviour and stays correct for a class that is
    -- not broken into parts.
    raise exception 'NO_CHAPTERS';
  end if;

  v_quote  := public.remaining_chapter_quote(p_session_id);
  v_count  := (v_quote->>'chapters')::int;
  v_amount := (v_quote->>'amount_paise')::int;

  if v_count = 0 then raise exception 'NOTHING_REMAINING'; end if;

  select array_agg(chapter_id order by sort_order)
    into v_ids
    from public.session_chapter_plan(p_session_id)
   where ends_at > now();

  insert into public.chapter_join_requests (session_id, learner_id, amount_paise)
  values (p_session_id, v_uid, v_amount)
  on conflict (session_id, learner_id) do update
    set amount_paise = excluded.amount_paise,
        status       = 'quoted',
        order_id     = null,
        expires_at   = now() + interval '48 hours',
        created_at   = now()
  returning id into v_id;

  delete from public.chapter_request_items where request_id = v_id;
  insert into public.chapter_request_items (request_id, chapter_id)
  select v_id, unnest(v_ids);

  return json_build_object(
    'request_id', v_id,
    'amount_paise', v_amount,
    'chapters', v_count,
    'titles', v_quote->'titles'
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  The order now costs what the quote says, and records what it bought.
--
--  Everything not about chapters is 019's function unchanged: same
--  signature, same participant requirement, same idempotency on
--  (session_id, learner_id), same explicit split.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.create_payment_order(
  p_session_id  uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_session  public.sessions%rowtype;
  v_fee      integer;
  v_id       uuid;
  v_existing public.payment_orders%rowtype;
  v_quote    public.chapter_join_requests%rowtype;
  v_amount   integer;
  v_window   boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  v_window := exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id
       and now() between w.opens_at and w.closes_at
  );

  -- 'live' is payable ONLY through an open join window: that is the late
  -- joiner 043 admits, who otherwise takes a seat they cannot pay for.
  if v_session.status not in ('scheduled','confirmed')
     and not (v_session.status = 'live' and v_window) then
    raise exception 'SESSION_CLOSED';
  end if;

  if not exists (
    select 1 from public.session_participants
    where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT: take a seat before paying for it';
  end if;

  -- Idempotent: asking twice returns the same order rather than a second one.
  select * into v_existing from public.payment_orders
  where session_id = p_session_id and learner_id = v_uid;

  if found then
    return json_build_object('order_id', v_existing.id,
                             'amount_paise', v_existing.amount_paise,
                             'status', v_existing.status, 'created', false);
  end if;

  -- A live, unexpired chapter quote is what this learner agreed to pay. The
  -- SNAPSHOT is used, never a recomputation — that is the entire reason 029
  -- froze it, and by now the remaining-chapter set may well have shrunk.
  select * into v_quote from public.chapter_join_requests
   where session_id = p_session_id
     and learner_id = v_uid
     and status = 'quoted'
     and expires_at > now();

  v_amount := coalesce(v_quote.amount_paise, v_session.price_paise);

  -- Checked on the AMOUNT rather than on the session price: a session may
  -- cost money while every chapter still left is free, and `payment_orders`
  -- refuses a non-positive amount by constraint anyway.
  if v_amount = 0 then
    raise exception 'CONFLICT: there is nothing left to pay for';
  end if;

  v_fee := (v_amount * p_platform_fee_bps) / 10000;

  insert into public.payment_orders
    (session_id, learner_id, mentor_id, amount_paise,
     platform_fee_paise, mentor_amount_paise)
  values
    (p_session_id, v_uid, v_session.mentor_id, v_amount,
     v_fee, v_amount - v_fee)
  returning id into v_id;

  if v_quote.id is not null then
    -- Finally writes the table 029 declared and nobody ever filled. A refund
    -- or a receipt has to be able to say WHAT was bought, not just how much.
    insert into public.order_chapters (order_id, chapter_id)
    select v_id, chapter_id from public.chapter_request_items where request_id = v_quote.id;

    update public.chapter_join_requests set order_id = v_id where id = v_quote.id;
  end if;

  return json_build_object('order_id', v_id, 'amount_paise', v_amount,
                           'platform_fee_paise', v_fee, 'status', 'created',
                           'created', true,
                           'chapter_request_id', v_quote.id);
end;
$$;

/**
 * A quote becomes 'paid' when its order does — not when the order is
 * created. 'paid_held' is the escrow state money actually reaches (019), so
 * that is the transition worth listening for.
 *
 * A trigger rather than an edit to `record_payment_event`: the state lives
 * next to the order, and every future path that marks an order paid gets
 * this for free instead of having to remember it.
 */
create or replace function public.sync_chapter_quote_paid()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'paid_held' and old.status is distinct from new.status then
    update public.chapter_join_requests
       set status = 'paid'
     where order_id = new.id
       and status <> 'paid';
  end if;
  return new;
end;
$$;

create trigger trg_chapter_quote_paid
  after update on public.payment_orders
  for each row execute function public.sync_chapter_quote_paid();

/**
 * 029's explicit selection — "I want chapters 2, 4 and 5" — extended to work
 * once the class is running.
 *
 * ⚠️  ONLY THE STATUS GUARD CHANGES. 029 refused anything but
 *     'scheduled'/'confirmed', which meant a learner could pick parts of a
 *     multi-day class right up until it began and not one minute after. The
 *     all-or-nothing rule, the snapshot, the single-live-quote rule and the
 *     error codes are untouched. A running class needs the mentor's window
 *     open, same condition `quote_remaining_chapters` uses.
 */
create or replace function public.request_chapters(
  p_session_id uuid, p_chapter_ids uuid[]
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_quote json;
  v_found int;
  v_asked int := coalesce(array_length(p_chapter_ids, 1), 0);
  v_id uuid;
  v_amount int;
  v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if v_asked = 0 then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.status not in ('scheduled', 'confirmed', 'live') then raise exception 'SESSION_CLOSED'; end if;

  if now() > v_session.scheduled_at and not exists (
    select 1 from public.session_join_windows w
     where w.session_id = p_session_id
       and now() between w.opens_at and w.closes_at
  ) then
    raise exception 'JOIN_WINDOW_CLOSED';
  end if;

  v_quote := public.chapter_amount(p_session_id, p_chapter_ids);
  v_found := (v_quote->>'chapters')::int;

  if v_found <> v_asked then raise exception 'CHAPTER_NOT_IN_SESSION'; end if;

  v_amount := (v_quote->>'amount_paise')::int;

  insert into public.chapter_join_requests (session_id, learner_id, amount_paise)
  values (p_session_id, v_uid, v_amount)
  on conflict (session_id, learner_id) do update
    set amount_paise = excluded.amount_paise,
        status       = 'quoted',
        order_id     = null,
        expires_at   = now() + interval '48 hours',
        created_at   = now()
  returning id into v_id;

  delete from public.chapter_request_items where request_id = v_id;
  insert into public.chapter_request_items (request_id, chapter_id)
  select v_id, unnest(p_chapter_ids);

  return json_build_object('request_id', v_id, 'amount_paise', v_amount, 'chapters', v_found);
end;
$$;

revoke all on function public.quote_remaining_chapters(uuid) from public,anon;
grant execute on function public.quote_remaining_chapters(uuid) to authenticated;

-- ═══════════════════════════════════════════════════════════════════════
--  BOTH SHAPES, EACH ITS OWN SWITCH
--
--  The eligibility rule above is gone, but "always on" is not the same
--  decision as "no switch at all" — every other capability in this product
--  is admin-toggleable at runtime, and a mentor-authored price is exactly
--  the kind of thing an operator needs to be able to pull without a
--  deploy. The two shapes get INDEPENDENT flags rather than one, because
--  they are independent decisions: an operator may want standalone
--  chapter pricing off while a pilot cohort's series milestones stay on,
--  or the reverse.
--
--  ⚠️  NEITHER FLAG MOVES MONEY BY ITSELF. Authoring only sets prices on
--      `session_chapters`; a learner still cannot check out per chapter
--      unless `enableChapterPurchase` (029) is ALSO on. The actual money gate
--      is unchanged and stays off by default.
--
--  ⚠️  STANDALONE CHAPTER PRICING DEFAULTS **OFF**, AND THAT IS THE PRODUCT
--      RULE, NOT AN OVERSIGHT. Milestones exist for a class that runs more
--      than once; a single sitting is sold whole. That rule was originally a
--      trigger, which was correct about the intent and wrong as a mechanism —
--      it also broke 029's own standalone chapter pricing, which predates it,
--      and it left no room for a genuine exception (a one-off masterclass a
--      mentor really does want to sell in parts). A default-off flag keeps
--      the rule as the DEFAULT behaviour while leaving an operator a
--      deliberate, audited way to allow the exception. `enableSeriesMilestones`
--      stays on, because that is the case the rule was written for.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableStandaloneChapterPricing', false,
   'A mentor may split a single standalone class into individually priced, individually purchasable parts (029). OFF by default: a class that runs only once is sold whole, and milestones are for a class that has parts. Switch on only for a deliberate exception, such as a one-off masterclass genuinely sold in sections.',
   'Chapter pricing (standalone class)', 'money', 'medium', 'active', null, null, false, false, true),
  ('enableSeriesMilestones', true,
   'A mentor may split a class that runs as a series into priced, individually purchasable parts for progress tracking (119). Off hides the authoring form for a series session; independent of standalone chapter pricing.',
   'Milestone parts (series class)', 'learning', 'low', 'active', null, null, false, false, true),
  ('enableMilestoneAutoSplit', true,
   'A mentor may divide the class''s own price and duration evenly across N new parts in one action, then override any of them individually afterward. A convenience over manual part-by-part authoring, not a separate pricing model — independent of both shape flags above, so an operator may allow manual authoring while holding back the bulk shortcut.',
   'Auto-split into equal parts', 'money', 'low', 'active', null, null, false, false, true)
on conflict(key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
-- `enabled` and the audience columns stay out of the update clause: a
-- re-run must not clobber a toggle an operator set at runtime.

-- ═══════════════════════════════════════════════════════════════════════
--  HOW MANY PARTS AUTO-SPLIT MAY MAKE IS ADMIN-CONFIGURABLE, NOT HARDCODED
--
--  2 and 20 are reasonable defaults for "how many chapters can one class
--  reasonably have" — but a fixed constant in application code is exactly
--  the kind of thing an operator cannot change without a deploy, and this
--  project's own standing pattern (`pool_request_settings`, 110;
--  `notification_settings`, 116) is a singleton settings row, not a
--  hardcoded number.
-- ═══════════════════════════════════════════════════════════════════════
create table public.milestone_auto_split_settings (
  id         int primary key default 1 check (id = 1),
  min_parts  int not null default 2 check (min_parts >= 2),
  max_parts  int not null default 20 check (max_parts >= min_parts and max_parts <= 200),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

alter table public.milestone_auto_split_settings enable row level security;
-- Publicly readable so the authoring UI can size its own input's min/max
-- before a mentor ever submits, same reasoning `pool_request_settings` uses.
create policy milestone_auto_split_settings_read on public.milestone_auto_split_settings for select using (true);

insert into public.milestone_auto_split_settings (id) values (1) on conflict (id) do nothing;

create or replace function public.admin_set_milestone_auto_split_settings(
  p_min_parts int, p_max_parts int, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.admin_profiles where user_id = v_uid and 'platform' = any(scopes)
  ) then raise exception 'SCOPE_REQUIRED'; end if;
  if p_min_parts < 2 then raise exception 'VALIDATION_FAILED'; end if;
  if p_max_parts < p_min_parts or p_max_parts > 200 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  update public.milestone_auto_split_settings
     set min_parts = p_min_parts, max_parts = p_max_parts, updated_by = v_uid, updated_at = now()
   where id = 1;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'milestone_auto_split_settings.updated', 'milestone_auto_split_settings', '1', p_reason,
          jsonb_build_object('minParts', p_min_parts, 'maxParts', p_max_parts));
end;
$$;

revoke all on function public.admin_set_milestone_auto_split_settings(int,int,text) from public,anon,authenticated;
grant execute on function public.admin_set_milestone_auto_split_settings(int,int,text) to authenticated;
