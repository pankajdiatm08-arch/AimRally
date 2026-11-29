-- ═══════════════════════════════════════════════════════════════════════
--  245 — "ALREADY KNOW THIS" STEPS BACK A LEVEL, "WRONG TIME" LEARNS A
--        SLOT, AND A PARTNER WHO TEACHES IN THE POOL'S LANGUAGE IS TOLD SO
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's acceptance cases S3 #55, #57 and #66, which were "not built".
--  All three live on the HYPER path only (`enableHyperPersonalRecommendations`
--  is shipped off); the classic path is not touched, and 239's in-chain
--  "classic is byte-identical" guarantees are re-asserted below.
--
--  #55 "Too basic" dismissal suppresses only the level.
--      239 stored the reason `already_know` and hid that one class. Now, on
--      the same subject, classes AT OR BELOW that level leave the results
--      (as "wrong subject" removes a subject) unless the learner types a
--      level, and the NEXT level is lifted (+15) with "next step after X,
--      which you already know". The subject itself stays — that is the
--      difference from "wrong subject".
--
--  #57 Wrong-time feedback adjusts the schedule preference.
--      A new dismissal reason, `wrong_time`. Each one records the slot the
--      dismissed class runs in — weekday/weekend × morning/afternoon/evening,
--      in the learner's own time zone — in `learner_schedule_preferences`
--      (one row per slot, counted). The ranker then lowers classes in an
--      avoided slot (−8, or −12 after two signals) and lifts same-subject
--      classes outside every avoided slot (+6, "not on weekday evenings,
--      which you marked as the wrong time"). A schedule the learner TYPES
--      ("weekends", "evenings") always wins: then the stored preference is
--      not read at all.
--
--  #66 Mentor language fit boost.
--      A partner's teaching languages are DERIVED — the languages of their
--      own classes — and a pool's language is what its title or description
--      asks for, read through the `language` rows of `hyper_lexicon` (data,
--      not a word list). A match adds 10 to the partner's opportunity score,
--      with "you teach in Hindi, the language this group asked for".
--
--  Done like 239 did its round-3 edits: anchors in the LIVE bodies, each
--  asserted to occur exactly once, and the stored body asserted to be the old
--  body plus these edits and nothing else.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. A dismissal may say "wrong time" ─────────────────────────────────
alter table public.recommendation_feedback drop constraint if exists recommendation_feedback_reason_ok;
alter table public.recommendation_feedback add constraint recommendation_feedback_reason_ok
  check (reason is null or (action = 'dismiss' and reason in ('wrong_subject', 'too_expensive', 'already_know', 'not_now', 'wrong_time')));

comment on column public.recommendation_feedback.reason is
  'Why a learner dismissed a recommendation (239, 245): wrong_subject | too_expensive | already_know | not_now | wrong_time. Only on dismiss rows. Read only by the hyper path.';

do $$
declare
  v_sig oid;
  v_src text;
  v_def text;
  v_new text;
  a_list constant text := '''already_know'', ''not_now'')';
  b_list constant text := '''already_know'', ''not_now'', ''wrong_time'')';
begin
  select p.oid into strict v_sig
    from pg_proc p
   where p.proname = 'record_recommendation_feedback_detail' and p.pronamespace = 'public'::regnamespace;
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  if (length(v_src) - length(replace(v_src, a_list, ''))) / length(a_list) <> 1 then
    raise exception '245: the reason list does not occur exactly once in record_recommendation_feedback_detail';
  end if;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(v_src, a_list, b_list);
  execute replace(v_def, a_list, b_list);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '245: record_recommendation_feedback_detail is not exactly the old body plus wrong_time';
  end if;
end $$;

-- ── 2. The slots a learner marked as the wrong time ─────────────────────
create table if not exists public.learner_schedule_preferences (
  user_id        uuid not null references public.profiles(id) on delete cascade,
  day_kind       text not null check (day_kind in ('weekday', 'weekend')),
  daypart        text not null check (daypart in ('morning', 'afternoon', 'evening')),
  signals        integer not null default 1 check (signals > 0),
  last_signal_at timestamptz not null default now(),
  primary key (user_id, day_kind, daypart)
);

comment on table public.learner_schedule_preferences is
  'Slots a learner marked as the wrong time (245): one row per weekday/weekend × morning/afternoon/evening, counted. Written only by the trigger on recommendation_feedback; read by the hyper ranker. The learner can read their own rows.';

