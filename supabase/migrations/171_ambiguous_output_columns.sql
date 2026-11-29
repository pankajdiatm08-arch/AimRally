-- ═══════════════════════════════════════════════════════════════════════
--  TWO MORE `returns table` OUTPUT NAMES SHADOWING REAL COLUMNS
-- ═══════════════════════════════════════════════════════════════════════
--  Third and fourth of the same class, after 164 (non-recursive CTE) and
--  170 (`list_questions.id`). In plpgsql, every name in `returns table (…)`
--  is a VARIABLE in the function body, so an unqualified reference to a
--  column of the same name is ambiguous and Postgres refuses to run the
--  statement:
--
--      ERROR:  column reference "<name>" is ambiguous
--      DETAIL: It could refer to either a PL/pgSQL variable or a table column.
--
--  ⚠️  1. `recommend_learning_feed_explore` (117) — `/search` THREW FOR
--         EVERY SIGNED-IN LEARNER.
--
--      Its `positioned` CTE projected nine columns unqualified —
--      `kind, entity_id, title, subtitle, href, score, rank_reasons,
--      metadata` — and all nine are output names. Postgres reports the
--      first: `column reference "kind" is ambiguous`.
--
--      `/search` renders through this function whenever
--      `enableSmartRecommendations` is on, so the page rendered its shell,
--      threw during server render, and the message surfaced as a client
--      pageerror. HTTP 200 the whole time, which is why nothing watching
--      status codes noticed.
--
--      ⚠️  IT IS BEHIND AN `auth.uid()` BRANCH, AND THAT IS WHY THE FUNCTION
--          SWEEP COULD NOT SEE IT. With no session, `v_uid` is null, so
--          `v_domain` stays null and the function early-returns through the
--          base feed — the broken statement is never reached, so plpgsql
--          never compiles it. `npm run test:bridge` runs unauthenticated.
--          It was found by `scripts/monkey.mjs` walking the app AS a
--          persona.
--
--  ⚠️  2. `claim_integration_events` (060) — INSTITUTION WEBHOOK DELIVERY
--         COULD NEVER RUN.
--
--      `set status = 'processing', attempts = attempts + 1` — the
--      right-hand `attempts` is unqualified and `attempts int` is an output
--      name. This is the function the connector outbox worker calls to
--      claim a batch, so every signed-webhook delivery to an institution
--      failed at the first statement.
--
--      This one the sweep DID find, the moment `42702` was added to its
--      STRUCTURAL set — see the note in `functions.test.ts`. The set had
--      `ambiguous_parameter` and `ambiguous_function` and not
--      `ambiguous_column`, which is the code this entire class raises. A
--      sweep built to answer "can this function actually run" was blind to
--      the most common reason one cannot.
--
--  Neither body changes behaviour. Only the qualification changes.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.recommend_learning_feed_explore(
  p_query text default null,
  p_vertical text default null,
  p_language text default null,
  p_limit integer default 12,
  p_offset integer default 0,
  p_use_tone boolean default false,
  p_use_behavior boolean default false
)
returns table(kind text,entity_id text,title text,subtitle text,href text,score numeric,rank_reasons text[],metadata jsonb,total_count bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_domain text;
  v_explore_ok boolean := true;
  v_pct int;
  v_hyper_on boolean;
  v_lim int := greatest(1, least(coalesce(p_limit, 12), 30));
  v_off int := greatest(0, coalesce(p_offset, 0));
  v_pool_size int;
begin
  v_hyper_on := coalesce(
    (select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableHyperPersonalRecommendations'),
    false
  );

  if v_uid is not null then
    select c.domain_key into v_domain from public.strict_learning_context_for_user(v_uid) c limit 1;
    select coalesce(rp.explore_outside_focus, true) into v_explore_ok
      from public.recommendation_preferences rp where rp.user_id = v_uid;
  end if;

  select s.exploration_pct into v_pct from public.search_exploration_settings s where s.id = 1;
  v_pct := coalesce(v_pct, 20);

  if v_domain is null or v_explore_ok is false or v_pct <= 0 or v_pct >= 100 then
    if v_hyper_on then
      return query select * from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, v_lim, v_off, p_use_tone, p_use_behavior);
    else
      return query select * from public.recommend_learning_feed(p_query, p_vertical, p_language, v_lim, v_off);
    end if;
    return;
  end if;

  v_pool_size := least(120, v_lim * 4);

  return query
  with pool as (
    select * from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, v_pool_size, 0, p_use_tone, p_use_behavior) where v_hyper_on
    union all
    select * from public.recommend_learning_feed(p_query, p_vertical, p_language, v_pool_size, 0) where not v_hyper_on
  ),
  classified as (
    select p.*, d.domain_key candidate_domain
    from pool p
    left join lateral public.learning_domain_from_text(
      coalesce(p.metadata->>'verticalKey','')||' '||coalesce(p.metadata->>'domain','')||' '||coalesce(p.metadata->>'query','')||' '||p.title||' '||p.subtitle
    ) d on true
  ),
  in_domain as (
    select c.*, row_number() over (order by c.score desc, c.title, c.entity_id) as rnk
    from classified c where c.candidate_domain = v_domain
  ),
  out_domain as (
    select c.*, row_number() over (order by c.score desc, c.title, c.entity_id) as rnk
    from classified c where c.candidate_domain is distinct from v_domain
  ),
  positioned as (
    -- ⚠️  THE FIX. Every one of these nine was unqualified, and every one is
    --     also an output name of this function. `i.` and `o.` are the whole
    --     change.
    select i.kind, i.entity_id, i.title, i.subtitle, i.href, i.score, i.rank_reasons, i.metadata,
           (i.rnk::numeric / (100 - v_pct)) as pos
    from in_domain i
    union all
    select o.kind, o.entity_id, o.title, o.subtitle, o.href, o.score, o.rank_reasons, o.metadata,
           (o.rnk::numeric / v_pct) as pos
    from out_domain o
  ),
  total as (
    -- The candidate-pool size, not the base function's true unbounded
    -- total — pagination is approximate under mixing, the same honest
    -- tradeoff 082's diversity interleaving already accepted.
    select count(*) as n from positioned
  )
  select p.kind, p.entity_id, p.title, p.subtitle, p.href, p.score, p.rank_reasons, p.metadata, t.n
  from positioned p cross join total t
  order by p.pos, p.score desc
  limit v_lim offset v_off;
