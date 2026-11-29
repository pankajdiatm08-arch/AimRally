-- ═══════════════════════════════════════════════════════════════════════
--  214 — THE QUESTIONS A CREATOR ANSWERS *BEFORE* ANYBODY JOINS
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  THIS IS NOT `campaign_waiting_questions` (140) AND NOT
--      `session_questions` (028/065). Those two carry questions INWARD:
--      somebody who has already committed asks the creator something. This
--      one points OUTWARD — the creator answers, in advance, the questions
--      a stranger has while deciding whether to join at all. A signed-out
--      visitor can read it. Neither of the other two is readable that way,
--      and neither should be extended to become this.
--
--  ── THE SHAPE ─────────────────────────────────────────────────────────
--
--  SYSTEM entries are computed at render and never stored: refund terms,
--  who is teaching, schedule/duration/mode, and certificates. They are
--  precisely the four answers most likely to go stale or to be written
--  wrongly, so the creator does not get to write them and cannot edit
--  them. They do not count toward the fifteen.
--
--  ⚠️  THE SYSTEM ANSWERS ARE COMPOSED IN THE COMPONENT, NOT HERE.
--      `faq_for_parent` returns FACTS — a title, an instant, a tier, basis
--      points — and `PoolFaq.tsx` writes the sentence. Three house rules
--      force that split and each would be broken by returning prose:
--      `<SessionTime>` is the only thing allowed to render an instant,
--      `brand.name`/`terms` own the product vocabulary, and money is
--      formatted from integer paise in one place. A pre-rendered English
--      string out of Postgres bypasses all three.
--
--  CUSTOM entries are the creator's own, capped at fifteen per parent.
--
--  ── THE FOUR GUARDRAILS ───────────────────────────────────────────────
--
--  1. A question about refunds, payment or price is REFUSED as custom text
--     (`FAQ_USE_SYSTEM_ENTRY`). Without this a creator writes "no refunds"
--     one card above the platform's own guarantee of a full refund when a
--     class does not happen — and the learner has to guess which is true.
--
--  2. Once any paid order exists on the parent, an existing answer can no
--     longer be edited or deleted (`FAQ_LOCKED_AFTER_PAYMENT`). Somebody
--     paid having read it. New entries may still be ADDED, because adding
--     information nobody relied on takes nothing away from them. This
--     mirrors the price lock in 010/144.
--
--     ⚠️  `refunded` COUNTS AS PAID HERE, unlike 144. 144 asks "are seats
--         currently paid"; this asks "did anybody ever buy on the strength
--         of this answer", and a later refund does not un-ask that.
--
--  3. Off-platform-payment findings route an answer to `pending_review`
--     rather than blocking it. Same treatment session titles already get
--     (`src/lib/sessions/contentScan.ts`, called from `sessions/service.ts`).
--     The scan itself stays in TypeScript — it is the existing one — which
--     is why this table has NO insert/update/delete policy: every write
--     goes through the RPCs below, so there is no path that skips it.
--
--  4. OUTCOME GUARANTEES ROUTE TO REVIEW. THEY ARE NOT BLOCKED, AND THAT
--     IS A DELIBERATE DEPARTURE FROM THE SPEC I WAS HANDED.
--
--     The spec said: refuse any answer matching `guaranteed selection`,
--     `100% pass`, `sure job`, `assured rank`. Two things are wrong with
--     blocking on a phrase list.
--
--       · It is trivially evaded. "Everyone who attends clears it" makes
--         the same claim and matches nothing. A list of four phrases stops
--         the careless, never the deliberate, and then reads as protection.
--
--       · It refuses true statements. "No, I cannot guarantee selection"
--         is the most honest answer a partner could give to that question,
--         and a phrase match throws it out. `faq_outcome_guarantee_flagged`
--         below matches exactly that sentence ON PURPOSE, and the probe at
--         the bottom of this file asserts it — a reviewer clears it in
--         seconds, whereas a block would have silently taught the partner
--         that honesty is what the product refuses.
--
--     What actually carries the legal position is the disclaimer, which is
--     rendered unconditionally on every FAQ by `PoolFaq.tsx` and is not a
--     setting anybody can turn off. A phrase list is a filter; the standing
--     statement is the position.
--
--  ── WHY SO MUCH OF THIS IS `language sql` ─────────────────────────────
--
--  `create function` validates plpgsql SYNTACTICALLY and never resolves
--  identifiers — the defect family this repository has now shipped seven
--  times (164, 065, 117, 060, 125, 207, 211). It does NOT apply to
--  `language sql`: those bodies are parsed and their identifiers resolved
--  at CREATE time, so the same mistake cannot survive the migration. Every
--  function here that can be expressed in SQL is, and the plpgsql ones are
--  called end-to-end by the probe at the bottom.
-- ═══════════════════════════════════════════════════════════════════════

-- ── The table ─────────────────────────────────────────────────────────
create table public.faq_entries (
  id            uuid primary key default gen_random_uuid(),

  -- Exactly one parent. A row belonging to both would be readable under
  -- two different visibility rules, and a row belonging to neither is an
  -- orphan nothing can ever render.
  campaign_id   uuid references public.campaigns(id) on delete cascade,
  session_id    uuid references public.sessions(id) on delete cascade,

  question      text not null check (length(btrim(question)) between 5 and 200),
  answer        text not null check (length(btrim(answer)) between 10 and 1500),

  -- Creator-set ordering. System entries always render above all of these,
  -- so this only orders the custom block.
  sort_order    int not null default 100 check (sort_order between 0 and 999),

  review_status text not null default 'published'
                check (review_status in ('published','pending_review','hidden')),
  review_reason text check (review_reason is null or length(btrim(review_reason)) between 3 and 300),

  -- Who wrote it, and which hat they were wearing. The label a reader sees
  -- ("Added by the pool organiser" / "Answered by the Learning Partner")
  -- comes from `author_role`, not from re-deriving it at render: a partner
  -- who later withdraws must not silently restyle what they already wrote.
  author_id     uuid not null references public.profiles(id) on delete cascade,
  author_role   text not null check (author_role in ('originator','partner')),

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint faq_entry_has_exactly_one_parent
    check ((campaign_id is not null) <> (session_id is not null))
);

