-- ═══════════════════════════════════════════════════════════════════════
--  220 — A SOURCE'S CONFIG IS NOT ERASED BY OMISSION, AND A YOUTUBE
--        SOURCE NAMES ONE VIDEO
-- ═══════════════════════════════════════════════════════════════════════
--
--  Two defects from an external re-audit of the packaged build. Both are
--  in LeadOps and both are the same family: a write that looks like it
--  worked and quietly destroys or misuses configuration.
--
-- ─── 1. `p_config` — NULL MEANS LEAVE IT, `{}` MEANS CLEAR IT ─────────
--
--  `PATCH /api/sales/sources` — the per-source kill switch — reads a
--  source and writes every field back. It omitted `config`, and the
--  repository turned the omission into `'{}'`, so switching a source off
--  and on again replaced `{"query": "looking for python mentor"}` with
--  `{}`. The next run then failed with "no query configured" and nothing
--  anywhere said the configuration had been deleted.
--
--  ⚠️  THE FUNCTION WAS ALREADY RIGHT. THAT IS WORTH STATING PLAINLY
--      RATHER THAN SHIPPING A CHANGE THAT PRETENDS OTHERWISE.
--
--      215's update branch is `config = coalesce(p_config, s.config)`,
--      which is exactly the requested semantics: NULL leaves the stored
--      value alone, `{}` deliberately clears it. 218 re-declared the
--      function and carried that line through verbatim. The defect lived
--      entirely in `src/lib/db/repositories/leadops.ts`, which did
--      `p_config: input.config ?? {}` and threw the distinction away.
--
--      So this file does not redefine the function. Re-declaring a body
--      that is already correct is the operation 175 is the warning about,
--      and the risk is not worth a cosmetic diff. What it does instead:
--
--        · states the contract in the database, with
--          `comment on function`, so the next contributor reads it where
--          the behaviour lives rather than in a repository comment;
--        · PROVES it in the probe at the foot — a NULL leaves the config
--          untouched, an explicit `{}` clears it. A documented contract
--          nobody tested is how this one was lost in the layer above.
--
-- ─── 2. ONE YOUTUBE SOURCE, ONE VIDEO ────────────────────────────────
--
--  `config.videoIds` accepted a list, and `lead_sources` holds a SINGLE
--  `cursor_token`. The connector therefore sent one `pageToken` for every
--  video in the list and overwrote `nextCursor` on each iteration, so the
--  token stored at the end of a run belonged to whichever video happened
--  to be last and was replayed against all of them. A YouTube page token
--  is scoped to the request that produced it, so pagination was silently
--  wrong for every video after the first.
--
--  The fix is one source per video rather than a per-video cursor map:
--  `cursor_token` then means one thing, `last_error` names a video rather
--  than a bag of them, and a quota failure on one video cannot poison its
--  siblings. Refused at the Zod boundary, by the connector, and here.
--
--  ⚠️  THE TRIGGER REFUSES ONLY *MORE THAN ONE*, NOT *NONE*, AND THAT IS
--      DELIBERATE.
--
--      A source with no video id already fails at run time with a clear
--      message from the connector, and refusing it here would block the
--      ordinary workflow of creating a source and configuring it
--      afterwards — and would retroactively break two earlier migration
--      probes and the bridge fixtures, none of which care about a video.
--      The boundary schema is stricter than the database on purpose, the
--      same way `reason` has a ten-character floor in Zod and only a
--      not-blank check in the RPC.
--
--  ⚠️  AND IT MUST NOT BLOCK THE KILL SWITCH ON A PRE-EXISTING BAD ROW.
--
--      This is the trap that nearly shipped with it. The kill switch is a
--      read-then-write of every field, so after the repository fix it
--      sends the stored `config` back unchanged. If the trigger refused
--      any write carrying more than one video id, a legacy multi-video
--      source would become IMPOSSIBLE TO SWITCH OFF — and a source
--      somebody is trying to switch off is, by definition, one that is
--      misbehaving. So an UPDATE that leaves `videoIds` exactly as it
--      found it is allowed through; only creating or newly setting a
--      multi-video config is refused.
--
--      What happens to an existing multi-video row, stated rather than
--      implied: it survives untouched, it can still be switched off, a
--      run against it now raises a message naming the count and telling
--      the operator to split it instead of paginating wrongly, and the
--      console refuses to save it until it names one video. Nothing is
--      silently rewritten — dropping configuration on an operator's
--      behalf is the defect in part 1 of this file.
--
-- ─── THE PROBE ────────────────────────────────────────────────────────
--
--  `create function` validates plpgsql syntactically and never resolves
--  identifiers, so a function applies cleanly and can be incapable of
--  running; eight functions in this repository have done exactly that.
--  The probe calls everything this file defines, on rows it created
--  itself, asserts behaviour, and ends in a deliberate lower-case `raise`
--  its own handler catches so the implicit savepoint unwinds the lot.
--  Nothing is DELETEd — 211 tidied up with a delete and fired a
--  referential action into an immutability trigger.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  1. THE CONTRACT, WHERE THE BEHAVIOUR LIVES
-- ═══════════════════════════════════════════════════════════════════════
comment on function public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text,text) is
  'Create or update a lead source. p_config is THREE-VALUED on the update branch and the distinction is load-bearing: NULL means LEAVE THE STORED CONFIG ALONE, and an explicit {} means CLEAR IT. A caller that cannot say which it means must send NULL - omitting the field and defaulting it to {} is what erased a connector''s arguments every time somebody used the per-source kill switch. p_secret_ref behaves the same way: NULL keeps the stored key name. p_actor_label (218) is the gate-verified /sales operator and reaches audit_log.actor_label, never actor_id.';

