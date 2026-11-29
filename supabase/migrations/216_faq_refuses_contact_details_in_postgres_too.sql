-- ═══════════════════════════════════════════════════════════════════════
--  216 — THE FAQ CONTACT-DETAIL REFUSAL, IN THE DATABASE
-- ═══════════════════════════════════════════════════════════════════════
--
--  The owner's rule: a creator may write an FAQ, and may not put a phone
--  number, a contact number or an Instagram id in it. 214 shipped the
--  table and the RPCs; `src/lib/sessions/contentScan.ts` does the actual
--  refusing, in TypeScript, from `src/lib/faq/service.ts` and the two
--  route handlers.
--
--  ⚠️  THAT LEFT THE RULE OPTIONAL. `add_faq_entry` and `update_faq_entry`
--      are `security definer` and granted to `authenticated`, so anybody
--      holding a session can POST straight at PostgREST and store whatever
--      they like. Every line of the scan lives above the database and the
--      database was not asked.
--
--  ── WHY A TRIGGER AND NOT A REWRITE OF THE TWO RPCS ───────────────────
--
--  Two reasons, and the second is the stronger one.
--
--  1. Forward-only means replacing a function body is retyping a live
--     definition into a new file and hoping the copy is faithful. The
--     bodies in 214 are long, and a `create or replace` that silently
--     drops a clause is a defect class this repository already has a
--     verifier for (`npm run verify:redefinitions`). A trigger adds
--     behaviour without restating any.
--
--  2. A trigger is on the TABLE, so it covers writes the RPCs do not:
--     a future RPC, a repair script, a bulk import, a seed row. 214 made
--     exactly this argument for `enforce_faq_entry_cap` — "so that any
--     future write path inherits it without remembering to" — and the
--     argument is the same one.
--
--  ── FALSE NEGATIVES ARE FINE HERE. FALSE POSITIVES ARE NOT. ───────────
--
--  This is deliberately a WEAKER rule than the TypeScript one, and the
--  asymmetry is the point.
--
--  The TypeScript layer is the one a creator actually hits, and it answers
--  with a sentence naming what was found and what to write instead. This
--  layer is a backstop for a request that went around it — so the only
--  thing it must never do is refuse ordinary text, because a Postgres
--  refusal arrives with no explanation the creator can act on and no way
--  for them to guess which of the two fields is the problem.
--
--  So it catches four unambiguous shapes and nothing clever:
--
--    · a ten-digit Indian mobile, written whole, 5+5 or 3-3-4
--    · an email address
--    · a UPI VPA (`name@okaxis`), which has no dot and is therefore not
--      an email and could not be caught by the rule above
--    · an `@handle` that carries a digit, a dot or an underscore
--    · a wa.me / t.me / instagram / facebook / snapchat / discord URL
--
--  What it deliberately does NOT do: cues, spelled-out digits, "at"/"dot"
--  obfuscation, naming a payment app, or `@Google` in "Senior engineer
--  @Google". All of those need judgement about the surrounding sentence,
--  the TypeScript layer has it, and getting them wrong here is worse than
--  missing them.
--
--  ── WHAT IT RAISES ───────────────────────────────────────────────────
--
--  `CONTACT_DETAILS_NOT_ALLOWED: …`, P0001, which is the convention every
--  other refusal in this schema uses: `codeFromMessage` in
--  `src/lib/api/codes.ts` finds the code by substring, `CODE_STATUS` maps
--  it to 422 and `humanise()` in `src/lib/api/response.ts` already has the
--  sentence. No new code and no new mapping — a code raised here and not
--  mapped there is a silent 500, which is what `codes.test.ts` exists to
--  catch.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  THE PREDICATE
--
--  `language sql`, so the whole expression is parsed and resolved at
--  CREATE time rather than on first call. 214's header says why that
--  matters: the defect family this repository has shipped seven times is
--  plpgsql resolving identifiers only when a statement executes, and it
--  does not apply to a SQL body.
--
--  ⚠️  EVERY DIGIT RULE IS BOUNDED BY A NON-DIGIT ON BOTH SIDES. Without
--      `(^|[^0-9])` a ten-digit window slides along a longer number and
--      an eighteen-digit reference matches. With it, a long run matches
--      nothing, which is the intended answer.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.faq_text_has_contact_details(p_text text)
returns boolean
language sql immutable as $$
  select
    -- Ten digits together, optionally behind +91 / 91 / 0.
    coalesce(p_text, '') ~* '(^|[^0-9])(\+?91[ .-]?|0)?[6-9][0-9]{9}([^0-9]|$)'
    -- 98765 43210
    or coalesce(p_text, '') ~* '(^|[^0-9])[6-9][0-9]{4}[ .-][0-9]{5}([^0-9]|$)'
    -- 987 654 3210
    or coalesce(p_text, '') ~* '(^|[^0-9])[6-9][0-9]{2}[ .-][0-9]{3}[ .-][0-9]{4}([^0-9]|$)'
    -- An email address. The dot in the domain is required, and is what
    -- keeps a UPI VPA out of this branch and in its own below.
    or coalesce(p_text, '') ~* '[a-z0-9][a-z0-9._%+-]*@[a-z0-9][a-z0-9.-]*\.[a-z]{2,24}\y'
    -- A UPI VPA. Same handle list as contentScan.ts, so the two layers
    -- cannot disagree about what a VPA is.
    or coalesce(p_text, '') ~* '\y[a-z0-9][a-z0-9._-]{2,}@(ok[a-z]+|[a-z]{2,}bank|paytm|ybl|axl|ibl|upi|apl|jio|airtel|freecharge)\y'
    -- An @handle, but only one shaped like a handle: it must carry a
    -- digit, a dot or an underscore. That single condition is what keeps
    -- "Senior engineer @Google" out, and it is the conservative half of
    -- the equivalent rule in contentScan.ts.
    or coalesce(p_text, '') ~* '(^|[^[:alnum:]._@/])@[a-z][a-z0-9]{1,28}[0-9._][a-z0-9._]{0,28}\y'
    -- A profile or chat URL. The trailing slash is required, so naming a
    -- network ("Marketing on Instagram") matches nothing.
    or coalesce(p_text, '') ~* '(wa\.me/|t\.me/|instagram\.com/|instagr\.am/|ig\.me/|facebook\.com/|fb\.me/|fb\.com/|snapchat\.com/|discord\.gg/)';