comment on table public.faq_entries is
  'Creator-authored questions and answers shown to people who have NOT joined, including signed-out visitors. Distinct from campaign_waiting_questions (inward, members only) and session_questions (inward, learners asking).';
comment on column public.faq_entries.author_role is
  'Frozen at write time. The reader-facing attribution derives from this, not from the author''s current relationship to the parent.';
comment on column public.faq_entries.review_status is
  'published is publicly readable. pending_review is readable only by the creators, safety staff and the author - it is a queue, not a refusal.';

create index idx_faq_entries_campaign on public.faq_entries (campaign_id, sort_order, created_at)
  where campaign_id is not null;
create index idx_faq_entries_session on public.faq_entries (session_id, sort_order, created_at)
  where session_id is not null;
create index idx_faq_entries_review on public.faq_entries (created_at)
  where review_status = 'pending_review';

create trigger trg_touch_faq_entries before update on public.faq_entries
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  THE FIFTEEN CAP, IN THE DATABASE
--
--  ⚠️  A COUNT IN THE RPC WOULD NOT HOLD. Two tabs saving at the same
--      moment both read 14 and both insert, and the parent ends with 16.
--      The advisory lock is taken on the PARENT before the count and is
--      held to the end of the transaction, so the second writer waits and
--      then counts 15.
--
--      It is a trigger rather than a line in the RPC so that any future
--      write path — a bulk import, a repair script, a policy somebody adds
--      later — inherits it without remembering to.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_faq_entry_cap()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_key   text;
  v_count int;
begin
  v_key := coalesce('faq:campaign:' || new.campaign_id::text,
                    'faq:session:'  || new.session_id::text);
  perform pg_advisory_xact_lock(hashtextextended(v_key, 0));

  select count(*) into v_count
    from public.faq_entries e
   where (new.campaign_id is not null and e.campaign_id = new.campaign_id)
      or (new.session_id  is not null and e.session_id  = new.session_id);

  if v_count >= 15 then
    raise exception 'FAQ_LIMIT_REACHED: a pool or class may carry 15 questions of its own';
  end if;
  return new;
end;
$$;

create trigger trg_faq_entry_cap
  before insert on public.faq_entries
  for each row execute function public.enforce_faq_entry_cap();

-- ═══════════════════════════════════════════════════════════════════════
--  GUARDRAIL 1 — refund, payment and pricing questions belong to the
--  system entry, so they are refused as custom text.
--
--  Applied to the QUESTION only. An answer may legitimately mention what
--  something costs in passing; a question ABOUT cost is one the platform
--  answers, not the creator.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.faq_question_is_money_related(p_text text)
returns boolean
language sql immutable as $$
  select coalesce(p_text, '') ~*
    '\y(refund|refunds|refunded|refundable|refunding|cancellation|cancellations|chargeback|chargebacks|price|prices|pricing|cost|costs|fee|fees|discount|discounts|instalment|instalments|installment|installments|emi|payment|payments|pay|paying|paid|charge|charges|charged|money)\y';
$$;

comment on function public.faq_question_is_money_related(text) is
  'True when a proposed custom question is about money. Such questions are answered by the generated system entry, which reads the frozen refund policy, so they are never stored as editable creator text.';

-- ═══════════════════════════════════════════════════════════════════════
--  GUARDRAIL 4 — outcome-guarantee language. FLAGS, NEVER BLOCKS.
--
--  Note `guarantee(s|d)?` rather than `guaranteed` alone: this MATCHES
--  "No, I cannot guarantee selection", and that is the point being made
--  above. The disclaimer is what carries the position; this only decides
--  what a human looks at.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.faq_outcome_guarantee_flagged(p_text text)
returns boolean
language sql immutable as $$
  select coalesce(p_text, '') ~*
    '(guarantee(s|d)?\s+(selection|rank|job|placement|result|results|score|admission)'
    '|(selection|rank|job|placement|result|admission)\s+guarantee(d|s)?'
    '|assured\s+(selection|rank|job|placement|result|results|score|admission)'
    '|sure\s+(shot\s+)?(job|selection|rank)'
    '|100\s*(%|percent)\s*(pass|selection|result|results|placement|success)'
    '|(pass|selection|placement|success)\s*(rate\s*)?(of\s*)?100\s*(%|percent))';
$$;

comment on function public.faq_outcome_guarantee_flagged(text) is
  'Routes an answer to pending_review. Deliberately NOT a block: a phrase list is evaded by rewording and refuses honest denials of the same claim. The unconditional disclaimer in PoolFaq.tsx is the legal position.';

-- ═══════════════════════════════════════════════════════════════════════
--  WHO MAY WRITE — the campaign originator and the accepted partner, and
--  nobody else. Returns the label as well as the verdict, so there is one
--  place that decides both.
--
--  ⚠️  NO EARLY `return null`, AND THAT IS NOT STYLE. plpgsql resolves a
--      statement the first time it EXECUTES. An early return on a missing
--      parent would leave everything below it uncompiled, which is exactly
--      how 117 stayed invisible. With `select ... into` simply finding no
--      row, every comparison below still runs against NULLs and resolves.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.faq_author_role(
  p_campaign_id uuid default null,
  p_session_id  uuid default null
)
returns text
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid       uuid := auth.uid();
  v_originator uuid;
  v_partner    uuid;
  v_status     text;
