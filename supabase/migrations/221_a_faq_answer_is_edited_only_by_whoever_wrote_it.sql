-- ═══════════════════════════════════════════════════════════════════════
--  221 — AN ANSWER IS EDITED ONLY BY WHOEVER WROTE IT
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  THE DEFECT: ATTRIBUTION COULD LIE, ON THE SCREEN SOMEBODY PAYS FROM.
--
--      214 gave `faq_entries` a FROZEN `author_role` and built the reader's
--      label from it — "Added by the pool organiser" / "Answered by the
--      Learning Partner" — precisely so that a partner who later withdraws
--      cannot silently restyle what they already wrote. Its own column
--      comment says `author_role` is "frozen at write time".
--
--      It is not frozen. `update_faq_entry` and `delete_faq_entry` ask
--      `faq_author_role(campaign, session)`, which answers
--      originator-OR-accepted-partner. They never ask whether the caller is
--      the person who WROTE THE ROW. So:
--
--        · the organiser writes "Is prior Python experience required? / No."
--        · it renders as **Added by the pool organiser**
--        · the partner edits the answer to "Yes, six months is required"
--        · it still renders as **Added by the pool organiser**
--
--      The reader attributes a claim to somebody who did not make it, and
--      the FAQ is read by people who have NOT joined — no order, no escrow,
--      no dispute route, no prior relationship with either creator. It is
--      the surface in the product where a reader has the most reason to
--      trust a sentence and the least protection if it is not whose it
--      says it is. The reverse direction is just as bad: the organiser can
--      rewrite the partner's teaching commitment under the partner's name.
--
--  ── THE RULE ──────────────────────────────────────────────────────────
--
--  An author edits their own words. The other party ADDS their own
--  question, which carries their own attribution. That is the owner's
--  decision and the auditor's, and it is the only version where the label
--  on a sentence is always true.
--
--  ⚠️  REORDERING STAYS COLLABORATIVE, AND THAT IS NOT AN OVERSIGHT.
--      `sort_order` carries no attribution, so moving somebody's question
--      up the page tells no lie about who wrote it. Restricting it would
--      also break `moderate_faq_entry`, which updates `review_status`
--      alone — the safety queue must keep working on an entry it did not
--      write, and hiding is the whole point of that queue. So the test is
--      "did the WORDS change", exactly as 216's trigger asks it.
--
--  ⚠️  DELETE IS DELIBERATELY NOT RESTRICTED HERE. SEE 211.
--
--      Both parent columns are `on delete cascade`, and so is `author_id`.
--      A BEFORE DELETE trigger that refused on authorship would fire
--      INSIDE those referential actions and abort them — which is 211's
--      mistake exactly: a cascade firing into a guard trigger. Removing a
--      row also tells no lie: there is nothing left to misattribute, the
--      `faq.entry_removed` audit row carries both the text and the actor,
--      and a delete-then-re-add by the other party produces an entry with
--      THEIR `author_role`, so it cannot reconstruct the defect this
--      migration closes. Restricting it would buy nothing and risk a
--      cascade that cannot complete.
--
--  ── WHY A TRIGGER AND NOT A REWRITE OF THE TWO RPCS ───────────────────
--
--  216's two reasons, unchanged and still the right ones:
--
--  1. Forward-only means replacing a function body is retyping a live
--     definition and hoping the copy is faithful. 214's bodies are long,
--     and a `create or replace` that silently drops a clause is a defect
--     class this repository already has a verifier for
--     (`npm run verify:redefinitions`). A trigger adds behaviour without
--     restating any — so that verifier has nothing to check here, because
--     nothing was redefined.
--
--  2. A trigger is on the TABLE, so it covers write paths the RPCs do not:
--     a future RPC, a repair script, a bulk import, and — the one that
--     actually matters — a PostgREST caller holding a session. The table
--     has exactly one policy and it is `for select`, but `update_faq_entry`
--     is `security definer` and granted to `authenticated`. 214 and 216
--     both make this argument; this is the third rule to inherit it.
--
--  ── ATTRIBUTION IMMUTABILITY, ON EVERY PATH ───────────────────────────
--
--  `author_id` and `author_role` cannot be reassigned by ANY update,
--  session or no session. That is the same lie by another route — point
--  the row at somebody else and the label follows — and it is what 214's
--  column comment already claims is true. Unconditional, because there is
--  no legitimate reason for either column to move after the insert.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.enforce_faq_entry_author_only()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_uid           uuid := auth.uid();
  v_words_changed boolean;