end;
$$;

revoke all on function public.recommend_learning_feed_explore(text,text,text,integer,integer,boolean,boolean) from public;
grant execute on function public.recommend_learning_feed_explore(text,text,text,integer,integer,boolean,boolean) to anon,authenticated;

create or replace function public.claim_integration_events(p_limit int default 25)
returns table (
  event_id uuid, lock_token uuid, integration_id uuid, event_type text,
  entity_type text, entity_id text, payload jsonb, attempts int,
  endpoint_url text, secret_key_ref text
)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with candidates as (
    select o.id
      from public.integration_outbox o
      join public.institution_integrations ii on ii.id = o.integration_id
     where ii.kind = 'signed_webhook'
       and (ii.enabled = true or o.event_type = 'integration.test')
       and (
         (o.status in ('pending','failed') and o.available_at <= now())
         or (o.status = 'processing' and o.locked_at < now() - interval '10 minutes')
       )
     order by o.available_at, o.created_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit,25),100))
  ), claimed as (
    update public.integration_outbox o
       -- ⚠️  THE FIX: `o.attempts`, not `attempts`. Unqualified it collides
       --     with the `attempts int` output name and the statement is
       --     refused, so no batch could ever be claimed.
       set status = 'processing', attempts = o.attempts + 1,
           locked_at = now(), lock_token = gen_random_uuid(), updated_at = now()
      from candidates c
     where o.id = c.id
     returning o.*
  )
  select c.id, c.lock_token, c.integration_id, c.event_type,
         c.entity_type, c.entity_id, c.payload, c.attempts,
         ii.endpoint_url, ii.secret_key_ref
    from claimed c
    join public.institution_integrations ii on ii.id = c.integration_id;
end;
$$;

revoke all on function public.claim_integration_events(int) from public;
grant execute on function public.claim_integration_events(int) to service_role;