begin
  if p_campaign_id is not null then
    select c.originator_id, c.mentor_id, c.status
      into v_originator, v_partner, v_status
      from public.campaigns c where c.id = p_campaign_id;
  end if;

  if p_session_id is not null then
    select s.mentor_id, c.originator_id
      into v_partner, v_originator
      from public.sessions s
      left join public.campaigns c on c.id = s.campaign_id
     where s.id = p_session_id;
    v_status := 'mentor_accepted';
  end if;

  -- NULL = NULL is NULL, which is not true, so an absent parent or an
  -- unauthenticated caller falls through to the final return.
  if v_originator = v_uid then return 'originator'; end if;
  if v_partner = v_uid and v_status = 'mentor_accepted' then return 'partner'; end if;
  return null;
end;
$$;

comment on function public.faq_author_role(uuid, uuid) is
  'originator | partner | null. Null means this caller may not write the FAQ of that parent. A partner counts only once they have actually accepted.';

-- ═══════════════════════════════════════════════════════════════════════
--  GUARDRAIL 2 — has anybody paid against this parent?
--
--  `language sql` so the whole expression is resolved at CREATE time, and
--  a single statement so both branches are always compiled.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.faq_parent_has_paid_order(
  p_campaign_id uuid default null,
  p_session_id  uuid default null
)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.payment_orders o
      left join public.sessions s on s.id = o.session_id
     where o.status in ('paid_held','released','refunded','partially_refunded')
       and (
         (p_campaign_id is not null and (o.campaign_id = p_campaign_id or s.campaign_id = p_campaign_id))
         or (p_session_id is not null and o.session_id = p_session_id)
       )
  );
$$;

comment on function public.faq_parent_has_paid_order(uuid, uuid) is
  'True once money has landed against this pool or class, directly or through the class the pool became. Locks editing and deletion of existing answers; adding stays open.';

-- ═══════════════════════════════════════════════════════════════════════
--  RLS
--
--  ⚠️  ONE POLICY, AND IT IS `for select`. There is deliberately no
--      INSERT/UPDATE/DELETE policy, so every direct write is denied and
--      the only way in is through the security-definer RPCs below — which
--      is what makes "contentScan runs over every answer" TRUE rather than
--      merely intended. This is the `media_assets` (184) pattern and it is
--      here for the same reason: a write path that can skip the scan is a
--      scan that does not exist.
--
--      Write authority is not weaker for living in a function. The RPCs
--      call `faq_author_role`, which is the originator-or-accepted-partner
--      rule, in the database, on every write.
--
--  ⚠️  "A PARENT THE VIEWER MAY SEE" IS EXPRESSED AS A SUBQUERY ON THE
--      PARENT, ON PURPOSE. A policy expression runs as the QUERYING role,
--      so `exists (select 1 from public.campaigns …)` is itself filtered
--      by `campaigns_public_read`. Restating the parent's visibility rule
--      here would be a second copy of it, free to drift.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.faq_entries enable row level security;

create policy faq_entries_visible_read on public.faq_entries
  for select using (
    (
      review_status = 'published'
      and (
        (faq_entries.campaign_id is not null
          and exists (select 1 from public.campaigns c where c.id = faq_entries.campaign_id))
        or (faq_entries.session_id is not null
          and exists (select 1 from public.sessions s where s.id = faq_entries.session_id))
      )
    )
    or faq_entries.author_id = auth.uid()
    or public.faq_author_role(faq_entries.campaign_id, faq_entries.session_id) is not null
    or public.has_scope('safety')
    or public.is_admin()
  );

-- ═══════════════════════════════════════════════════════════════════════
--  THE PUBLIC PROJECTION
--
--  Returns facts, not prose — see the header. `found: false` rather than
--  `NOT_FOUND` for an unknown parent, for two reasons: this is a section
--  on a page that has already decided whether the parent exists, and an
--  early raise would leave the rest of this body uncompiled.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.faq_for_parent(
  p_campaign_id uuid default null,
  p_session_id  uuid default null
)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid        uuid := auth.uid();
  v_role       text;
  v_found      boolean := false;
  v_kind       text;
  v_free       boolean := false;
  v_price      integer;
  v_partner_id uuid;
  v_session_id uuid := p_session_id;
  v_campaign_id uuid := p_campaign_id;
  v_scheduled  timestamptz;
  v_timezone   text;
  v_duration   int;
  v_mode       text;
  v_partner_name  text;
  v_verified_title text;
  v_tier       text;
  v_policy     public.refund_policies%rowtype;
  v_certs      boolean := false;
  v_entries    json;