begin
  -- Unconditional. Not gated on a session, because reassignment is the
  -- same misattribution whichever role performs it, and 214 already
  -- documents both columns as frozen at write time.
  if new.author_id is distinct from old.author_id
     or new.author_role is distinct from old.author_role then
    raise exception 'FORBIDDEN: an answer keeps the author it was written by - author_id and author_role cannot be reassigned';
  end if;

  -- Only the WORDS. `sort_order` and `review_status` carry no attribution,
  -- and the safety queue has to be able to hide somebody else's answer.
  v_words_changed := new.question is distinct from old.question
                  or new.answer   is distinct from old.answer;

  -- ⚠️  NO SESSION MEANS NO ACTOR TO COMPARE AGAINST — a migration, a
  --     repair script, the unauthenticated function sweep. Refusing here
  --     would make the table unmaintainable rather than safer, and the
  --     reachable-from-the-internet path is `authenticated`, which always
  --     has a uid. Deliberately AFTER the reassignment check above, so
  --     that one still binds a service-role caller.
  if v_uid is null then
    return new;
  end if;

  if v_words_changed and old.author_id <> v_uid then
    raise exception 'FORBIDDEN: only whoever wrote this answer can change its words - add your own question instead and it will carry your name';
  end if;

  return new;
end;
$$;

comment on function public.enforce_faq_entry_author_only() is
  'Refuses an edit to the words of a FAQ entry by anybody except its author, and refuses any reassignment of author_id or author_role. Reordering and moderation are untouched: they change no attribution, and the safety queue must be able to hide an answer it did not write.';

-- ⚠️  NAME CHOSEN SO IT SORTS FIRST. Postgres fires same-event row
--     triggers in ALPHABETICAL order, and the three on this table are now
--     `trg_faq_entry_author_only` < `trg_faq_no_contact_details` (216) <
--     `trg_touch_faq_entries` (214). An attempt that is both somebody
--     else's AND carries a phone number should be refused for the reason
--     the caller can actually act on first.
create trigger trg_faq_entry_author_only
  before update on public.faq_entries
  for each row execute function public.enforce_faq_entry_author_only();

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS
--
--  ⚠️  DELIBERATELY NOT REVOKED FROM PUBLIC, and 216 learned this the hard
--      way for `enforce_faq_no_contact_details`: a trigger function's
--      EXECUTE privilege is checked against the role performing the WRITE,
--      so revoking it turns every update into `permission denied for
--      function` — a refusal that looks nothing like the one intended.
--      214 leaves `enforce_faq_entry_cap` on its defaults for the same
--      reason. 205's lesson is that a revoke is a behaviour change.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING.
--
--  `create function` validates plpgsql SYNTACTICALLY and never resolves
--  identifiers — the family this repository has shipped SEVEN times (164,
--  065, 117, 060, 125, 207, 211). A trigger function is worse than most:
--  nothing calls it directly, so the function sweep cannot reach it at
--  all. The only thing that resolves this body is an UPDATE that fires it,
--  and both branches need one.
--
--  Arrange and act are ONE block, because a `begin … exception … end` that
--  finishes WITHOUT raising COMMITS its savepoint — 214 shipped that
--  mistake first and its arrangement survived while its assertions rolled
--  back. `v_stage` tells the handler which half failed, because a plpgsql
--  variable is not transactional and survives the abort.
--
--  211's lesson is respected: the fixture is disposable and built here,
--  NOTHING is deleted to tidy up, and the rollback IS the cleanup.
--
--  The control-flow sentinel is lower case on purpose: `codes.test.ts`
--  treats `raise exception 'SCREAMING_SNAKE…'` as an API error code
--  needing an HTTP mapping. The refusals above reuse FORBIDDEN, which is
--  already mapped.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_organiser uuid := gen_random_uuid();
  v_partner   uuid := gen_random_uuid();
  v_vertical  text;
  v_campaign  uuid;
  v_own       uuid;
  v_theirs    uuid;
  v_res       json;
  v_stage     text := 'arrange';
  v_words     text;
  v_role      text;
