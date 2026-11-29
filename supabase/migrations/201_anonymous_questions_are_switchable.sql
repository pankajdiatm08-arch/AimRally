-- ═══════════════════════════════════════════════════════════════════════
--  201 — ANONYMOUS QUESTIONS BECOME AN ADMIN DECISION
-- ═══════════════════════════════════════════════════════════════════════
--  Asked for directly: anonymity invites spam and misuse, so an admin
--  should be able to require that whoever asks is named.
--
--  There are two anonymities today and only one of them is a choice:
--
--    · a PARTICIPANT question carries `anonymous`, set by the asker
--      (`askQuestionSchema.anonymous`, default false);
--    · a PRE-JOIN question is anonymised STRUCTURALLY — `list_questions`
--      does `case when q.question_kind='pre_join' then true else
--      q.anonymous end`, so the asker is never named whatever they chose.
--
--  `enableAnonymousQuestions` now governs both.
--
--  ⚠️  IT SHIPS **ON**, WHICH INVERTS THIS PROJECT'S USUAL DEFAULT, AND
--      DELIBERATELY SO.
--
--      Every other flag defaults off because off means "the feature is
--      absent". Here off means "names are published". Shipping it off
--      would attach the real name of every prospective learner who has
--      already asked something under an explicit promise that they would
--      not be named — a privacy default cannot be changed by a migration.
--      ON preserves exactly today's behaviour; an admin switching it OFF
--      is the requested change.
--
--  ⚠️  `rollout = 'all'` IS HOW A FLAG SHIPS ON. `enabled` is DERIVED by
--      `sync_flag_rollout` (125), which is `before insert or update` and
--      ends every branch with `new.enabled := (new.rollout = 'all')`, so a
--      value written to `enabled` is discarded. 177 shipped a flag ON by
--      writing `(false,'all')` and its own comment said it was off.
--
--  ⚠️  IT IS NOT RETROACTIVE, AND `anonymous_locked` IS HOW. Republishing a
--      name somebody was promised would be hidden is the one outcome worse
--      than spam, so each row records the promise it was asked under and
--      the projection honours that rather than the flag's current value.
--
--  ⚠️  A TRIGGER, NOT TWO REWRITTEN FUNCTIONS. `ask_question` and
--      `ask_prejoin_question` are ~45 and ~60 lines of status checks, two
--      rate limits each, advisory locking, open-question caps and duplicate
--      windows. The first draft of this migration reproduced
--      `ask_question` FROM MEMORY to change one column and silently
--      dropped the `SESSION_CLOSED` check, **both `consume_rate_limit`
--      calls**, the 30-day duplicate window and three error codes — a
--      migration about abuse control that removes the rate limiter. A
--      `before insert` trigger derives the column for BOTH paths and
--      touches neither body. Same shape as 125.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Which promise was this question asked under?
 *
 * `true` means "anonymity was permitted when this was asked, so honour
 * `anonymous` whatever the flag says now".
 */
alter table public.session_questions
  add column if not exists anonymous_locked boolean not null default false;

comment on column public.session_questions.anonymous_locked is
  'True when this question was asked while anonymity was permitted. The '
  'projection then honours `anonymous` regardless of '
  '`enableAnonymousQuestions` — see 201. Derived by trigger; never set by a '
  'caller.';

/* Everything that already exists was asked under the old promise. */
update public.session_questions set anonymous_locked = true where anonymous_locked = false;

/* ── the flag ─────────────────────────────────────────────────────────── */

/*
 * ⚠️  `trust` AND `active` BELOW, NOT `safety` AND `ga`. Both of my first
 *     choices are refused by 034, whose allowed sets are
 *     learning/delivery/money/trust/identity/growth/support/operations/
 *     experimental and active/beta/planned/core/superseded. The migration
 *     failed on a fresh boot and the server came up with
 *     `[flags] store unreachable - failing closed`, because ONE bad insert
 *     aborts the migration and every later flag read then fails closed.
 *     147 hit the identical `safety` refusal and left a comment saying so,
 *     which I read only after reproducing it.
 *
 * ⚠️  AND THIS NOTE LIVES OUTSIDE THE `insert`, deliberately.
 *     `seed.test.ts` scans `insert into public.feature_flags … ;` for
 *     `('identifier',` to find declared flag keys. Spelling the allowed
 *     sets INSIDE the statement made it report `learning` and `active` as
 *     two undeclared flags missing from the mock — a green-looking parser
 *     confidently naming keys that do not exist.
 */
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected
) values (
  'enableAnonymousQuestions',
  'Anonymous questions',
  -- One line. `seed.test.ts` parses this insert TEXTUALLY to check the mock
  -- mirrors the migrations, and adjacent SQL string literals split across
  -- lines made it read 'learning' and 'active' as two extra flag keys.
  'When on, a learner may ask without their name attached and a pre-join asker is never named. Switch OFF to require that every asker is named. Questions already asked keep the anonymity they were asked under.',
  'trust', 'medium', 'active',
  -- ON: see the note above on why this default is inverted.
  'all', true, true, true,
  false, true
)
on conflict (key) do update set
  description = excluded.description,
  is_connected = true;