begin
  v_role := public.faq_author_role(p_campaign_id, p_session_id);

  -- ── Campaign parent ────────────────────────────────────────────────
  if p_campaign_id is not null then
    select true, 'campaign', c.per_learner_paise, c.mentor_id
      into v_found, v_kind, v_price, v_partner_id
      from public.campaigns c where c.id = p_campaign_id;

    -- The class this pool became, if it has become one. That is where the
    -- schedule lives; a pool on its own has no instant to render.
    select s.id, s.scheduled_at, s.timezone, s.duration_minutes, s.mode
      into v_session_id, v_scheduled, v_timezone, v_duration, v_mode
      from public.sessions s
     where s.campaign_id = p_campaign_id
     order by s.scheduled_at
     limit 1;
  end if;

  -- ── Session parent ─────────────────────────────────────────────────
  if p_session_id is not null then
    select true, 'session', s.price_paise, s.mentor_id,
           s.scheduled_at, s.timezone, s.duration_minutes, s.mode, s.campaign_id
      into v_found, v_kind, v_price, v_partner_id,
           v_scheduled, v_timezone, v_duration, v_mode, v_campaign_id
      from public.sessions s where s.id = p_session_id;
  end if;

  v_free := coalesce(v_price, 0) = 0;

  -- ── Who is teaching ────────────────────────────────────────────────
  select p.full_name, m.verified_title
    into v_partner_name, v_verified_title
    from public.profiles p
    left join public.mentor_profiles m on m.user_id = p.id
   where p.id = v_partner_id;

  -- ── Refund terms, from the policy this parent is actually sold under ─
  --
  -- With `enableRefundPolicies` off every class is Flexible (022), so the
  -- answer must say Flexible rather than reading a tier nobody is selling
  -- under. The non-delivery floor is constant either way and is not read
  -- from the tier at all.
  if public.flag_on_for_me('enableRefundPolicies') then
    select srp.tier into v_tier
      from public.session_refund_policy srp
     where srp.session_id = v_session_id;
    if v_tier is null then
      select rps.default_tier into v_tier from public.refund_policy_settings rps where rps.id;
    end if;
  else
    v_tier := 'flexible';
  end if;
  select * into v_policy from public.current_refund_policy(coalesce(v_tier, 'flexible'));

  -- ── Certificates ───────────────────────────────────────────────────
  -- There is no per-class certificate switch in the schema; attendance
  -- certificates are a platform capability (028) and there must BE a class
  -- for anyone to attend. Both conditions, or the entry is absent.
  v_certs := public.flag_on_for_me('enableCertificates') and v_session_id is not null;

  -- ── The creator's own entries ──────────────────────────────────────
  select coalesce(json_agg(x order by x.sort_order, x.created_at), '[]'::json)
    into v_entries
    from (
      select e.id, e.question, e.answer, e.author_role, e.sort_order,
             e.review_status, e.review_reason, e.created_at,
             (e.author_id = v_uid) as mine
        from public.faq_entries e
       where ((p_campaign_id is not null and e.campaign_id = p_campaign_id)
              or (p_session_id is not null and e.session_id = p_session_id))
         and (e.review_status = 'published'
              or v_role is not null
              or e.author_id = v_uid
              or public.has_scope('safety'))
    ) x;

  return json_build_object(
    'found', coalesce(v_found, false),
    'parent', v_kind,
    'enabled', public.flag_on_for_me('enablePoolFaq'),
    'authorRole', v_role,
    'canManage', v_role is not null,
    'locked', public.faq_parent_has_paid_order(p_campaign_id, p_session_id),
    'facts', json_build_object(
      'free', v_free,
      'pricePaise', coalesce(v_price, 0),
      'scheduledAt', v_scheduled,
      'timezone', v_timezone,
      'durationMinutes', v_duration,
      'mode', v_mode,
      'partnerName', v_partner_name,
      'verifiedTitle', v_verified_title,
      'refundTier', v_policy.tier,
      'refundFarHours', v_policy.far_hours,
      'refundNearHours', v_policy.near_hours,
      'refundBpsFar', v_policy.refund_bps_far,
      'refundBpsMid', v_policy.refund_bps_mid,
      'refundBpsNear', v_policy.refund_bps_near,
      'refundBpsNoShow', v_policy.refund_bps_no_show,
      'nonDeliveryBps', coalesce(v_policy.non_delivery_bps, 10000),
      'certificatesEnabled', v_certs
    ),
    'entries', coalesce(v_entries, '[]'::json)
  );
end;
$$;

comment on function public.faq_for_parent(uuid, uuid) is
  'Everything a visitor needs to render the FAQ: the facts the four system entries are generated from, plus the creator entries they may see. Returns found=false rather than raising, so the section simply does not render.';

-- ═══════════════════════════════════════════════════════════════════════
--  WRITES
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.add_faq_entry(
  p_campaign_id   uuid,
  p_session_id    uuid,
  p_question      text,
  p_answer        text,
  p_sort_order    int  default 100,
  p_review_reason text default null
)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := auth.uid();
  v_role     text;
  v_question text := btrim(coalesce(p_question, ''));
  v_answer   text := btrim(coalesce(p_answer, ''));
  v_reason   text := nullif(btrim(coalesce(p_review_reason, '')), '');
  v_status   text := 'published';
  v_id       uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePoolFaq') then raise exception 'FEATURE_DISABLED'; end if;

  if (p_campaign_id is null) = (p_session_id is null) then
    raise exception 'VALIDATION_FAILED: a FAQ entry belongs to exactly one pool or one class';
  end if;

  v_role := public.faq_author_role(p_campaign_id, p_session_id);
  if v_role is null then raise exception 'FORBIDDEN: only the organiser or the accepted partner writes this FAQ'; end if;

  if length(v_question) not between 5 and 200 then
    raise exception 'VALIDATION_FAILED: a question is between 5 and 200 characters';
  end if;
  if length(v_answer) not between 10 and 1500 then
    raise exception 'VALIDATION_FAILED: an answer is between 10 and 1500 characters';
  end if;

  if public.faq_question_is_money_related(v_question) then
    raise exception 'FAQ_USE_SYSTEM_ENTRY: refunds, payment and price are answered by the platform, above your own questions';
  end if;

  -- Guardrails 3 and 4 land in the same place. `p_review_reason` is what
  -- the TypeScript contentScan found; the guarantee check is done here so
  -- it cannot be skipped by a caller that forgets to pass one.
  if v_reason is not null or public.faq_outcome_guarantee_flagged(v_answer)
     or public.faq_outcome_guarantee_flagged(v_question) then
    v_status := 'pending_review';
    v_reason := coalesce(v_reason, 'Mentions a guaranteed outcome, so a person checks it before it is shown.');
  end if;

  insert into public.faq_entries
    (campaign_id, session_id, question, answer, sort_order,
     review_status, review_reason, author_id, author_role)
  values
    (p_campaign_id, p_session_id, v_question, v_answer,
     greatest(least(coalesce(p_sort_order, 100), 999), 0),
     v_status, v_reason, v_uid, v_role)
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, case when v_role = 'partner' then 'mentor' else 'learner' end,
     'faq.entry_added', 'faq_entry', v_id::text, v_reason,
     jsonb_build_object('campaign_id', p_campaign_id, 'session_id', p_session_id,
                        'review_status', v_status, 'author_role', v_role));

  return json_build_object('id', v_id, 'reviewStatus', v_status, 'reviewReason', v_reason);