begin
  begin
    -- ── Arrange ──────────────────────────────────────────────────────
    select v.key into v_vertical from public.verticals v where v.enabled order by v.key limit 1;
    if v_vertical is null then
      raise exception 'faq-221-probe-skip: no enabled vertical to hang a pool from';
    end if;

    insert into auth.users (id) values (v_organiser);
    insert into auth.users (id) values (v_partner);
    insert into public.profiles (id, full_name) values (v_organiser, 'FAQ 221 organiser')
      on conflict (id) do nothing;
    insert into public.profiles (id, full_name) values (v_partner, 'FAQ 221 partner')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status)
      values (v_organiser, 'learner', 'active') on conflict (user_id, role) do nothing;
    insert into public.role_memberships (user_id, role, status)
      values (v_partner, 'mentor', 'active') on conflict (user_id, role) do nothing;

    -- `faq_author_role` only counts a partner on a pool whose status is
    -- `mentor_accepted`, so the fixture has to have actually matched or
    -- the partner half of every assertion below tests nothing.
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       expires_at, status, mentor_id)
    values
      (v_organiser, 'FAQ 221 authorship probe pool', v_vertical, 0, 0,
       now() + interval '30 days', 'mentor_accepted', v_partner)
    returning id into v_campaign;

    -- The flag ships off, and the three audiences are an EXPLICIT false in
    -- 214, which does NOT inherit the master. Moving `rollout` alone would
    -- leave every write below answering FEATURE_DISABLED — a probe
    -- asserting against a door it never opened.
    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true
     where key = 'enablePoolFaq';

    -- ── Act ──────────────────────────────────────────────────────────
    v_stage := 'act';

    -- As the organiser.
    perform set_config('request.jwt.claim.sub', v_organiser::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_organiser::text, 'role', 'authenticated')::text, true);

    v_res := public.add_faq_entry(
      v_campaign, null,
      'Is prior Python experience required?',
      'No. We start from the absolute basics and build up over the first two sessions.',
      10, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '221: a clean answer should publish, got %', v_res->>'reviewStatus';
    end if;
    v_own := (v_res->>'id')::uuid;

    -- An author editing their OWN words still works. Asserted FIRST,
    -- because a trigger that refused everything would satisfy every
    -- refusal assertion below it and look like a pass.
    v_res := public.update_faq_entry(v_own, null,
      'No. We start from the absolute basics and build up over the first three sessions.',
      null, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '221: an author must be able to edit their own answer, got %', v_res->>'reviewStatus';
    end if;

    -- As the accepted partner.
    perform set_config('request.jwt.claim.sub', v_partner::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_partner::text, 'role', 'authenticated')::text, true);

    -- Sanity: the partner really is a writer on this pool. Without this
    -- the refusal below could be passing for the wrong reason entirely —
    -- a partner who was never authorised at all.
    v_role := public.faq_author_role(v_campaign, null);
    if v_role <> 'partner' then
      raise exception '221: the fixture partner should be an author of this pool, got %', coalesce(v_role, '<null>');
    end if;

    -- ⚠️  THE DEFECT ITSELF. Before this migration this call SUCCEEDED and
    --     the row kept rendering as "Added by the pool organiser".
    begin
      perform public.update_faq_entry(v_own, null,
        'Yes - six months of Python is required before you join this pool.', null, null);
      raise exception '221: the partner rewrote the organiser''s answer';
    exception when others then
      if sqlerrm like '221:%' then raise; end if;
      if sqlerrm not like 'FORBIDDEN%' then
        raise exception '221: the authorship refusal raised the wrong thing: % (%)', sqlerrm, sqlstate;
      end if;
    end;

    -- The words really are untouched. A refusal that still wrote would be
    -- worse than the original defect.
    select e.answer into v_words from public.faq_entries e where e.id = v_own;
    if v_words not like '%three sessions.' then
      raise exception '221: the refused edit still changed the answer: %', v_words;
    end if;

    -- The question, not only the answer.
    begin
      perform public.update_faq_entry(v_own,
        'Is six months of Python required?', null, null, null);
      raise exception '221: the partner rewrote the organiser''s question';
    exception when others then
      if sqlerrm like '221:%' then raise; end if;
      if sqlerrm not like 'FORBIDDEN%' then
        raise exception '221: the question-side refusal raised the wrong thing: % (%)', sqlerrm, sqlstate;
      end if;
    end;

    -- ⚠️  REORDERING SOMEBODY ELSE'S ENTRY STILL WORKS. This is the branch
    --     that keeps `moderate_faq_entry` alive, and a trigger keyed on
    --     "any update" rather than "the words changed" would break it.
    v_res := public.update_faq_entry(v_own, null, null, 7, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '221: a pure reorder by the other party must not be refused, got %', v_res->>'reviewStatus';
    end if;
    if (select e.sort_order from public.faq_entries e where e.id = v_own) <> 7 then
      raise exception '221: the reorder did not take';
    end if;

    -- The other party ADDS their own, and it carries THEIR attribution.
    -- That is the remedy the rule points people at, so it has to work.
    v_res := public.add_faq_entry(
      v_campaign, null,
      'How much Python will we actually write?',
      'A little every session from week two, and I will share the starter files in advance.',
      20, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '221: the partner must be able to add their own question, got %', v_res->>'reviewStatus';
    end if;
    v_theirs := (v_res->>'id')::uuid;
    if (select e.author_role from public.faq_entries e where e.id = v_theirs) <> 'partner' then
      raise exception '221: the partner''s own entry should be attributed to the partner';
    end if;

    -- And the partner can edit the one they wrote.
    v_res := public.update_faq_entry(v_theirs, null,
      'A little every session from week two, and I will share the starter files a week ahead.',
      null, null);
    if v_res->>'reviewStatus' <> 'published' then
      raise exception '221: the partner must be able to edit their own answer, got %', v_res->>'reviewStatus';
    end if;

    -- The symmetric direction: the organiser may not rewrite the partner's.
    perform set_config('request.jwt.claim.sub', v_organiser::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_organiser::text, 'role', 'authenticated')::text, true);

    begin
      perform public.update_faq_entry(v_theirs, null,
        'Actually we write no code at all, it is a discussion group.', null, null);
      raise exception '221: the organiser rewrote the partner''s answer';
    exception when others then
      if sqlerrm like '221:%' then raise; end if;
      if sqlerrm not like 'FORBIDDEN%' then
        raise exception '221: the symmetric refusal raised the wrong thing: % (%)', sqlerrm, sqlstate;
      end if;
    end;

    -- ⚠️  REASSIGNMENT, STRAIGHT AT THE TABLE. The RPCs never touch these
    --     two columns, so this branch is reachable only from a direct
    --     write — which is exactly the path the trigger exists to cover,
    --     and the path 216 proved is real.
    begin
      update public.faq_entries e set author_id = v_organiser where e.id = v_theirs;
      raise exception '221: author_id was reassigned';
    exception when others then
      if sqlerrm like '221:%' then raise; end if;
      if sqlerrm not like 'FORBIDDEN%' then
        raise exception '221: the author_id refusal raised the wrong thing: % (%)', sqlerrm, sqlstate;
      end if;
    end;

    begin
      update public.faq_entries e set author_role = 'originator' where e.id = v_theirs;
      raise exception '221: author_role was reassigned';
    exception when others then
      if sqlerrm like '221:%' then raise; end if;
      if sqlerrm not like 'FORBIDDEN%' then
        raise exception '221: the author_role refusal raised the wrong thing: % (%)', sqlerrm, sqlstate;
      end if;
    end;

    -- Both entries survived all of that, with their own authors intact.
    if (select count(*) from public.faq_entries where campaign_id = v_campaign) <> 2 then
      raise exception '221: expected two surviving entries, found %',
        (select count(*) from public.faq_entries where campaign_id = v_campaign);
    end if;
    if (select e.author_id from public.faq_entries e where e.id = v_own) <> v_organiser
       or (select e.author_id from public.faq_entries e where e.id = v_theirs) <> v_partner then
      raise exception '221: an author moved';
    end if;

    raise exception 'faq-221-probe-rollback';
  exception when others then
    if sqlerrm like 'faq-221-probe-rollback%' then
      raise notice '221: the FAQ authorship rule ran end to end and was rolled back';
    elsif v_stage = 'arrange' then
      -- A database where the fixture cannot be built must not report a
      -- working trigger as broken. Say so out loud rather than passing
      -- silently.
      raise notice '221: FAQ authorship probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '221:%' then
      -- One of the assertions above, re-raised as itself. 214 learned that
      -- wrapping it in "is not callable" prints the wrong failure and
      -- sends the next reader looking at grants.
      raise;
    else
      raise exception '221: the FAQ authorship rule is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  The rollback took. Re-reading the flag is what proves it rather than
--  assuming: the probe flipped it on, and if the savepoint had not unwound
--  `enablePoolFaq` would now be live in QA and production.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enablePoolFaq';
  if not found then raise exception '221: enablePoolFaq is missing'; end if;

  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '221: the probe did not roll back - enablePoolFaq is rollout=%, enabled=%',
      v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not false or v_flag.mentor_enabled is not false
     or v_flag.anonymous_enabled is not false then
    raise exception '221: the probe did not roll back - an audience is still open';
  end if;

  if exists (select 1 from public.faq_entries) then
    raise exception '221: the probe left rows behind - the rollback did not take';
  end if;
end $$;