comment on column public.lead_sources.config is
  'Connector arguments - a video id, a subreddit, a query. NEVER a secret; that is secret_ref. Written only through leadops_upsert_source, where NULL means "no change" and {} means "clear". For youtube_comments it names exactly ONE video (config.videoId, or a single-element config.videoIds), enforced by trg_lead_sources_youtube_one_video: a page token belongs to one video and a source holds one cursor_token, so a list silently paginated every video after the first with the wrong token.';

-- ═══════════════════════════════════════════════════════════════════════
--  2. ONE VIDEO PER YOUTUBE SOURCE
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.lead_source_youtube_one_video()
returns trigger
language plpgsql
as $$
declare
  v_new  jsonb;
  v_old  jsonb;
  v_n    int;
begin
  -- Every column reference below is qualified or is a trigger pseudo-row
  -- field. `create function` resolves no identifiers, and this repository
  -- has shipped that defect eight times.
  if new.connector <> 'youtube_comments' then
    return new;
  end if;

  v_new := new.config -> 'videoIds';
  v_n := case when jsonb_typeof(v_new) = 'array' then jsonb_array_length(v_new) else 0 end;

  -- Zero or one is fine here. A source with no video yet fails at run
  -- time with a message that says so, which is a better place to refuse
  -- an incomplete configuration than at the moment somebody creates it.
  if v_n <= 1 then
    return new;
  end if;

  /**
   * ⚠️  A PRE-EXISTING MULTI-VIDEO ROW MUST STAY SWITCHABLE-OFF.
   *
   *     The kill switch re-sends every stored field, so refusing any
   *     write that carries more than one video id would make exactly the
   *     sources somebody is trying to stop impossible to stop. An UPDATE
   *     that leaves `videoIds` as it found it is therefore allowed; only
   *     creating or newly setting a multi-video config is refused.
   */
  if tg_op = 'UPDATE' then
    v_old := old.config -> 'videoIds';
    if v_old is not distinct from v_new then
      return new;
    end if;
  end if;

  raise exception
    'VALIDATION_FAILED: a youtube source may name only one video and this names %. A page token belongs to one video and a source holds one cursor, so the rest would be paged with the wrong token. Create one source per video.',
    v_n;