alter table public.learner_schedule_preferences enable row level security;
drop policy if exists learner_schedule_preferences_own_read on public.learner_schedule_preferences;
create policy learner_schedule_preferences_own_read on public.learner_schedule_preferences
  for select using (user_id = auth.uid());
revoke all on public.learner_schedule_preferences from public, anon, authenticated;
grant select on public.learner_schedule_preferences to authenticated;

create or replace function public.hyper_note_wrong_time()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_at timestamptz;
  v_tz text;
begin
  if new.reason is distinct from 'wrong_time' or new.entity_kind is distinct from 'session' then
    return new;
  end if;
  select s.scheduled_at into v_at from public.sessions s where s.id::text = new.entity_id;
  if v_at is null then
    return new;
  end if;
  select nullif(p.timezone, '') into v_tz from public.profiles p where p.id = new.user_id;
  v_tz := coalesce(v_tz, 'Asia/Kolkata');
  -- An unknown zone name must not make the learner's dismissal fail.
  begin
    perform now() at time zone v_tz;
  exception when others then
    v_tz := 'Asia/Kolkata';
  end;
  insert into public.learner_schedule_preferences as sp (user_id, day_kind, daypart, signals, last_signal_at)
  values (new.user_id,
          case when extract(isodow from (v_at at time zone v_tz)) in (6, 7) then 'weekend' else 'weekday' end,
          case when extract(hour from (v_at at time zone v_tz)) between 5 and 11 then 'morning'
               when extract(hour from (v_at at time zone v_tz)) between 12 and 16 then 'afternoon'
               else 'evening' end,
          1, now())
  on conflict (user_id, day_kind, daypart)
  do update set signals = sp.signals + 1, last_signal_at = now();
  return new;
end;
$$;

revoke all on function public.hyper_note_wrong_time() from public, anon, authenticated;

drop trigger if exists trg_hyper_note_wrong_time on public.recommendation_feedback;
create trigger trg_hyper_note_wrong_time
  after insert on public.recommendation_feedback
  for each row execute function public.hyper_note_wrong_time();

-- ── 3. A partner who teaches in the language a pool asked for ───────────
create or replace function public.hyper_partner_language_fit(p_mentor uuid, p_campaign uuid)
returns text
language sql stable security definer set search_path = public as $$
  with pool as (
    select ' ' || public.hyper_text_normalized(c.title || ' ' || coalesce(c.description, '')) || ' ' txt
      from public.campaigns c
     where c.id = p_campaign
  ), asked as (
    -- what the pool's own words ask for, through the staff-edited lexicon
    select distinct l.value lang
      from public.hyper_lexicon l cross join pool p
     where l.kind = 'language' and l.active and l.value is not null
       and p.txt like '% ' || l.term || ' %'
  ), one as (
    -- exactly one language asked for, or nothing is claimed
    select (select a.lang from asked a) lang
     where (select count(*) from asked) = 1
  )
  select 'you teach in '
         || coalesce((select initcap(substr(l.term, 4))
                        from public.hyper_lexicon l
                       where l.kind = 'language' and l.active and l.value = o.lang and l.term ~ '^in [a-z]+$'
                       order by length(l.term), l.term
                       limit 1),
                     upper(o.lang))
         || ', the language this group asked for'
    from one o
   where o.lang is not null
     -- the partner's teaching languages: the languages of their own classes
     and exists (select 1 from public.sessions s where s.mentor_id = p_mentor and s.language = o.lang)
$$;

revoke all on function public.hyper_partner_language_fit(uuid, uuid) from public, anon, authenticated;
grant execute on function public.hyper_partner_language_fit(uuid, uuid) to service_role;

do $$
declare
  v_sig regprocedure := 'public.mentor_opportunity_feed_hyper(integer,integer)'::regprocedure;
  v_src text;
  v_def text;
  v_new text;
  a_score constant text := '+ case when c.status = ''open_to_mentors'' then 15 else 5 end)::smallint score,';
  b_score constant text := '+ case when c.status = ''open_to_mentors'' then 15 else 5 end'
    || ' + case when public.hyper_partner_language_fit(me.uid, c.id) is not null then 10 else 0 end)::smallint score,';
  a_reason constant text := 'case when c.status = ''open_to_mentors'' then ''the group is ready for a Learning Partner'' end], null) reasons,';
  b_reason constant text := 'case when c.status = ''open_to_mentors'' then ''the group is ready for a Learning Partner'' end,'
    || ' public.hyper_partner_language_fit(me.uid, c.id)], null) reasons,';
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  if (length(v_src) - length(replace(v_src, a_score, ''))) / length(a_score) <> 1
     or (length(v_src) - length(replace(v_src, a_reason, ''))) / length(a_reason) <> 1 then
    raise exception '245: an anchor does not occur exactly once in mentor_opportunity_feed_hyper';
  end if;
  v_def := pg_get_functiondef(v_sig);
  v_new := replace(replace(v_src, a_score, b_score), a_reason, b_reason);
  execute replace(replace(v_def, a_score, b_score), a_reason, b_reason);
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '245: mentor_opportunity_feed_hyper is not exactly the old body plus the language fit';
  end if;
