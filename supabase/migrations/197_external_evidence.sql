-- ═══════════════════════════════════════════════════════════════════════
--  197 — EVIDENCE-BACKED EXTERNAL RESULTS: THE SEAM, NOT THE CRAWLER
-- ═══════════════════════════════════════════════════════════════════════
--
--  Search should resolve a human need against LearnRelay first and, where
--  permitted, against public evidence elsewhere. This migration builds the
--  half that can be built safely today: a place to hold evidence, a
--  query-scoped way to read it, and the guarantees that make it a SEARCH
--  INDEX rather than a file on a person.
--
--  ⚠️  DELIBERATELY NOT A CRAWLER. No network access, no scraping, no
--      automated ingestion. Rows arrive by an admin RPC with a source URL,
--      which means every claim in here is attributable to a human decision
--      and a public document. `enableDeepFind` — the flag over wider
--      query-driven lookup — stays off and unconnected.
--
--  ⚠️  THE SHAPE ENFORCES THE PRIVACY POSTURE RATHER THAN DOCUMENTING IT.
--
--      There is no column for a phone number, an email address, a postal
--      address, a private social handle, a psychological or sensitive
--      inference, or a score. Not "we agreed not to populate them" —
--      there is nowhere to put them. A later migration that adds one has
--      to argue for it in review, which is the point.
--
--      What a row CAN say is: this named public entity, this claim, this
--      public URL it came from, what kind of source that is, when it was
--      observed, and how confident we are. Every one of those is needed to
--      show a result honestly and to let somebody check it themselves.
--
--  ⚠️  AN EXTERNAL RESULT IS NEVER A MEMBER, AND `claimed_by` IS HOW THAT
--      ENDS. Until a real person claims their own entity and verifies it,
--      the UI says "external public result" and offers no membership
--      affordances. Claiming is consent, and it is the only route from
--      this table into the identity model — nothing here ever creates a
--      `profiles` row.

create table if not exists public.external_entities (
  id           uuid primary key default gen_random_uuid(),

  /**
   * The display name as it appears in the public source. Not normalised,
   * not de-duplicated across sources by us: two sources disagreeing about
   * a name is information, and silently merging them is how the wrong
   * person gets recommended.
   */
  display_name text not null check (length(trim(display_name)) between 2 and 160),

  kind         text not null check (kind in ('person', 'organisation', 'community')),

  /** A public role/affiliation line, as published. Optional. */
  headline     text check (headline is null or length(headline) <= 200),

  /**
   * ⚠️  NULL UNTIL THE PERSON THEMSELVES CLAIMS IT.
   *
   *     Set only by `claim_external_entity`, which requires the claimant's
   *     own session. An admin cannot claim an entity on somebody's behalf:
   *     that would manufacture consent, which is worse than having none.
   */
  claimed_by   uuid references public.profiles(id) on delete set null,
  claimed_at   timestamptz,

  /** Withdrawn on request, without deleting the audit trail. */
  withdrawn_at timestamptz,
  withdraw_reason text,

  created_at   timestamptz not null default now(),
  created_by   uuid references public.profiles(id),

  constraint external_entities_claim_pair
    check ((claimed_by is null) = (claimed_at is null)),
  constraint external_entities_withdraw_pair
    check ((withdrawn_at is null) = (withdraw_reason is null))
);

create index if not exists external_entities_kind_idx
  on public.external_entities (kind) where withdrawn_at is null;

/**
 * One observed, sourced claim. A row is only ever as good as its URL, so
 * the URL is `not null`: an unsourced claim about a real person is a rumour
 * and must not be storable here.
 */
create table if not exists public.external_evidence (
  id          uuid primary key default gen_random_uuid(),
  entity_id   uuid not null references public.external_entities(id) on delete cascade,

  /** What this source says they work on. Free text, short, public. */
  claim       text not null check (length(trim(claim)) between 2 and 300),

  /** Where anybody can go and check it. */
  source_url  text not null check (source_url ~ '^https://'),

  source_type text not null check (source_type in (
    'paper', 'institutional_page', 'talk', 'public_profile',
    'article', 'repository', 'community_post', 'dataset'
  )),

  /** When the source was observed to say this. Staleness is shown, not hidden. */
  observed_at date not null,

  /**
   * 0–100. Shown as a word, never as a precise-looking number, and never
   * presented as a fact about the person — it is our confidence in a
   * match, which is a statement about us.
   */
  confidence  smallint not null check (confidence between 0 and 100),

  created_at  timestamptz not null default now()
);

create index if not exists external_evidence_entity_idx
  on public.external_evidence (entity_id);

-- ── RLS: default deny, then one narrow read ──────────────────────────────

alter table public.external_entities enable row level security;
alter table public.external_evidence enable row level security;