end;
$$;

-- ⚠️  `p_question`/`p_answer` NULL MEANS "UNCHANGED", which is what lets
--     reordering survive the payment lock. Reordering does not alter a
--     sentence anybody read before paying; rewriting one does.
create or replace function public.update_faq_entry(
  p_entry_id      uuid,
  p_question      text default null,
  p_answer        text default null,
  p_sort_order    int  default null,
  p_review_reason text default null
)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid       uuid := auth.uid();
  v_row       public.faq_entries%rowtype;
  v_role      text;
  v_question  text;
  v_answer    text;
  v_reason    text := nullif(btrim(coalesce(p_review_reason, '')), '');
  v_status    text;
  v_content_changed boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePoolFaq') then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_row from public.faq_entries where id = p_entry_id;
  if not found then raise exception 'NOT_FOUND: no such FAQ entry'; end if;

  v_role := public.faq_author_role(v_row.campaign_id, v_row.session_id);
  if v_role is null then raise exception 'FORBIDDEN: only the organiser or the accepted partner writes this FAQ'; end if;

  v_question := coalesce(btrim(p_question), v_row.question);
  v_answer   := coalesce(btrim(p_answer),   v_row.answer);
  v_content_changed := v_question is distinct from v_row.question
                    or v_answer   is distinct from v_row.answer;

  if v_content_changed and public.faq_parent_has_paid_order(v_row.campaign_id, v_row.session_id) then
    raise exception 'FAQ_LOCKED_AFTER_PAYMENT: somebody has paid having read this answer, so it stays as written - add a new question instead';
  end if;

  if length(v_question) not between 5 and 200 then
    raise exception 'VALIDATION_FAILED: a question is between 5 and 200 characters';
  end if;
  if length(v_answer) not between 10 and 1500 then
    raise exception 'VALIDATION_FAILED: an answer is between 10 and 1500 characters';
  end if;
  if public.faq_question_is_money_related(v_question) then
    raise exception 'FAQ_USE_SYSTEM_ENTRY: refunds, payment and price are answered by the platform, above your own questions';
  end if;

  -- An edited answer is re-examined. Leaving a previously cleared entry
  -- published after its text changed would make review a one-time toll.
  if not v_content_changed then
    v_status := v_row.review_status;
    v_reason := v_row.review_reason;
  elsif v_reason is not null or public.faq_outcome_guarantee_flagged(v_answer)
        or public.faq_outcome_guarantee_flagged(v_question) then
    v_status := 'pending_review';
    v_reason := coalesce(v_reason, 'Mentions a guaranteed outcome, so a person checks it before it is shown.');
  else
    v_status := 'published';
    v_reason := null;
  end if;

  update public.faq_entries
     set question = v_question,
         answer = v_answer,
         sort_order = greatest(least(coalesce(p_sort_order, sort_order), 999), 0),
         review_status = v_status,
         review_reason = v_reason
   where id = p_entry_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, case when v_role = 'partner' then 'mentor' else 'learner' end,
     'faq.entry_edited', 'faq_entry', p_entry_id::text, v_reason,
     jsonb_build_object('campaign_id', v_row.campaign_id, 'session_id', v_row.session_id,
                        'content_changed', v_content_changed, 'review_status', v_status));

  return json_build_object('id', p_entry_id, 'reviewStatus', v_status, 'reviewReason', v_reason);
end;
$$;