$$;

comment on function public.faq_text_has_contact_details(text) is
  'Conservative backstop for the FAQ contact-detail rule. Deliberately narrower than src/lib/sessions/contentScan.ts: it must never refuse ordinary teaching copy, because a refusal raised here reaches the creator without the sentence that explains it.';

-- ═══════════════════════════════════════════════════════════════════════
--  THE TRIGGER
--
--  ⚠️  `OLD` IS UNASSIGNED ON INSERT. Referencing `old.question` in an
--      INSERT firing does not evaluate to NULL, it raises 55000 - so the
--      `tg_op` branch is mandatory rather than tidy, and an `or` across
--      the two is not a substitute: SQL does not promise to short-circuit
--      and plpgsql evaluates the whole expression's parameters first.
--
--  ⚠️  ONLY WHEN THE TEXT CHANGES. `moderate_faq_entry` updates
--      `review_status` alone and a reorder updates `sort_order` alone; if
--      this fired on those, an entry written before this migration that
--      happens to contain a number could never be hidden by the safety
--      queue - the one action most likely to be needed for it.
--
--  ⚠️  THE TWO FIELDS ARE JOINED WITH A NEWLINE, NOT A SPACE, and that is
--      the same decision contentScan.ts records. A space lets a question
--      ending "...98765" and an answer starting "43210..." glue into a
--      5+5 match - and, far worse, lets two innocent numbers on either
--      side of the join invent one. A miss is the acceptable direction.
--
--  Both branches are exercised by the probe at the bottom, because a
--  plpgsql branch that never runs is a branch that was never resolved.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_faq_no_contact_details()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_changed boolean;
begin
  if tg_op = 'UPDATE' then
    v_changed := new.question is distinct from old.question
              or new.answer   is distinct from old.answer;
  else
    v_changed := true;
  end if;

  if v_changed and public.faq_text_has_contact_details(
       concat_ws(chr(10), new.question, new.answer)) then
    raise exception 'CONTACT_DETAILS_NOT_ALLOWED: this answer carries a phone number, email address or handle - people read it before they have joined, so a way to reach you off the platform cannot be published here';
  end if;

  return new;
end;
$$;

comment on function public.enforce_faq_no_contact_details() is
  'Refuses a FAQ question or answer carrying contact details, on every write path rather than only the two RPCs. Fires only when the text actually changes, so moderation and reordering are never blocked by it.';