/*
 * ⚠️  NO SELECT POLICY, AND NO INSERT/UPDATE/DELETE POLICY EITHER.
 *
 *     Reading goes through `search_external_entities` below, which is
 *     security definer and query-scoped. A table-level select policy
 *     would let anybody enumerate the whole index — which is the
 *     difference between "search finds a relevant person" and "here is
 *     our list of people", and the second one is the thing this design
 *     exists to avoid. RLS grants whole rows and cannot express "only the
 *     rows matching this query".
 *
 *     Writes are RPC-only for the reason 184 records: a `.update()`
 *     against a table with no UPDATE policy does not error, it matches
 *     zero rows and returns success.
 */

-- ── The query-scoped read ────────────────────────────────────────────────

/**
 * ⚠️  A MINIMUM QUERY LENGTH, AND IT IS A PRIVACY CONTROL NOT A UX ONE.
 *
 *     A one-character query would return everything, turning a search
 *     endpoint into a directory dump. Three characters with a non-empty
 *     trimmed term is the floor.
 */
create or replace function public.search_external_entities(
  p_query text,
  p_limit int default 10
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_term  text := lower(trim(coalesce(p_query, '')));
  v_limit int  := least(greatest(coalesce(p_limit, 10), 1), 25);
  v_out   json;
begin
  -- Signed in only. An anonymous visitor gets LearnRelay's own results.
  if auth.uid() is null then
    return json_build_object('query', v_term, 'results', '[]'::json);
  end if;

  if length(v_term) < 3 then
    return json_build_object('query', v_term, 'results', '[]'::json);
  end if;

  select coalesce(json_agg(row_to_json(r) order by r.best_confidence desc), '[]'::json)
    into v_out
  from (
    select
      e.id,
      e.display_name,
      e.kind,
      e.headline,
      e.claimed_by is not null as claimed,
      max(v.confidence)        as best_confidence,
      /*
       * The evidence travels WITH the result. A card that asserts a match
       * without showing what it is based on is an unfalsifiable claim
       * about a real person; "why matched" is the whole difference.
       */
      json_agg(json_build_object(
        'claim',      v.claim,
        'sourceUrl',  v.source_url,
        'sourceType', v.source_type,
        'observedAt', v.observed_at,
        'confidence', v.confidence
      ) order by v.confidence desc) as evidence
    from public.external_entities e
    join public.external_evidence v on v.entity_id = e.id
    where e.withdrawn_at is null
      and (
        lower(e.display_name) like '%' || v_term || '%'
        or lower(coalesce(e.headline, '')) like '%' || v_term || '%'
        or lower(v.claim) like '%' || v_term || '%'
      )
    group by e.id, e.display_name, e.kind, e.headline, e.claimed_by
    limit v_limit
  ) r;

  return json_build_object('query', v_term, 'results', v_out);
end;
$$;

grant execute on function public.search_external_entities(text, int) to authenticated;

-- ── Claiming: the only route to consent ──────────────────────────────────

/**
 * A person claims their OWN entity. There is no admin override, by design:
 * see the column comment above.
 */
create or replace function public.claim_external_entity(p_entity_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.external_entities%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_row from public.external_entities where id = p_entity_id;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if v_row.withdrawn_at is not null then
    raise exception 'CONFLICT: this entity has been withdrawn';
  end if;
  if v_row.claimed_by is not null then
    -- Idempotent for the same person, refused for anybody else.
    if v_row.claimed_by = v_uid then
      return json_build_object('entityId', p_entity_id, 'claimed', true);
    end if;
    raise exception 'CONFLICT: already claimed';
  end if;

  update public.external_entities
     set claimed_by = v_uid, claimed_at = now()
   where id = p_entity_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'learner', 'external_entity.claimed', 'external_entity',
     p_entity_id::text, json_build_object('displayName', v_row.display_name));

  return json_build_object('entityId', p_entity_id, 'claimed', true);
end;
$$;

grant execute on function public.claim_external_entity(uuid) to authenticated;

/**
 * Withdrawal on request. Available to staff with the `safety` scope — the
 * same people who handle media moderation (023) — because a removal
 * request arrives from outside the product and needs acting on quickly.
 */
create or replace function public.withdraw_external_entity(
  p_entity_id uuid,
  p_reason    text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if not public.has_scope('safety') then
    raise exception 'FORBIDDEN';
  end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then
    raise exception 'VALIDATION_FAILED: a reason is required';
  end if;

  update public.external_entities
     set withdrawn_at = now(), withdraw_reason = trim(p_reason)
   where id = p_entity_id and withdrawn_at is null;

  if not found then
    raise exception 'NOT_FOUND';
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'admin', 'external_entity.withdrawn', 'external_entity',
     p_entity_id::text, json_build_object('reason', trim(p_reason)));

  return json_build_object('entityId', p_entity_id, 'withdrawn', true);
end;
$$;

grant execute on function public.withdraw_external_entity(uuid, text) to authenticated;

comment on table public.external_entities is
  'Public entities discovered outside LearnRelay. Never a member until claimed_by is set by the person themselves. No column exists for contact details or sensitive inference, by design.';
comment on table public.external_evidence is
  'One sourced, dated, public claim per row. source_url is mandatory: an unsourced claim about a real person is a rumour.';