/* ── asking: the server decides, not the checkbox ─────────────────────── */

/**
 * ⚠️  HIDING THE CHECKBOX IS NOT ENOUGH. A control removed from the UI is
 *     still reachable by anybody posting at the route, so the refusal lives
 *     here. The client's `anonymous` is an ambition, not a decision.
 *
 * ⚠️  IT DISCARDS RATHER THAN REFUSES. Rejecting the whole question would
 *     lose a legitimate one over a checkbox the asker may never have seen.
 *
 * ⚠️  PRE-JOIN KEEPS `anonymous = true` IN THE ROW. That is the column's
 *     honest value — the asker did not choose to be named — and the
 *     projection decides what a READER sees from `anonymous_locked`.
 *     Rewriting the stored value would destroy the record of the promise.
 */
/**
 * ⚠️  AN UNRESOLVABLE FLAG MUST MEAN "STAY ANONYMOUS", NOT "PUBLISH THE
 *     NAME". `question_feature_enabled` ends in `coalesce(…, false)`, so a
 *     missing flag row, a dormant audience or an unreachable flag store all
 *     return FALSE — and false here was built to mean "names are
 *     published". That is a privacy control failing OPEN.
 *
 *     Caught by two existing tests (`phaseD`, `v10Features`) whose fixture
 *     stores have no such flag row: both went from "identity hidden" to
 *     "identity exposed". Rule 7 is fail closed on safety, and the closed
 *     direction for anonymity is to HIDE.
 *
 *     So this resolves the flag itself and coalesces to TRUE — anonymity
 *     permitted — rather than reusing the helper's false default. Naming
 *     somebody requires an explicit, readable `enabled = false`.
 */
create or replace function public.anonymous_questions_allowed(p_role text default 'learner')
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((
    select f.enabled from public.feature_flags_for_current_user(p_role) f
     where f.key = 'enableAnonymousQuestions'
  ), true);
$$;

create or replace function public.lock_question_anonymity()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_allowed boolean;
begin
  v_allowed := public.anonymous_questions_allowed('learner');

  new.anonymous_locked := v_allowed;
  if not v_allowed and coalesce(new.question_kind,'participant') = 'participant' then
    new.anonymous := false;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_lock_question_anonymity on public.session_questions;
create trigger trg_lock_question_anonymity
  before insert on public.session_questions
  for each row execute function public.lock_question_anonymity();

/* ── reading: name the asker when anonymity is switched off ───────────── */

/*
 * ⚠️  REPRODUCED FROM 170 WITH THE ASKER RESOLUTION MOVED INTO A CTE, so
 *     the "is this anonymous" flag and the name come from ONE expression
 *     and cannot disagree — the defect shape where a row reports
 *     "anonymous" and prints a name beside it.
 *
 * ⚠️  170 EXISTS BECAUSE 065's VERSION COULD NOT RUN: `returns table (id
 *     uuid, …)` makes `id` an output parameter, so an unqualified
 *     `sessions.id` was ambiguous and `GET /sessions/<id>` answered 500 for
 *     every visitor. Every `sessions` reference below stays aliased, and
 *     the CTE columns are all qualified `r.*` — the CTE shape is what broke
 *     117 and 060.
 */
create or replace function public.list_questions(p_session_id uuid)
returns table (
  id uuid, body text, anonymous boolean, asker_name text, asker_id uuid,
  upvotes int, answer text, answered_at timestamptz, voted boolean,
  question_kind text, mine boolean, can_vote boolean, moderation_status text,
  created_at timestamptz
)
language plpgsql security definer set search_path = public stable as $$
declare
  v_uid uuid:=auth.uid(); v_is_participant boolean:=false; v_is_mentor boolean:=false;
  v_questions_enabled boolean:=false; v_prejoin_enabled boolean:=false;
  v_anon_allowed boolean:=false;
