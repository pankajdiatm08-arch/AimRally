-- ═══════════════════════════════════════════════════════════════════════
--  111 — DOMAIN SYNONYM THESAURUS + TYPO-TOLERANT POOL MATCHING
--
--  110's pool matching only ever found people who typed almost the exact
--  same words. Two learners searching "CV review" and "resume feedback"
--  never matched, even though they want the same thing — the fix is a
--  small, admin-curated term -> canonical table applied BEFORE
--  tokenisation, so `learning_text_tokens` (077) is the single choke
--  point every caller already goes through: `record_learning_search_signal`,
--  `recommend_learning_feed` and `check_pool_matches` (via `topic_tokens`)
--  all benefit without themselves changing.
--
--  ⚠️  PHRASE-LEVEL, NOT TOKEN-LEVEL. "interview prep" -> "mock interview"
--      cannot be a per-word lookup — it has to rewrite the normalised
--      string before it is split into tokens. Longest phrase first, so
--      "sample papers" does not get shadowed by a shorter overlapping
--      entry.
--
--  ⚠️  A CURATED TABLE, NOT A GUESSED EMBEDDING. Same instinct 098 already
--      applied to `learning_domain_terms`: this product's vocabulary is a
--      bounded domain (exam names, skill terms), so an admin-editable list
--      beats an opaque model for something this small and this easy to
--      get demonstrably right or wrong.
--
--  ⚠️  TRIGRAM TYPO TOLERANCE STAYS SCOPED TO POOL MATCHING ONLY, not the
--      general discovery feed. A missed synonym in the browse feed just
--      costs one row of relevance; a missed typo in pool matching costs a
--      learner a group they will never know they were one keystroke away
--      from. `pg_trgm` has been enabled since 001 and unused until now —
--      032's own comment already flagged trigram similarity as "better,
--      but needs pg_trgm" and stuck with cheap overlap instead because the
--      product didn't need it yet. It does now, for this one predicate.
-- ═══════════════════════════════════════════════════════════════════════

create extension if not exists pg_trgm;

create table public.search_synonyms (
  id          uuid primary key default gen_random_uuid(),
  -- lower-case, space-separated words only — enforced so the term can be
  -- safely dropped into a regex word-boundary match without ever being
  -- interpreted as regex syntax.
  term        text not null unique check (term ~ '^[a-z0-9]+( [a-z0-9]+)*$' and length(term) <= 40),
  canonical   text not null check (canonical ~ '^[a-z0-9]+( [a-z0-9]+)*$' and length(canonical) <= 40),
  constraint search_synonyms_not_self check (term <> canonical),
  updated_by  uuid references public.profiles(id),
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now()
);

alter table public.search_synonyms enable row level security;
-- Publicly readable, same reasoning as `pool_request_settings` (110): the
-- search UI or a future admin screen may want to explain a match, and
-- there is nothing sensitive in a term list. Writes only via the audited
-- RPC below.
create policy search_synonyms_read on public.search_synonyms for select using (true);
create policy search_synonyms_no_direct_insert on public.search_synonyms for insert with check (false);
create policy search_synonyms_no_direct_update on public.search_synonyms for update using (false);
create policy search_synonyms_no_direct_delete on public.search_synonyms for delete using (false);

/** Applies every curated phrase substitution, longest phrase first, before tokenisation. */
create or replace function public.learning_text_canonicalized(p_text text)
returns text
language plpgsql stable as $$
declare
  v_text text := public.learning_text_normalized(p_text);
  v_syn record;
begin
  for v_syn in select term, canonical from public.search_synonyms order by length(term) desc loop
    v_text := regexp_replace(v_text, '\y' || v_syn.term || '\y', v_syn.canonical, 'gi');
  end loop;
  return v_text;
end;
$$;