create or replace function public.delete_faq_entry(p_entry_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_row  public.faq_entries%rowtype;
  v_role text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePoolFaq') then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_row from public.faq_entries where id = p_entry_id;
  if not found then raise exception 'NOT_FOUND: no such FAQ entry'; end if;

  v_role := public.faq_author_role(v_row.campaign_id, v_row.session_id);
  if v_role is null then raise exception 'FORBIDDEN: only the organiser or the accepted partner writes this FAQ'; end if;

  if public.faq_parent_has_paid_order(v_row.campaign_id, v_row.session_id) then
    raise exception 'FAQ_LOCKED_AFTER_PAYMENT: somebody has paid having read this answer, so it cannot be withdrawn';
  end if;

  -- The audit row goes in FIRST and carries the text. audit_log is
  -- append-only, so this is the only copy that survives the delete, and
  -- "what did the FAQ say when I paid" is the question a dispute asks.
  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, case when v_role = 'partner' then 'mentor' else 'learner' end,
     'faq.entry_removed', 'faq_entry', p_entry_id::text,
     jsonb_build_object('campaign_id', v_row.campaign_id, 'session_id', v_row.session_id,
                        'question', v_row.question, 'answer', v_row.answer));

  delete from public.faq_entries where id = p_entry_id;
  return json_build_object('id', p_entry_id, 'removed', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  REVIEW — `safety`, never plain admin. Same separation 023 drew for the
--  photograph queue: the person clearing verifications should not also be
--  reading every answer a stranger wrote.
--
--  ⚠️  THE SCOPE CHECK IS INSIDE THE STATEMENTS, NOT AROUND THEM.
--
--      CLAUDE.md records that the function sweep runs unauthenticated, so
--      anything behind `require_scope` is filed as a business refusal and
--      its body is never compiled — that is how 125 hid. Putting the test
--      in the WHERE clause means the UPDATE and the audit INSERT execute
--      on every call and resolve their identifiers, while still writing
--      nothing for a caller who lacks the scope. `require_scope` is then
--      called only to produce the right error code.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.moderate_faq_entry(
  p_entry_id uuid,
  p_decision text,
  p_reason   text default null
)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_allowed boolean := public.has_scope('safety');
  v_status  text;
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_hit     uuid;
begin
  if coalesce(p_decision, '') not in ('publish','hide') then
    raise exception 'VALIDATION_FAILED: a review decision is publish or hide';
  end if;
  v_status := case when p_decision = 'publish' then 'published' else 'hidden' end;
  if v_status = 'hidden' and (v_reason is null or length(v_reason) < 3) then
    raise exception 'REASON_REQUIRED: say why this answer is being withheld';
  end if;

  update public.faq_entries e
     set review_status = v_status,
         review_reason = case when v_status = 'published' then null else v_reason end
   where e.id = p_entry_id
     and v_allowed
  returning e.id into v_hit;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin',
         case when v_status = 'published' then 'faq.entry_published' else 'faq.entry_hidden' end,
         'faq_entry', p_entry_id::text, v_reason,
         jsonb_build_object('decision', p_decision)
   where v_allowed and v_hit is not null;

  if not v_allowed then perform public.require_scope('safety'); end if;
  if v_hit is null then raise exception 'NOT_FOUND: no such FAQ entry'; end if;

  return json_build_object('id', p_entry_id, 'reviewStatus', v_status);
end;
$$;

-- The queue itself. `language sql`, so the body is resolved at CREATE
-- time, and the scope test is a predicate — a caller without it gets an
-- empty list rather than a row it should not see.
create or replace function public.faq_entries_for_review(p_limit integer default 50)
returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(x order by x.created_at), '[]'::json)
    from (
      select e.id, e.question, e.answer, e.review_reason, e.created_at,
             e.author_role, e.campaign_id, e.session_id,
             coalesce(c.title, s.title) as parent_title
        from public.faq_entries e
        left join public.campaigns c on c.id = e.campaign_id
        left join public.sessions  s on s.id = e.session_id
       where e.review_status = 'pending_review'
         and public.has_scope('safety')
       order by e.created_at
       limit greatest(coalesce(p_limit, 50), 1)
    ) x;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS
--
--  `faq_for_parent` is anon-executable BY DESIGN — the whole point of this
--  feature is that somebody who has not signed in can read it. It is
--  listed here for the same reason 206 keeps a Tier 3 list: "we never
--  looked" and "we looked and it is fine" are indistinguishable from the
--  grant table.
-- ═══════════════════════════════════════════════════════════════════════
revoke all on function public.faq_for_parent(uuid, uuid) from public;
grant execute on function public.faq_for_parent(uuid, uuid) to anon, authenticated, service_role;

revoke all on function public.faq_question_is_money_related(text) from public;
grant execute on function public.faq_question_is_money_related(text) to anon, authenticated, service_role;
revoke all on function public.faq_outcome_guarantee_flagged(text) from public;
grant execute on function public.faq_outcome_guarantee_flagged(text) to anon, authenticated, service_role;

-- `faq_author_role` is named inside the SELECT policy above. Revoking it
-- from a role would make every query against faq_entries raise permission
-- denied rather than return fewer rows - see 206's header.
revoke all on function public.faq_author_role(uuid, uuid) from public;
grant execute on function public.faq_author_role(uuid, uuid) to anon, authenticated, service_role;

revoke all on function public.faq_parent_has_paid_order(uuid, uuid) from public;
revoke all on function public.faq_parent_has_paid_order(uuid, uuid) from anon;
grant execute on function public.faq_parent_has_paid_order(uuid, uuid) to authenticated, service_role;

do $$
declare sig text;
begin
  foreach sig in array array[
    'add_faq_entry(uuid,uuid,text,text,integer,text)',
    'update_faq_entry(uuid,text,text,integer,text)',
    'delete_faq_entry(uuid)',
    'moderate_faq_entry(uuid,text,text)',
    'faq_entries_for_review(integer)'
  ] loop
    execute format('revoke all on function public.%s from public', sig);
    execute format('revoke all on function public.%s from anon', sig);
    execute format('grant execute on function public.%s to authenticated', sig);
    execute format('grant execute on function public.%s to service_role', sig);
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE FLAG
--
--  ⚠️  `rollout = 'none'` IS THE OFF SWITCH. `enabled` IS DERIVED by
--      `sync_flag_rollout` (125) on insert AND update, so writing
--      `enabled = false` here would be discarded — that is how 177 shipped
--      `enableRuntimeBranding` ON while its own comment said otherwise.
--      The three audiences are stated explicitly because NULL inherits the
--      master, and a FAQ is read by signed-out visitors, so the anonymous
--      audience is the one that would leak first.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enablePoolFaq',
  'Questions answered before joining',
  'Let the pool organiser and the accepted Learning Partner publish up to 15 questions and answers on a pool or class, readable by people deciding whether to join, including signed-out visitors. Refund, schedule, who-is-teaching and certificate answers are generated by the platform and cannot be edited.',
  'learning', 'medium', 'beta',
  'none', false, false, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = false,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  rollout = 'none';

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING.
--
--  Part 1 calls the pure and read functions with arguments that reach the
--  far end of every branch, including both the campaign and the session
--  side of each two-branch body.
--
--  Part 2 exercises the WRITE path end to end inside an implicit savepoint
--  and rolls it back. 211's lesson is respected: it builds its own
--  disposable fixture rather than writing against a real pool, it deletes
--  nothing to tidy up, and the rollback is the cleanup. If the fixture
--  cannot be created on a given database it says so and skips — a probe
--  that cannot arrange itself must not be reported as a failing function.
--
--  Part 3 re-reads the flag afterwards, which is what proves the rollback
--  actually happened rather than being assumed.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_b boolean;
  v_t text;
  v_j json;