begin
  -- `s.id`, not `id`: unqualified, it collides with the output column `id`.
  if not exists (select 1 from public.sessions s where s.id=p_session_id) then raise exception 'NOT_FOUND'; end if;
  if v_uid is not null then
    select exists(select 1 from public.session_participants
      where session_id=p_session_id and user_id=v_uid and seat_status <> 'released') into v_is_participant;
    -- Same collision here.
    select exists(select 1 from public.sessions s where s.id=p_session_id and s.mentor_id=v_uid) into v_is_mentor;
  end if;
  v_questions_enabled:=public.question_feature_enabled(
    'enableSessionQuestions',case when v_is_mentor then 'mentor' else 'learner' end
  );
  if not v_questions_enabled then return; end if;
  v_prejoin_enabled:=public.question_feature_enabled(
    'enablePreJoinQuestions',case when v_is_mentor then 'mentor' else 'learner' end
  );
  -- Coalesces to TRUE: an unresolvable flag keeps askers hidden. See the
  -- note on `anonymous_questions_allowed`.
  v_anon_allowed:=public.anonymous_questions_allowed(
    case when v_is_mentor then 'mentor' else 'learner' end
  );

  return query
  with resolved as (
    select q.id as q_id, q.body as q_body, q.asked_by as q_asked_by,
           q.upvotes as q_upvotes, q.answer as q_answer,
           q.answered_at as q_answered_at, q.question_kind as q_kind,
           q.moderation_status as q_status, q.created_at as q_created_at,
           /*
            * Anonymous when the row is locked to the old promise and says
            * so, or when it is a pre-join question under a configuration
            * that still anonymises them.
            */
           case
             when q.anonymous_locked then (q.question_kind='pre_join' or q.anonymous)
             when q.question_kind='pre_join' then v_anon_allowed
             else q.anonymous
           end as hide_asker
      from public.session_questions q
     where q.session_id=p_session_id
  )
  select r.q_id, r.q_body,
         r.hide_asker,
         case
           when r.hide_asker then null
           when v_is_participant or v_is_mentor then p.full_name
           -- A named pre-join asker is public: the point of switching
           -- anonymity off is that a stranger can see who asked.
           when r.q_kind='pre_join' then p.full_name
           else null
         end,
         case
           when r.q_asked_by=v_uid then r.q_asked_by
           when not r.hide_asker and (v_is_participant or v_is_mentor) then r.q_asked_by
           else null
         end,
         r.q_upvotes, r.q_answer, r.q_answered_at,
         exists(select 1 from public.question_votes v where v.question_id=r.q_id and v.user_id=v_uid),
         r.q_kind, r.q_asked_by=v_uid,
         v_uid is not null and r.q_asked_by<>v_uid and (
           (r.q_kind='participant' and v_is_participant)
           or
           (r.q_kind='pre_join' and exists(select 1 from public.role_memberships rm
              where rm.user_id=v_uid and rm.role='learner' and rm.status='active'))
         ),
         r.q_status, r.q_created_at
    from resolved r
    join public.profiles p on p.id=r.q_asked_by
   where r.q_status='visible'
     and (r.q_kind<>'pre_join' or v_prejoin_enabled)
     and (
       v_is_participant or v_is_mentor
       or r.q_asked_by=v_uid
       or (r.q_kind='pre_join' and r.q_answer is not null)
     )
   order by case when r.q_answer is null then 0 else 1 end, r.q_upvotes desc, r.q_created_at;
end;
$$;

revoke all on function public.list_questions(uuid) from public;
grant execute on function public.list_questions(uuid) to anon,authenticated;

/*
 * ⚠️  CALLED, NOT JUST CREATED. `create function` validates plpgsql
 *     syntactically and never resolves identifiers — five defects in this
 *     project applied cleanly and could not run, and `list_questions` is
 *     already one of them (065's unqualified `id`, fixed in 170). This
 *     rewrites it with a CTE, the exact shape that broke 117 and 060.
 */
/*
 * ⚠️  A MIGRATION RUNS BEFORE THE SEED, so there is usually no session to
 *     call this with — and `list_questions` correctly raises `NOT_FOUND`
 *     for a missing one. The first draft treated that as failure and
 *     aborted the whole migration, which took the server down with
 *     `[flags] store unreachable - failing closed`: one bad statement
 *     aborts the transaction and every later flag read fails closed.
 *
 * ⚠️  SO IT DISTINGUISHES A BUSINESS REFUSAL FROM A STRUCTURAL FAULT, the
 *     same split `test:bridge` makes. `P0001` is `raise_exception` — the
 *     function compiled, resolved every identifier and ran far enough to
 *     make a decision, which is exactly what this check wants to know.
 *     `42703`/`42P01`/`42702` would mean it can never run at all.
 */
do $$
declare
  v_session uuid;
  v_n int;
begin
  select s.id into v_session from public.sessions s limit 1;
  if v_session is null then
    raise notice '201: no session yet (migration runs before the seed) — call check skipped';
    return;
  end if;
  select count(*) into v_n from public.list_questions(v_session);
  raise notice '201: list_questions returned % row(s) unauthenticated', v_n;
exception
  when sqlstate 'P0001' then
    raise notice '201: list_questions ran and refused (%), which proves it resolves', sqlerrm;
  when others then
    raise exception '201: list_questions is not callable: % %', sqlstate, sqlerrm;
end $$;