-- Superseding 077's version: now routes through the synonym table first.
-- Volatility drops from `immutable` to `stable` because the result now
-- depends on table contents, not just the input text — it was never used
-- in an index expression or generated column, so this is safe. Every
-- existing caller (`record_learning_search_signal`, `recommend_learning_feed`,
-- 093's hyper-personal variant) takes this improvement automatically.
create or replace function public.learning_text_tokens(p_text text)
returns text[] language sql stable as $$
  select coalesce(array(
    select distinct token from unnest(regexp_split_to_array(public.learning_text_canonicalized(p_text),'\s+')) token
     where length(token)>=2 and token not in ('the','and','for','with','from','this','that','want','need','learn','class','course')
     order by token
     limit 24
  ),'{}'::text[]);
$$;

create or replace function public.admin_upsert_search_synonym(p_term text, p_canonical text, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_term text; v_canonical text;
begin
  perform public.require_scope('platform');
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  v_term := lower(trim(p_term));
  v_canonical := lower(trim(p_canonical));
  if v_term !~ '^[a-z0-9]+( [a-z0-9]+)*$' or length(v_term) > 40
     or v_canonical !~ '^[a-z0-9]+( [a-z0-9]+)*$' or length(v_canonical) > 40
     or v_term = v_canonical then
    raise exception 'VALIDATION_FAILED';
  end if;

  insert into public.search_synonyms (term, canonical, updated_by, updated_at)
  values (v_term, v_canonical, auth.uid(), now())
  on conflict (term) do update set canonical = excluded.canonical, updated_by = excluded.updated_by, updated_at = now();

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (auth.uid(), 'admin', 'search_synonym.upserted', 'search_synonym', v_term, p_reason,
          jsonb_build_object('term', v_term, 'canonical', v_canonical));
end;
$$;
revoke all on function public.admin_upsert_search_synonym(text,text,text) from public,anon,authenticated;
grant execute on function public.admin_upsert_search_synonym(text,text,text) to authenticated;

create or replace function public.admin_delete_search_synonym(p_term text, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_term text;
begin
  perform public.require_scope('platform');
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;
  v_term := lower(trim(p_term));
  delete from public.search_synonyms where term = v_term;
  if not found then raise exception 'NOT_FOUND'; end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason)
  values (auth.uid(), 'admin', 'search_synonym.deleted', 'search_synonym', v_term, p_reason);
end;
$$;
revoke all on function public.admin_delete_search_synonym(text,text) from public,anon,authenticated;
grant execute on function public.admin_delete_search_synonym(text,text) to authenticated;

-- ── Typo-tolerant pool matching ─────────────────────────────────────────
create index idx_search_signals_trgm on public.learner_search_signals
  using gin (query_normalized gin_trgm_ops);

-- Superseding 110's version: adds a trigram-similarity fallback so
-- "GATE CSE" and "GATE CS" match even with no shared token and no shared
-- fingerprint. 0.5 is a deliberately conservative threshold — high enough
-- that two short, mostly-different queries don't coincidentally clear it.
create or replace function public.check_pool_matches(p_signal_id uuid)
returns table(anchor_signal_id uuid, anchor_user_id uuid)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sig public.learner_search_signals;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select * into v_sig from public.learner_search_signals where id = p_signal_id and user_id = v_uid;
  if v_sig.id is null then raise exception 'NOT_FOUND'; end if;
  if not (v_sig.is_pool_request and v_sig.pool_status = 'open'
          and v_sig.pool_expires_at is not null and v_sig.pool_expires_at > now()) then
    raise exception 'VALIDATION_FAILED: hold this search first before checking for matches';
  end if;

  return query
  with inserted as (
    insert into public.pool_match_participants (anchor_signal_id, participant_user_id)
    select s.id, v_uid
      from public.learner_search_signals s
     where s.is_pool_request
       and s.pool_status = 'open'
       and s.user_id <> v_uid
       and s.pool_expires_at > now()
       and coalesce(s.vertical_key,'') = coalesce(v_sig.vertical_key,'')
       and (
         s.query_fingerprint = v_sig.query_fingerprint
         or s.topic_tokens && v_sig.topic_tokens
         or similarity(s.query_normalized, v_sig.query_normalized) > 0.5
       )
    on conflict (anchor_signal_id, participant_user_id) do nothing
    returning anchor_signal_id
  )
  select i.anchor_signal_id, s.user_id
    from inserted i
    join public.learner_search_signals s on s.id = i.anchor_signal_id;
end;
$$;

-- `pool_group_size` (110) mirrors the same predicate for the count itself,
-- so the two never drift into disagreeing about who is "in the group".
create or replace function public.pool_group_size(p_signal_id uuid)
returns bigint
language sql stable security definer set search_path = public as $$
  select count(*) from public.learner_search_signals o, public.learner_search_signals s
   where s.id = p_signal_id
     and o.is_pool_request and o.pool_status = 'open' and o.user_id <> s.user_id
     and o.pool_expires_at > now()
     and coalesce(o.vertical_key,'') = coalesce(s.vertical_key,'')
     and (
       o.query_fingerprint = s.query_fingerprint
       or o.topic_tokens && s.topic_tokens
       or similarity(o.query_normalized, s.query_normalized) > 0.5
     );
$$;

-- ── Starter set. An admin can add to this via admin_upsert_search_synonym;
-- these are just the terms already implied by conversations with the
-- product's own India-first exam-prep and early-career vocabulary. ─────
insert into public.search_synonyms (term, canonical) values
 ('cv', 'resume'),
 ('biodata', 'resume'),
 ('interview prep', 'mock interview'),
 ('interview preparation', 'mock interview'),
 ('sample papers', 'previous year papers'),
 ('pyq', 'previous year papers'),
 ('pyqs', 'previous year papers'),
 ('gs', 'general studies'),
 ('sop', 'statement of purpose'),
 ('ppt', 'presentation')
on conflict (term) do nothing;