create trigger trg_faq_no_contact_details
  before insert or update on public.faq_entries
  for each row execute function public.enforce_faq_no_contact_details();

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS
--
--  The predicate is granted the same way 214 grants its two siblings
--  (`faq_question_is_money_related`, `faq_outcome_guarantee_flagged`): it
--  is pure, it reads nothing, and the editor may legitimately want to ask
--  before saving.
--
--  ⚠️  `enforce_faq_no_contact_details` IS DELIBERATELY NOT REVOKED FROM
--      PUBLIC. A trigger function's EXECUTE privilege is checked against
--      the role performing the write, so revoking it would turn every
--      insert into `permission denied for function` - a refusal that
--      looks nothing like the one intended. 214 leaves
--      `enforce_faq_entry_cap` on its defaults for the same reason, and
--      205's lesson is that a revoke is a behaviour change.
-- ═══════════════════════════════════════════════════════════════════════
revoke all on function public.faq_text_has_contact_details(text) from public;
grant execute on function public.faq_text_has_contact_details(text) to anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING.
--
--  Part 1 calls the predicate on both sides of every branch. The negative
--  half is the half that matters: this layer refuses without explaining,
--  so a false positive is worse than the evasion it would have caught.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_text text;
begin
  -- Typed, not a bare `null`: the function is not STRICT, so the body must
  -- run and `coalesce` must be what turns an absent answer into false.
  if public.faq_text_has_contact_details(null::text) is not false then
    raise exception '216: a null text must be false, not null';
  end if;
  if public.faq_text_has_contact_details('') is not false then
    raise exception '216: empty text must be false';
  end if;

  -- ── Must be caught ────────────────────────────────────────────────
  foreach v_text in array array[
    'Just call me on 9876543210 any time before nine',
    'my number is +91 98765 43210',
    'ring 987 654 3210 in the evening',
    'save 09876543210 for the group',
    'write to ravi.upsc@gmail.com and I will send the plan',
    'mail r.k.singh@iitk.ac.in for the reading list',
    'pay to ravi@okaxis before the class',
    'my insta is @ravi_upsc for the daily quiz',
    'follow @bpsc2024wala for the answer keys',
    'join at https://wa.me/919876543210',
    'the group is t.me/bpscprep2026',
    'see instagram.com/ravi_upsc for the schedule'
  ] loop
    if not public.faq_text_has_contact_details(v_text) then
      raise exception '216: the Postgres backstop missed %', v_text;
    end if;
  end loop;

  -- ── Must NOT be caught. Ordinary answers a creator really writes. ──
  --
  -- ⚠️  Every one of these is a sentence somebody would be refused for,
  --     with no explanation, if a rule here were one character looser.
  foreach v_text in array array[
    'the cutoff was 85.5 marks last year',
    'sessions run 7 to 9 pm',
    'BPSC 2024 results are out and we work through both papers',
    'cutoffs were 95 92 88 85 80 over the last five years',
    'we cover 1200 practice questions across 12 weeks',
    'syllabus units 6 7 8 9 10 11 12 are all included',
    'call the helpline 1800 123 4567 if the portal is down',
    'GSTIN 27AAACR5055K1Z5 is on the invoice',
    'Senior engineer @Google, ten years in backend',
    'Marketing on Instagram for small brands is a separate class',
    'Look at me. In the second half we do mock papers.',
    'None at all. We start from the syllabus and build up over the first two sessions.',
    'the fee is per learner and the pool splits it between everybody who joins'
  ] loop
    if public.faq_text_has_contact_details(v_text) then
      raise exception '216: the Postgres backstop would refuse ordinary text: %', v_text;
    end if;
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  Part 2 — the write path, end to end, and rolled back.
--
--  211's lesson, and 214's: the fixture is disposable and built here
--  rather than borrowed from real data, NOTHING is deleted to tidy up
--  (referential actions fire triggers and `audit_log` is append-only),
--  and the rollback IS the cleanup. Arrange and act are ONE block,
--  because a `begin … exception … end` that finishes without raising
--  COMMITS its savepoint - 214 shipped that mistake first and its
--  arrangement survived while its assertions rolled back.
--
--  The control-flow string is lower case on purpose: `codes.test.ts`
--  treats `raise exception 'SCREAMING_SNAKE…'` as an API error code that
--  needs an HTTP mapping.
-- ═══════════════════════════════════════════════════════════════════════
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
    -- ── Arrange ────────────────────────────────────────────────────
    select v.key into v_vertical from public.verticals v where v.enabled order by v.key limit 1;
    if v_vertical is null then
      raise exception 'faq-216-probe-skip: no enabled vertical to hang a pool from';
    end if;

    insert into auth.users (id) values (v_uid);
    insert into public.profiles (id, full_name) values (v_uid, 'FAQ 216 migration probe')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values (v_uid, 'learner', 'active')
      on conflict (user_id, role) do nothing;

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values
      (v_uid, 'FAQ 216 migration probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_campaign;

    perform set_config('request.jwt.claim.sub', v_uid::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);

    -- The flag ships off. The audiences have to move with the master or
    -- the probe asserts against a door it never opened - `enablePoolFaq`
    -- sets all three to an explicit false, which does NOT inherit.
    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true
     where key = 'enablePoolFaq';

    -- ── Act ────────────────────────────────────────────────────────
    v_stage := 'act';

    -- Clean text still saves. If this fails the backstop is refusing
    -- everything, which a refusal-only probe would never notice.
    v_res := public.add_faq_entry(
      v_campaign, null,
      'What should I revise before the first session?',
      'Bring the last two years of question papers and a rough revision plan.',
      10, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '216: a clean answer should still publish, got %', v_res->>'reviewStatus';
    end if;
    v_entry := (v_res->>'id')::uuid;

    -- A phone number, through the RPC.
    begin
      perform public.add_faq_entry(v_campaign, null,
        'How do I reach you between sessions?',
        'Just call me on 9876543210 any time before nine.', 20, null);
      raise exception '216: add_faq_entry stored a phone number';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;

    -- An email address. Named by nobody in the original instruction and
    -- refused anyway: it routes a learner off the platform before they
    -- have joined, which is the harm the rule exists for.
    begin
      perform public.add_faq_entry(v_campaign, null,
        'Can I send you my answer sheets?',
        'Yes - email me at ravi.upsc@gmail.com and I will mark them.', 30, null);
      raise exception '216: add_faq_entry stored an email address';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;

    -- An Instagram handle, which is the one the owner actually named.
    begin
      perform public.add_faq_entry(v_campaign, null,
        'Where do you post the daily quiz?',
        'My insta is @ravi_upsc, the quiz goes up there every morning.', 40, null);
      raise exception '216: add_faq_entry stored a social handle';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;

    -- A chat link.
    begin
      perform public.add_faq_entry(v_campaign, null,
        'Is there a group for this pool?',
        'Yes, join us at https://wa.me/919876543210 before we start.', 50, null);
      raise exception '216: add_faq_entry stored a messaging link';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;

    -- ⚠️  THE WRITE PATH THE RPCS DO NOT COVER. This is the whole reason
    --     it is a trigger: a caller that reaches the table directly -
    --     service_role, a repair script, a seed - is refused too.
    begin
      insert into public.faq_entries
        (campaign_id, question, answer, author_id, author_role)
      values
        (v_campaign, 'Can I message you directly?',
         'Yes - my number is 9876543210, save it now.', v_uid, 'originator');
      raise exception '216: a direct insert stored a phone number';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;

    -- ── The UPDATE branch, both halves ─────────────────────────────
    -- Text changed and dirty: refused.
    begin
      perform public.update_faq_entry(v_entry, null,
        'Actually, just call me on 9876543210 and we will sort it out.', null, null);
      raise exception '216: update_faq_entry stored a phone number';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;

    -- Text changed and clean: allowed.
    v_res := public.update_faq_entry(v_entry, null,
      'Bring the last three years of question papers and a revision plan.', null, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '216: an edited clean answer should stay published, got %', v_res->>'reviewStatus';
    end if;

    -- Text unchanged: the `tg_op = UPDATE and nothing moved` branch,
    -- which is what keeps moderation and reordering working.
    v_res := public.update_faq_entry(v_entry, null, null, 3, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '216: a pure reorder must not be refused, got %', v_res->>'reviewStatus';
    end if;

    -- Exactly one row survived all of that: the clean one.
    if (select count(*) from public.faq_entries where campaign_id = v_campaign) <> 1 then
      raise exception '216: expected one surviving entry, found %',
        (select count(*) from public.faq_entries where campaign_id = v_campaign);
    end if;

    raise exception 'faq-216-probe-rollback';
  exception when others then
    if sqlerrm like 'faq-216-probe-rollback%' then
      raise notice '216: the FAQ contact-detail backstop ran end to end and was rolled back';
    elsif v_stage = 'arrange' then
      raise notice '216: FAQ backstop write probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '216:%' then
      raise;
    else
      raise exception '216: the FAQ contact-detail backstop is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  Part 3 — the rollback took. Re-reading the flag is what proves it,
--  rather than assuming: part 2 flipped it on, and if the savepoint had
--  not unwound, `enablePoolFaq` would be live in QA and production.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enablePoolFaq';
  if not found then raise exception '216: enablePoolFaq is missing'; end if;

  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '216: the probe did not roll back - enablePoolFaq is rollout=%, enabled=%',
      v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not false or v_flag.mentor_enabled is not false
     or v_flag.anonymous_enabled is not false then
    raise exception '216: the probe did not roll back - an audience is still open';
  end if;

  if exists (select 1 from public.faq_entries) then
    raise exception '216: the probe left rows behind - the rollback did not take';
  end if;
end $$;