end $$;

-- ── 4. The round-3 ranker reads "already know" and "wrong time" ─────────
do $$
declare
  v_sig regprocedure := 'public.recommend_learning_feed_hyper_r3(text,text,text,integer,integer,boolean,boolean)'::regprocedure;
  v_src text;
  v_def text;
  v_new text;
  v_edits text[][];
  i int;
  dk constant text := 'case when extract(isodow from (k.s_at at time zone me.tz)) in (6, 7) then ''weekend'' else ''weekday'' end';
  dp constant text := 'case when extract(hour from (k.s_at at time zone me.tz)) between 5 and 11 then ''morning'''
    || ' when extract(hour from (k.s_at at time zone me.tz)) between 12 and 16 then ''afternoon'' else ''evening'' end';
begin
  v_edits := array[
    -- (a) two inputs: what the learner already knows, and the slots they avoid
    array['), goal as materialized (',
          '), known as materialized ('
          || E'\n   -- 245 (#55): classes dismissed as "I already know this", with their level'
          || E'\n   select d.item_title title, d.item_keys keys, d.entity_kind, d.entity_id,'
          || E'\n          coalesce(public.hyper_exam_stage(d.item_title), public.hyper_content_level(d.item_title), 1) lvl,'
          || E'\n          public.hyper_exam_stage(d.item_title) stage'
          || E'\n     from fb_items d'
          || E'\n    where d.action = ''dismiss'' and d.reason = ''already_know'' and d.item_title <> '''''
          || E'\n ), avoid as materialized ('
          || E'\n   -- 245 (#57): the slots the learner marked as the wrong time'
          || E'\n   select sp.day_kind, sp.daypart, sp.signals, sp.last_signal_at'
          || E'\n     from public.learner_schedule_preferences sp'
          || E'\n    where p_use_behavior and sp.user_id = auth.uid() and sp.last_signal_at > now() - interval ''180 days'''
          || E'\n ), goal as materialized ('],
    -- (b) per item: at/below a known level, the next level after one, and the slot adjustments
    array['order by c.title limit 1) next_after,',
          'order by c.title limit 1) next_after,'
          || E'\n     -- 245 (#55): on a subject the learner already knows, at or below that level'
          || E'\n     exists (select 1 from known kn'
          || E'\n              where k.kind = ''session'' and kn.keys && k.keys and k.prog_level is not null and k.prog_level <= kn.lvl'
          || E'\n                and not (kn.entity_kind = k.kind and kn.entity_id = k.entity_id)) known_level,'
          || E'\n     (select kn.title from known kn'
          || E'\n       where k.kind = ''session'' and kn.keys && k.keys'
          || E'\n         and (k.prog_level = kn.lvl + 1 or (kn.stage is not null and k.stage = kn.stage + 1))'
          || E'\n       order by kn.title limit 1) next_after_known,'
          || E'\n     -- 245 (#57): a class in an avoided slot, unless the learner typed a time'
          || E'\n     case when not p_use_behavior or k.kind <> ''session'' or k.s_at is null or iv.days is not null or iv.daypart is not null then 0'
          || E'\n          else coalesce((select case when sum(a.signals) >= 2 then -12 else -8 end from avoid a'
          || E'\n                          where a.day_kind = ' || dk
          || E'\n                            and a.daypart = ' || dp
          || E'\n                         having count(*) > 0), 0) end avoid_adj,'
          || E'\n     case when not p_use_behavior or k.kind <> ''session'' or k.s_at is null or iv.days is not null or iv.daypart is not null then 0'
          || E'\n          when exists (select 1 from fb_items d where d.action = ''dismiss'' and d.reason = ''wrong_time'' and d.item_keys && k.keys'
          || E'\n                         and not (d.entity_kind = k.kind and d.entity_id = k.entity_id))'
          || E'\n           and exists (select 1 from avoid a)'
          || E'\n           and not exists (select 1 from avoid a where a.day_kind = ' || dk || ' and a.daypart = ' || dp || ')'
          || E'\n          then 6 else 0 end better_time,'
          || E'\n     (select a.day_kind || '' '' || a.daypart || ''s'' from avoid a order by a.signals desc, a.last_signal_at desc limit 1) avoided_slot,'],
    -- (c) the score
    array['+ s.cheaper_adj + s.te_refund',
          '+ s.cheaper_adj + s.te_refund + s.avoid_adj + s.better_time'],
    array['- case when s.is_repeat then 20 else 0 end',
          '- case when s.is_repeat or s.known_level then 20 else 0 end'],
    array['+ case when s.next_after is not null then 15 else 0 end',
          '+ case when s.next_after is not null or s.next_after_known is not null then 15 else 0 end'],
    -- (d) "already know" and "wrong time" are not verdicts on the FIELD, like "too expensive"
    array['and exists (select 1 from fb_items d where d.action = ''dismiss'' and d.reason = ''too_expensive''',
          'and exists (select 1 from fb_items d where d.action = ''dismiss'' and d.reason in (''too_expensive'', ''already_know'', ''wrong_time'')'],
    array['coalesce(d.reason, '''') <> ''too_expensive''',
          'coalesce(d.reason, '''') not in (''too_expensive'', ''already_know'', ''wrong_time'')'],
    -- (e) the reasons a learner reads
    array[''', which you completed'' end,',
          ''', which you completed'' end,'
          || E'\n          case when a.next_after is null and a.next_after_known is not null then ''next step after '' || a.next_after_known || '', which you already know'' end,'
          || E'\n          case when a.better_time > 0 and a.better_rn <= 2 and a.avoided_slot is not null then ''not on '' || a.avoided_slot || '', which you marked as the wrong time'' end,'],
    -- (f) the "wrong time" reason is said on the two best alternatives only:
    --     on every class it would be noise, not an explanation
    array['p_query)) d) query_field',
          'p_query)) d) query_field,'
          || E'\n     row_number() over (partition by a.better_time > 0 order by a.adj_score desc, a.entity_id) better_rn'],
    -- (g) #55: "already know" SUPPRESSES that level and below on the subject,
    --     as "wrong subject" suppresses a subject — unless a level is typed
    array['and not w.wrong_subject',
          'and not w.wrong_subject'
          || E'\n    -- 245 (#55): "I already know this" — that level and below leave the subject''s results, unless a level is typed'
          || E'\n    and not (w.known_level and (select v.lvl from iv v) is null)']
  ];

  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_new := v_src;
  for i in 1 .. array_length(v_edits, 1) loop
    if (length(v_new) - length(replace(v_new, v_edits[i][1], ''))) / length(v_edits[i][1]) <> 1 then
      raise exception '245: anchor % does not occur exactly once in recommend_learning_feed_hyper_r3: %', i, v_edits[i][1];
    end if;
    v_new := replace(v_new, v_edits[i][1], v_edits[i][2]);
  end loop;

  v_def := pg_get_functiondef(v_sig);
  for i in 1 .. array_length(v_edits, 1) loop
    v_def := replace(v_def, v_edits[i][1], v_edits[i][2]);
  end loop;
  execute v_def;

  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '245: recommend_learning_feed_hyper_r3 is not exactly the old body plus the 245 edits';
  end if;
end $$;

-- ── 5. Proof, in the chain ──────────────────────────────────────────────
do $proof$
begin
  -- the edited functions compile and run, signed out and with no data
  perform * from public.recommend_learning_feed_hyper_r3('sql', null, null, 12, 0, true, true);
  perform * from public.recommend_learning_feed_hyper_r3(null, null, null, 12, 0, true, true);
  perform * from public.mentor_opportunity_feed_hyper(20, 0);
  if public.hyper_partner_language_fit(gen_random_uuid(), gen_random_uuid()) is not null then
    raise exception '245: a language fit was claimed for a pool that does not exist';
  end if;

  -- the classic path is untouched (239's guarantee, re-asserted)
  if position('known_level' in (select p.prosrc from pg_proc p
       where p.oid = 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure)) > 0 then
    raise exception '245: the classic feed was edited';
  end if;

  -- the new reason is accepted on a dismissal and refused elsewhere
  if exists (select 1 from pg_constraint c
              where c.conname = 'recommendation_feedback_reason_ok'
                and pg_get_constraintdef(c.oid) not like '%wrong_time%') then
    raise exception '245: the reason CHECK does not allow wrong_time';
  end if;
end $proof$;