end;
$$;

comment on function public.lead_source_youtube_one_video() is
  'Refuses a youtube_comments source naming more than one video. Permits an UPDATE that leaves videoIds exactly as it found it, so a legacy multi-video row can still be switched off - a source somebody is switching off is by definition one that is misbehaving.';

create trigger trg_lead_sources_youtube_one_video
  before insert or update on public.lead_sources
  for each row execute function public.lead_source_youtube_one_video();

-- ═══════════════════════════════════════════════════════════════════════
--  3. THE PROBE
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_id      uuid;
  v_legacy  uuid;
  v_result  jsonb;
  v_config  jsonb;
  v_raised  text;
  v_n       int;
  v_note    text := 'Migration probe only. Rolled back before this migration commits.';
begin
  begin
    -- ── 1. The guard still passes with no JWT, or nothing below runs.
    perform public.leadops_require_sales_gate();

    -- ── 2. A ONE-VIDEO SOURCE IS ACCEPTED.
    v_result := public.leadops_upsert_source(
      null::uuid, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 220 one video', 'learner', v_note,
      jsonb_build_object('videoIds', jsonb_build_array('VID_A')),
      null::text, 30, true, 'probe', 'probe-operator');
    v_id := (v_result ->> 'sourceId')::uuid;
    if v_id is null then
      raise exception '220: a one-video youtube source was not created';
    end if;

    -- ── 3. A TWO-VIDEO SOURCE IS REFUSED AT INSERT.
    v_raised := null;
    begin
      perform public.leadops_upsert_source(
        null::uuid, 'youtube', 'youtube_comments', 'public_api',
        'Probe source 220 two videos', 'learner', v_note,
        jsonb_build_object('videoIds', jsonb_build_array('VID_A', 'VID_B')),
        null::text, 30, true, 'probe', 'probe-operator');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'VALIDATION_FAILED%' then
      raise exception '220: a two-video youtube source was accepted (got %)',
        coalesce(v_raised, '<nothing raised>');
    end if;

    -- ── 4. AND REFUSED WHEN AN UPDATE TRIES TO WIDEN A GOOD ONE.
    v_raised := null;
    begin
      perform public.leadops_upsert_source(
        v_id, 'youtube', 'youtube_comments', 'public_api',
        'Probe source 220 one video', 'learner', v_note,
        jsonb_build_object('videoIds', jsonb_build_array('VID_A', 'VID_B')),
        null::text, 30, true, 'probe', 'probe-operator');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'VALIDATION_FAILED%' then
      raise exception '220: a one-video source was widened to two';
    end if;

    -- ── 5. A SOURCE ON ANOTHER CONNECTOR IS UNTOUCHED BY THE RULE. A
    --       trigger that refused everything would satisfy step 3 as well.
    v_result := public.leadops_upsert_source(
      null::uuid, 'reddit', 'reddit_search', 'oauth',
      'Probe source 220 reddit', 'mentor', v_note,
      jsonb_build_object('subreddits', jsonb_build_array('r_one', 'r_two')),
      null::text, 30, true, 'probe', 'probe-operator');
    if (v_result ->> 'sourceId') is null then
      raise exception '220: the youtube rule leaked onto another connector';
    end if;

    -- ── 6. ⚠️  THE DEFECT ITSELF. A NULL CONFIG LEAVES THE STORED VALUE
    --       ALONE. This is the assertion that would have caught the
    --       repository turning an omitted field into {}.
    perform public.leadops_upsert_source(
      v_id, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 220 one video', 'learner', v_note,
      null::jsonb, null::text, 30, false, 'probe switching it off',
      'probe-operator');

    select s.config into v_config from public.lead_sources s where s.id = v_id;
    if v_config -> 'videoIds' is null
       or jsonb_array_length(v_config -> 'videoIds') <> 1
       or (v_config -> 'videoIds' ->> 0) <> 'VID_A' then
      raise exception '220: a NULL p_config did not leave the stored config alone (got %)',
        coalesce(v_config::text, '<null>');
    end if;
    -- …and the rest of that call still applied, so NULL is "no change"
    -- rather than "ignore the whole statement".
    if (select s.enabled from public.lead_sources s where s.id = v_id) is not false then
      raise exception '220: the switch-off that carried a NULL config did not take effect';
    end if;

    -- ── 7. AN EXPLICIT {} STILL CLEARS IT. Without this assertion the
    --       fix could have been "always keep the old config", which would
    --       make a deliberate clear impossible and be a different bug.
    perform public.leadops_upsert_source(
      v_id, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 220 one video', 'learner', v_note,
      '{}'::jsonb, null::text, 30, true, 'probe clearing the config',
      'probe-operator');
    select s.config into v_config from public.lead_sources s where s.id = v_id;
    if v_config <> '{}'::jsonb then
      raise exception '220: an explicit empty config did not clear the stored one (got %)',
        coalesce(v_config::text, '<null>');
    end if;

    -- ── 8. A LEGACY MULTI-VIDEO ROW STAYS SWITCHABLE-OFF.
    --
    --       The trigger is the only thing standing between a misbehaving
    --       legacy source and its kill switch, so the carry-through
    --       branch is driven rather than assumed. The trigger is disabled
    --       for one INSERT to manufacture the row the rule forbids
    --       creating; DDL is transactional, so the savepoint rollback at
    --       the end restores it along with everything else.
    alter table public.lead_sources disable trigger trg_lead_sources_youtube_one_video;
    insert into public.lead_sources
      (platform, connector, auth_mode, label, persona_hint, authorisation_note,
       config, retention_days, enabled)
    values
      ('youtube', 'youtube_comments', 'public_api', 'Probe source 220 legacy', 'learner',
       v_note, jsonb_build_object('videoIds', jsonb_build_array('VID_A', 'VID_B')), 30, true)
    returning id into v_legacy;
    alter table public.lead_sources enable trigger trg_lead_sources_youtube_one_video;

    -- The kill switch, as the route performs it: every field written back,
    -- config included and unchanged.
    perform public.leadops_upsert_source(
      v_legacy, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 220 legacy', 'learner', v_note,
      jsonb_build_object('videoIds', jsonb_build_array('VID_A', 'VID_B')),
      null::text, 30, false, 'probe switching off a legacy source',
      'probe-operator');
    if (select s.enabled from public.lead_sources s where s.id = v_legacy) is not false then
      raise exception '220: a legacy multi-video source could not be switched off';
    end if;

    -- But it still cannot be CHANGED into a different multi-video shape.
    v_raised := null;
    begin
      perform public.leadops_upsert_source(
        v_legacy, 'youtube', 'youtube_comments', 'public_api',
        'Probe source 220 legacy', 'learner', v_note,
        jsonb_build_object('videoIds', jsonb_build_array('VID_A', 'VID_C')),
        null::text, 30, false, 'probe editing a legacy source', 'probe-operator');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'VALIDATION_FAILED%' then
      raise exception '220: a legacy multi-video config was allowed to be edited into another';
    end if;

    -- ── 9. Undo everything.
    raise exception 'probe complete, rolling back';
  exception when others then
    if sqlerrm <> 'probe complete, rolling back' then
      raise exception '220: lead source config probe failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  select count(*) into v_n from public.lead_sources;
  if v_n <> 0 then
    raise exception '220: the probe left % lead source(s) behind', v_n;
  end if;

  -- And the trigger is live again. A probe that disabled a guard and
  -- failed to restore it would leave the database quietly unprotected,
  -- which is worse than the defect it was testing.
  if not exists (
    select 1 from pg_trigger t
     where t.tgrelid = 'public.lead_sources'::regclass
       and t.tgname = 'trg_lead_sources_youtube_one_video'
       and t.tgenabled <> 'D')
  then
    raise exception '220: the one-video trigger is missing or left disabled';
  end if;
end $$;