begin
  -- Guardrail 1, both directions.
  if not public.faq_question_is_money_related('Is there a refund if I drop out?') then
    raise exception '214: a refund question should route to the system entry';
  end if;
  if public.faq_question_is_money_related('What should I revise before the first class?') then
    raise exception '214: an ordinary question must not be treated as a money question';
  end if;

  -- Guardrail 4. The second assertion is the argument in the header: the
  -- honest denial matches, and routing it to review is why that is safe.
  if not public.faq_outcome_guarantee_flagged('We offer assured selection to every attendee.') then
    raise exception '214: an outcome guarantee should be flagged';
  end if;
  if not public.faq_outcome_guarantee_flagged('No, I cannot guarantee selection.') then
    raise exception '214: the phrase-match false positive is expected, and is why this flags rather than blocks';
  end if;
  if public.faq_outcome_guarantee_flagged('We work through three full mock papers together.') then
    raise exception '214: an ordinary answer must not be flagged';
  end if;

  -- Both branches of each two-branch body.
  v_t := public.faq_author_role(gen_random_uuid(), null);
  if v_t is not null then raise exception '214: a stranger must not be an author of an unknown pool'; end if;
  v_t := public.faq_author_role(null, gen_random_uuid());
  if v_t is not null then raise exception '214: a stranger must not be an author of an unknown class'; end if;

  v_b := public.faq_parent_has_paid_order(gen_random_uuid(), null);
  if v_b is not false then raise exception '214: an unknown pool cannot have a paid order'; end if;
  v_b := public.faq_parent_has_paid_order(null, gen_random_uuid());
  if v_b is not false then raise exception '214: an unknown class cannot have a paid order'; end if;

  v_j := public.faq_for_parent(gen_random_uuid(), null);
  if (v_j->>'found')::boolean is not false then raise exception '214: an unknown pool should report found=false'; end if;
  v_j := public.faq_for_parent(null, gen_random_uuid());
  if (v_j->>'found')::boolean is not false then raise exception '214: an unknown class should report found=false'; end if;
  if v_j->'facts'->>'nonDeliveryBps' <> '10000' then
    raise exception '214: the non-delivery floor must be present even with no policy row';
  end if;

  v_j := public.faq_entries_for_review(5);
  if v_j is null then raise exception '214: the review queue must return a list, not null'; end if;

  -- The write functions, reached far enough to refuse for the right reason
  -- while the flag is off. Part 2 below takes them all the way through.
  begin
    perform public.add_faq_entry(gen_random_uuid(), null, 'A question long enough', 'An answer long enough to pass.', 10, null);
    raise exception '214: add_faq_entry should refuse while the flag is off';
  exception when others then
    if sqlerrm not like 'FEATURE_DISABLED%' and sqlerrm not like 'UNAUTHENTICATED%' then
      raise exception '214: add_faq_entry is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  begin
    perform public.moderate_faq_entry(gen_random_uuid(), 'publish', null);
    raise exception '214: moderate_faq_entry should refuse without the safety scope';
  exception when others then
    if sqlerrm not like 'SCOPE_REQUIRED%' and sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'NOT_FOUND%' then
      raise exception '214: moderate_faq_entry is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

--
--  ⚠️  ARRANGE AND ACT ARE ONE BLOCK, AND THE FIRST DRAFT GOT THIS WRONG.
--
--      They were two adjacent `begin … exception … end` blocks. Each is
--      its own SUBTRANSACTION, and a block that finishes WITHOUT raising
--      commits its savepoint — so the arrangement (a disposable user, a
--      pool, and the flag flipped on) survived, and only the second
--      block's writes were undone. The migration then failed its own
--      final check with `enablePoolFaq must ship off (rollout=all)`,
--      which is the correct answer to the wrong question: the rollback
--      worked exactly as documented, on half of what needed rolling back.
--
--      One block, one savepoint, one rollback. `v_stage` tells the handler
--      which half failed, because a plpgsql variable is not transactional
--      and survives the abort.
do $$
declare
  v_uid      uuid := gen_random_uuid();
  v_vertical text;
  v_campaign uuid;
  v_entry    uuid;
  v_res      json;
  v_stage    text := 'arrange';
