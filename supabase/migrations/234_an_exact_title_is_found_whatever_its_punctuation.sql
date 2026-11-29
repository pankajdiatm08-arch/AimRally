-- ═══════════════════════════════════════════════════════════════════════
--  234 — AN EXACT TITLE IS FOUND, WHATEVER ITS PUNCTUATION (D18)
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's Search suites (S7 A3, S8 D14): "query an exact class title
--  that exists → that class appears in results". It did not. Searching
--
--      BPSC Mains answer structure — free walkthrough
--
--  on /search returned nothing, with personalisation off AND on, for every
--  persona (probe:personalization-gate D18: "results: none").
--
--  ⚠️  THE CAUSE IS AN ASYMMETRY, NOT A MISSING ROW. `recommend_learning_feed`
--      normalises the QUERY — `learning_text_normalized` (077) turns every
--      character outside [a-z0-9+#. -] into a space, so the em dash becomes
--      "structure   free" — and then compares it with the RAW, merely
--      lower-cased title, which still says "structure — free". A title can
--      therefore never match itself as soon as it contains a dash, colon,
--      comma, apostrophe or bracket: exactly the characters people put in
--      titles. The hyper ranker re-ranks this function's rows (230 §6
--      `literal`), and the classic exact-match guard in personalized.ts reads
--      `recommend_learning_feed_explore_classic`, which reads this function —
--      so one comparison broke both settings of the switch.
--
--  ⚠️  THE FIX COMPARES WORDS WITH WORDS, AND ONLY ADDS. Each place that
--      compares the query with a class's or a pool's title or description
--      gains ONE alternative: the query's words, one space apart, occurring
--      in the text's words, one space apart, starting at a word —
--
--          ' ' || wordline(text) || ' '  like  '% ' || wordline(q) || '%'
--
--      — in the same three places 199 established (score, reason, where), so
--      no row can appear without saying why. Nothing else in the function,
--      and no other function, changes.
--
--  ⚠️  WHY A ONE-WORD QUERY CANNOT MOVE. `wordline` maps every run of
--      characters outside [a-z0-9+#.] to ONE space and never joins two
--      pieces of text. So a space-free word occurs at a word start in
--      wordline(text) only if the same characters occur, contiguously, in
--      lower(text) — which the original comparison already accepts. The new
--      alternative can only add matches for queries with more than one word
--      (or a hyphen), and only where the text has those words in that order
--      with punctuation or spacing between them. Every query in the frozen
--      golden is one word; §5 below asserts equality with the pre-234
--      reference on this database's own data, row for row.
--
--  ⚠️  THE QUERY'S OWN NORMALISED FORM `q` IS NOT TOUCHED. It feeds
--      `query_fingerprint` (peer rows, 077) and must stay byte-identical to
--      what stored search signals were fingerprinted with. The words form is
--      a NEW column, `qw`, beside it.
--
--  WHAT 234 DELIBERATELY DOES NOT CHANGE, found while tracing D18:
--
--    1. ON THE SUPABASE QA PROJECT THE SAME CLASS IS ABSENT FOR A DIFFERENT,
--       CORRECT REASON. Its seed row is `confirmed`, scheduled 2026-09-29 —
--       in the past — and nothing ran `detect_session_outcomes` (027) there,
--       which would have closed it as `not_held`. The feed offers upcoming
--       classes, live ones and completed ones; a class whose time passed
--       without running is none of those. PGlite slides the seed calendar
--       forward at load (seedCsv.ts `slideSessionCalendar`); QA's seed was
--       loaded once and has aged. That is a test-data refresh, not a search
--       defect, and widening the window would republish every class that
--       never ran.
--    2. WHY 'bpsc mains answer' RETURNED 0 ROWS THERE while 'bpsc mains'
--       returned 14 and 'answer structure' 13: the classic base matches the
--       whole normalised query as ONE CONTIGUOUS PHRASE (topic slugs aside).
--       Multi-word queries do not collapse in general; that phrase occurs in
--       exactly one item, the class in (1). Reading a query word by word
--       regardless of order is a ranking change, not a defect fix — it
--       belongs behind a flag, not in the classic path.
--    3. `search_sessions` (/api/search) compares the RAW query (`ilike`), so
--       a copied exact title already matched there; untouched.
--    4. Partner names and notes have the same asymmetry ("D'Souza" typed
--       with its apostrophe). Not reported, and not in the owner's suites;
--       left exactly as they were.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 0. What was live before anything changes ──────────────────────────────
create temp table m234_untouched as
select x.sig, p.prosrc src
  from (values
    ('public.search_sessions(text,text,text,integer,boolean,integer,text[])'),
    ('public.recommend_learning_feed_explore(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_explore_pre230(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_explore_classic(text,text,text,integer,integer)'),
    ('public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_hyper(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_strict(text,text,text,integer,integer,boolean,boolean)'),
    ('public.recommend_learning_feed_pre231(text,text,text,integer,integer)'),
    ('public.learning_text_normalized(text)'),
    ('public.learning_text_tokens(text)'),
    ('public.learning_text_canonicalized(text)'),
    ('public.hyper_text_normalized(text)')
  ) as x(sig)
  join pg_proc p on p.oid = x.sig::regprocedure;

create temp table m234_base_before as
select p.prosrc src from pg_proc p where p.oid = 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure;

-- ── 1. A text as its words, one space apart ───────────────────────────────
-- Everything outside [a-z0-9+#.] separates words — the dash, the colon, the
-- comma, the apostrophe, the bracket, the hyphen and every run of spaces —
-- so "Structure — Free", "structure - free" and "structure  free" read the
-- same. `+ # .` stay word characters (C++, C#, Node.js), as in 077 and 230.
create or replace function public.learning_text_wordline(p_text text)
returns text
language sql immutable parallel safe as $$
  select trim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9+#.]+', ' ', 'g'))
$$;
comment on function public.learning_text_wordline(text) is
  '234: a text as its words, one space apart (separators: anything outside [a-z0-9+#.]). '
  'What recommend_learning_feed compares titles with, so punctuation in a title cannot hide it.';

-- ── 2. The base as it was, kept as an internal REFERENCE ──────────────────
-- Not called by anything in the product: §5 and exactTitleSearch234.test.ts
-- compare the edited base with it row by row, rather than arguing it.
do $$
declare v_def text;
begin
  v_def := pg_get_functiondef('public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure);
  v_def := replace(v_def, 'FUNCTION public.recommend_learning_feed(', 'FUNCTION public.recommend_learning_feed_pre234(');
  if position('recommend_learning_feed_pre234(' in v_def) = 0 then
    raise exception '234: could not rename the reference clone of recommend_learning_feed';
  end if;
  execute v_def;
end $$;

-- ── 3. The edit: nine anchors, each occurring exactly once ────────────────
do $$
declare
  v_sig constant regprocedure := 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure;
  v_src text;
  v_def text;
  v_want text;
  v_n int;
  e record;
begin
  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_def := pg_get_functiondef(v_sig);
  v_want := v_src;
  for e in
    select x.ord, x.a, x.b from (values
      -- (1) the query as its words, beside `q` (which the fingerprint needs untouched)
      (1, $a$public.learning_text_tokens(p_query) as q_tokens,$a$,
          $b$public.learning_text_tokens(p_query) as q_tokens,
         -- 234: the query as its words, one space apart.
         public.learning_text_wordline(public.learning_text_normalized(p_query)) as qw,$b$),
      -- (2)-(5) a class: title score, description score, title reason, filter
      (2, $a$case when c.q<>'' and lower(s.title) like '%'||c.q||'%' then 60 else 0 end$a$,
          $b$case when c.q<>'' and (lower(s.title) like '%'||c.q||'%' or (c.qw<>'' and ' '||public.learning_text_wordline(s.title)||' ' like '% '||c.qw||'%')) then 60 else 0 end$b$),
      (3, $a$case when c.q<>'' and lower(coalesce(s.description,'')) like '%'||c.q||'%' then 25 else 0 end$a$,
          $b$case when c.q<>'' and (lower(coalesce(s.description,'')) like '%'||c.q||'%' or (c.qw<>'' and ' '||public.learning_text_wordline(s.description)||' ' like '% '||c.qw||'%')) then 25 else 0 end$b$),
      (4, $a$case when c.q<>'' and lower(s.title) like '%'||c.q||'%' then 'matches your words in the title' end$a$,
          $b$case when c.q<>'' and (lower(s.title) like '%'||c.q||'%' or (c.qw<>'' and ' '||public.learning_text_wordline(s.title)||' ' like '% '||c.qw||'%')) then 'matches your words in the title' end$b$),
      (5, $a$and (c.q='' or lower(s.title||' '||coalesce(s.description,'')) like '%'||c.q||'%'$a$,
          $b$and (c.q='' or lower(s.title||' '||coalesce(s.description,'')) like '%'||c.q||'%'
      -- 234: the same words with any punctuation or spacing between them —
      --      "structure — free" is what is copied, "structure free" or
      --      "structure - free" what is typed. Word-start anchored, so a
      --      one-word query matches only what the line above already does.
      or (c.qw<>'' and ' '||public.learning_text_wordline(s.title||' '||coalesce(s.description,''))||' ' like '% '||c.qw||'%')$b$),
      -- (6)-(9) a pool: the same four places
      (6, $a$case when c.q<>'' and lower(cg.title) like '%'||c.q||'%' then 55 else 0 end$a$,
          $b$case when c.q<>'' and (lower(cg.title) like '%'||c.q||'%' or (c.qw<>'' and ' '||public.learning_text_wordline(cg.title)||' ' like '% '||c.qw||'%')) then 55 else 0 end$b$),
      (7, $a$case when c.q<>'' and lower(coalesce(cg.description,'')) like '%'||c.q||'%' then 20 else 0 end$a$,
          $b$case when c.q<>'' and (lower(coalesce(cg.description,'')) like '%'||c.q||'%' or (c.qw<>'' and ' '||public.learning_text_wordline(cg.description)||' ' like '% '||c.qw||'%')) then 20 else 0 end$b$),
      (8, $a$case when c.q<>'' and lower(cg.title) like '%'||c.q||'%' then 'matches your search words' end$a$,
          $b$case when c.q<>'' and (lower(cg.title) like '%'||c.q||'%' or (c.qw<>'' and ' '||public.learning_text_wordline(cg.title)||' ' like '% '||c.qw||'%')) then 'matches your search words' end$b$),
      (9, $a$and (c.q='' or lower(cg.title||' '||coalesce(cg.description,'')) like '%'||c.q||'%'$a$,
          $b$and (c.q='' or lower(cg.title||' '||coalesce(cg.description,'')) like '%'||c.q||'%'
      -- 234: as for classes.
      or (c.qw<>'' and ' '||public.learning_text_wordline(cg.title||' '||coalesce(cg.description,''))||' ' like '% '||c.qw||'%')$b$)
    ) as x(ord, a, b)
    order by x.ord
  loop
    v_n := (length(v_want) - length(replace(v_want, e.a, ''))) / length(e.a);
    if v_n <> 1 then
      raise exception '234: anchor (%) occurs % times in recommend_learning_feed, not once', e.ord, v_n;
    end if;
    v_want := replace(v_want, e.a, e.b);
    v_def := replace(v_def, e.a, e.b);
  end loop;
  execute v_def;
  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_want then
    raise exception '234: recommend_learning_feed is not exactly the previous body plus the nine edits';
  end if;
end $$;

-- ── 4. Grants: the helper and the reference are internal ──────────────────
-- `create or replace` kept recommend_learning_feed's own grants (114: anon,
-- authenticated). `revoke … from public` alone does not remove Supabase's
-- default grants to anon/authenticated (225), so each role is named. Both
-- are reached only inside the security-definer base, as its owner.
revoke all on function public.learning_text_wordline(text) from public, anon, authenticated;
revoke all on function public.recommend_learning_feed_pre234(text, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.learning_text_wordline(text) to service_role;
grant execute on function public.recommend_learning_feed_pre234(text, text, text, integer, integer) to service_role;

-- ── 5. In-chain assertions: applying proves nothing about a body ──────────
do $$
declare
  r record;
  v_src text;
  v_q text;
  v_found boolean;
  v_off int;
  v_total bigint;
  v_checked int := 0;
begin
  -- (a) Every function 234 does not mean to touch is byte-identical.
  for r in select * from m234_untouched loop
    select p.prosrc into v_src from pg_proc p where p.oid = r.sig::regprocedure;
    if v_src is distinct from r.src then
      raise exception '234: % changed, and it must not', r.sig;
    end if;
  end loop;
  select p.prosrc into v_src from pg_proc p where p.oid = 'public.recommend_learning_feed_pre234(text,text,text,integer,integer)'::regprocedure;
  if v_src is distinct from (select b.src from m234_base_before b) then
    raise exception '234: the reference clone differs from the definition that was live';
  end if;

  -- (b) The helper says what it does — including the D18 title itself.
  if public.learning_text_wordline('BPSC Mains answer structure — free walkthrough') is distinct from 'bpsc mains answer structure free walkthrough'
     or public.learning_text_wordline(public.learning_text_normalized('BPSC Mains answer structure — free walkthrough')) is distinct from 'bpsc mains answer structure free walkthrough'
     or public.learning_text_wordline(public.learning_text_normalized('bpsc mains answer structure - free walkthrough')) is distinct from 'bpsc mains answer structure free walkthrough'
     or public.learning_text_wordline('C++ & DSA: Node.js (Hindi)') is distinct from 'c++ dsa node.js hindi'
     or public.learning_text_wordline(' - ') <> '' or public.learning_text_wordline(null) <> '' or public.learning_text_wordline('—') <> '' then
    raise exception '234: learning_text_wordline is wrong';
  end if;

  -- (c) NOTHING ELSE MOVES. One-word and empty queries — the golden's own —
  --     return exactly the pre-234 rows over this database's data: same ids,
  --     same order, same scores, same reasons, same totals.
  for r in
    select w.q, f.v, f.l
      from (values (''), ('bpsc'), ('polity'), ('history'), ('ssc'), ('interview'), ('sql'), ('anita'), ('geography'),
                   ('python'), ('zzzxxqqq123'), ('-'), ('c++')) as w(q)
      cross join (values (null::text, null::text), ('bpsc', null), (null, 'hi'), ('bpsc', 'en')) as f(v, l)
  loop
    if exists (
      with a as (select o.*, o.n k from public.recommend_learning_feed_pre234(r.q, r.v, r.l, 30, 0)
                   with ordinality as o(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n)),
           b as (select x.*, x.n k from public.recommend_learning_feed(r.q, r.v, r.l, 30, 0)
                   with ordinality as x(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n))
      select 1 from a full join b on b.k = a.k
       where a.k is null or b.k is null or a.kind is distinct from b.kind or a.entity_id is distinct from b.entity_id
          or a.score is distinct from b.score or a.rank_reasons is distinct from b.rank_reasons or a.total_count is distinct from b.total_count) then
      raise exception '234: the query "%" (track %, language %) no longer returns the pre-234 rows', r.q, r.v, r.l;
    end if;
  end loop;

  -- (d) THE RULE ITSELF, over this database's data: every class and pool the
  --     feed lists is found by its own exact title (paged to the end, so a
  --     short title shared by many is still reached). A title with no words
  --     in [a-z0-9+#.] — Devanagari only — is skipped: S6 #72, not built.
  for r in
    select 'session' kind, s.id::text eid, s.title from public.sessions s
      join public.verticals v on v.key = s.vertical_key and v.enabled
      join public.profiles p on p.id = s.mentor_id
     where ((s.status in ('scheduled', 'confirmed') and s.scheduled_at > now()) or s.status in ('live', 'completed'))
       and s.visibility = 'public' and public.learning_text_wordline(public.learning_text_normalized(s.title)) <> ''
    union all
    select 'campaign', cg.id::text, cg.title from public.campaigns cg
      join public.verticals v on v.key = cg.vertical_key and v.enabled
     where ((cg.status in ('gathering_learners', 'open_to_mentors', 'mentor_accepted') and cg.expires_at > now()) or cg.status = 'expired')
       and cg.visibility = 'public' and public.learning_text_wordline(public.learning_text_normalized(cg.title)) <> ''
    order by 1, 2
    limit 400
  loop
    v_found := false;
    v_off := 0;
    v_total := 1;
    while not v_found and v_off < v_total and v_off < 3000 loop
      select coalesce(max(f.total_count), 0), coalesce(bool_or(f.kind = r.kind and f.entity_id = r.eid), false)
        into v_total, v_found
        from public.recommend_learning_feed(r.title, null, null, 30, v_off) f;
      v_off := v_off + 30;
    end loop;
    if not v_found then
      raise exception '234: the % "%" (%) is not found by its own exact title', r.kind, r.title, r.eid;
    end if;
    v_checked := v_checked + 1;
  end loop;
  raise notice '234: % listed class(es) and pool(s) found by their own exact title', v_checked;

  -- (e) Callable with no session — the anonymous search path 114 granted.
  perform * from public.recommend_learning_feed('BPSC Mains answer structure — free walkthrough', null, null, 5, 0);
  perform * from public.recommend_learning_feed_explore('BPSC Mains answer structure — free walkthrough', null, null, 5, 0, false, false);
  perform * from public.recommend_learning_feed_explore_classic('BPSC Mains answer structure — free walkthrough', null, null, 5, 0);
exception when others then
  raise exception '234 in-chain check failed: % (%)', sqlerrm, sqlstate;
end $$;

drop table m234_untouched;
drop table m234_base_before;