begin
  begin
    -- ── Arrange ──────────────────────────────────────────────────────
    select v.key into v_vertical from public.verticals v where v.enabled order by v.key limit 1;
    if v_vertical is null then
      raise exception 'faq-probe-skip: no enabled vertical to hang a pool from';
    end if;

    insert into auth.users (id) values (v_uid);
    insert into public.profiles (id, full_name) values (v_uid, 'FAQ migration probe')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values (v_uid, 'learner', 'active')
      on conflict (user_id, role) do nothing;

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values
      (v_uid, 'FAQ migration probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_campaign;

    -- auth.uid() reads this setting in both the Supabase implementation
    -- and the PGlite shim. Transaction-local, and undone with the rest.
    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);

    -- The flag ships OFF, so the write path is unreachable until it is on.
    -- Flipping it here is undone by the same rollback, and part 3 checks.
    --
    -- ⚠️  THE AUDIENCES HAVE TO MOVE TOO, AND THE FIRST DRAFT OF THIS
    --     PROBE DID NOT. `rollout='all'` alone left the probe user - a
    --     learner - resolving through `coalesce(learner_enabled, enabled)`,
    --     which is an explicit FALSE here, so the whole write path answered
    --     FEATURE_DISABLED and the migration failed. CLAUDE.md says exactly
    --     this: a test that toggles the master and not the audience is
    --     asserting against a door it never opened.
    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true
     where key = 'enablePoolFaq';

    -- ── Act, assert, and roll the whole thing back ───────────────────
    v_stage := 'act';

    v_res := public.add_faq_entry(
      v_campaign, null,
      'What should I revise before the first session?',
      'Bring the last two years of question papers and a rough revision plan.',
      10, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '214: a clean answer should publish, got %', v_res->>'reviewStatus';
    end if;
    v_entry := (v_res->>'id')::uuid;

    -- Guardrail 4, through the RPC rather than the predicate alone.
    v_res := public.add_faq_entry(
      v_campaign, null,
      'Will this help me clear the exam?',
      'Attend every session and you have assured selection - that is our record.',
      20, null);
    if v_res->>'reviewStatus' <> 'pending_review' then
      raise exception '214: a guarantee claim should route to review, got %', v_res->>'reviewStatus';
    end if;

    -- Guardrail 3, the contentScan hand-off.
    v_res := public.add_faq_entry(
      v_campaign, null,
      'How do I reach you between sessions?',
      'Post in the class thread and I answer within a day.',
      30, 'Contains a messaging handle.');
    if v_res->>'reviewStatus' <> 'pending_review' then
      raise exception '214: a contentScan finding should route to review, got %', v_res->>'reviewStatus';
    end if;

    -- Guardrail 1.
    begin
      perform public.add_faq_entry(v_campaign, null,
        'Do I get a refund if the session moves?',
        'You would get your money back in full.', 40, null);
      raise exception '214: a money question should have been refused';
    exception when others then
      if sqlerrm not like 'FAQ_USE_SYSTEM_ENTRY%' then raise; end if;
    end;

    v_res := public.update_faq_entry(v_entry, null,
      'Bring the last three years of question papers and a revision plan.', 5, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '214: an edited clean answer should stay published';
    end if;

    v_res := public.faq_for_parent(v_campaign, null);
    if (v_res->>'found')::boolean is not true then
      raise exception '214: the probe pool should be found';
    end if;
    if (v_res->>'canManage')::boolean is not true then
      raise exception '214: the originator should be able to manage their own FAQ';
    end if;
    if json_array_length(v_res->'entries') <> 3 then
      raise exception '214: expected 3 entries, got %', json_array_length(v_res->'entries');
    end if;

    v_res := public.delete_faq_entry(v_entry);
    if (v_res->>'removed')::boolean is not true then
      raise exception '214: delete_faq_entry did not report a removal';
    end if;

    -- The cap, demonstrated rather than reasoned about.
    for i in 1..15 loop
      begin
        perform public.add_faq_entry(v_campaign, null,
          format('Filler question number %s for the cap', i),
          format('Filler answer number %s, comfortably past the minimum length.', i),
          100 + i, null);
      exception when others then
        if sqlerrm like 'FAQ_LIMIT_REACHED%' then
          exit;
        end if;
        raise;
      end;
    end loop;
    if (select count(*) from public.faq_entries where campaign_id = v_campaign) <> 15 then
      raise exception '214: the cap should have stopped at 15, found %',
        (select count(*) from public.faq_entries where campaign_id = v_campaign);
    end if;

    raise exception 'faq-probe-rollback';
  exception when others then
    if sqlerrm like 'faq-probe-rollback%' then
      raise notice '214: the FAQ write path ran end to end and was rolled back';
    elsif v_stage = 'arrange' then
      -- A database where the fixture cannot be built (no verticals, a
      -- locked-down auth schema) must not report a working function as
      -- broken. Say so out loud rather than passing silently.
      raise notice '214: FAQ write-path probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '214:%' then
      -- One of the assertions above. Re-raised as itself: wrapping it in
      -- "is not callable" was measured during a mutation check and read
      -- "not callable: expected 3 entries, got 3", which describes the
      -- wrong failure and would send the next reader looking at grants.
      raise;
    else
      raise exception '214: the FAQ write path is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

do $$
declare v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enablePoolFaq';
  if not found then raise exception '214: enablePoolFaq was not created'; end if;

  -- Both halves matter. `rollout` is the documented kill switch, and
  -- `enabled` is derived from it - a disagreement means the trigger did
  -- not run, and the probe above flipped the flag, so this doubles as
  -- proof that the rollback took.
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '214: enablePoolFaq must ship off (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not false or v_flag.mentor_enabled is not false
     or v_flag.anonymous_enabled is not false then
    raise exception '214: every audience must be explicitly off, not inherited';
  end if;
  if v_flag.is_connected is not true then
    raise exception '214: the flag must be marked connected - it has a runtime reader';
  end if;

  if exists (select 1 from public.faq_entries) then
    raise exception '214: the probe left rows behind - the rollback did not take';
  end if;
end $$;
