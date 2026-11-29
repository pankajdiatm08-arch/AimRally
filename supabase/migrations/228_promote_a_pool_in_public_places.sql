-- ═══════════════════════════════════════════════════════════════════════
--  228 — PROMOTE: PUBLIC PLACES AN ORGANISER MAY SHARE A POOL
-- ═══════════════════════════════════════════════════════════════════════
--
--  A pool runs only if enough people join, so the organiser's real question
--  is "where do the people who would join this actually gather?". This gives
--  them a short, staff-curated list of PUBLIC places for the pool's track and
--  language, the platform's normal way to join each one, a post to paste in
--  the pool's language, and a private record of where they have asked,
--  joined and posted.
--
--  ── WHAT THIS DELIBERATELY DOES NOT BUILD ─────────────────────────────
--
--  No scraping, no member or contact import, no automatic posting, and no
--  third-party credentials stored anywhere. Every place is a LINK the
--  organiser opens themselves; every post is text they paste themselves.
--  There is no column in this file that could hold a password, a token or
--  somebody else's contact details, and the in-chain checks below assert
--  that shape rather than trusting the comment.
--
--  ── THE FIVE TABLES ───────────────────────────────────────────────────
--
--    promotion_channels           the catalog. Staff-curated; a user
--                                 suggestion lands here PENDING and is
--                                 invisible to every other organiser until
--                                 a person approves it.
--    promotion_my_channels        an organiser's own link-only list.
--                                 Private to them.
--    promotion_campaign_settings  the language a pool is promoted in.
--    promotion_progress           pool x place: discovered / requested /
--                                 joined / posted / declined, one timestamp
--                                 per transition, one row per pair.
--    promotion_visits             (pool, place, visitor or null, when) from
--                                 a `?src=` beacon. No IP, no user agent,
--                                 no contact details.
--
--  ── WHO IS AN ORGANISER ───────────────────────────────────────────────
--
--  The pool's originator, and the accepted Learning Partner once the pool
--  is `mentor_accepted` — the same rule `faq_author_role` (214) uses.
--  Platform staff with the `platform` scope may READ a board; they manage
--  the catalog, never somebody's progress.
--
--  ── WHY `platform` AND NOT `safety` ───────────────────────────────────
--
--  The catalog is curated platform content, like seasonal spotlights and
--  search synonyms, which are `platform` consoles. A suggestion is a public
--  URL and a name, not a stranger's free text about a person, so the 023
--  separation that sends FAQ answers and photographs to `safety` does not
--  apply. One scope, one queue.
--
--  ── ATTRIBUTION WITHOUT TOUCHING THE JOIN FLOW ────────────────────────
--
--  A copied link carries `?src=ch_<id>` (or `my_<id>`). A beacon records a
--  visit. Joins are counted LATER, by reading `campaign_members` against the
--  visits in a read-only function. Not one existing function, table or
--  policy is altered by this migration.
--
--  ── THE FLAG ──────────────────────────────────────────────────────────
--
--  `enablePromoteChannels` ships `rollout='none'` with all three audiences
--  explicitly false (125/178: `enabled` is derived, and NULL inherits the
--  master). Every organiser-facing function below fails closed on it. The
--  staff catalog functions do NOT — see the note on them.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PURE VALIDATORS. `language sql immutable`, so their bodies are resolved
--  at CREATE time and they can sit inside CHECK constraints.
--
--  ⚠️  THE URL PATTERN IS DUPLICATED IN `src/lib/promote/urls.ts` ON
--      PURPOSE, and `promoteChannels.test.ts` runs one table of cases
--      through both. A boundary that accepted what the constraint refuses
--      would surface as a 500 instead of a sentence.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_url_ok(p_url text)
returns boolean
language sql immutable
as $$
  select p_url is not null
     and length(p_url) between 1 and 500
     and p_url ~* '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:[0-9]{1,5})?([/?#][^[:space:]]*)?$';
$$;

comment on function public.promote_url_ok(text) is
  'A complete https address with a dotted hostname, optional port and path, and no userinfo. Mirrored by src/lib/promote/urls.ts.';

create or replace function public.promote_codes_ok(p_codes text[])
returns boolean
language sql immutable
as $$
  select p_codes is not null
     and cardinality(p_codes) <= 12
     and not exists (select 1 from unnest(p_codes) c where c is null or c !~ '^[a-z]{2}$')
     and cardinality(p_codes) = (select count(distinct c) from unnest(p_codes) c);
$$;

comment on function public.promote_codes_ok(text[]) is
  'Distinct ISO 639-1 codes, at most twelve. An empty list means any language.';

create or replace function public.promote_tags_shape_ok(p_tags text[])
returns boolean
language sql immutable
as $$
  select p_tags is not null
     and cardinality(p_tags) <= 12
     and not exists (select 1 from unnest(p_tags) t where t is null or t !~ '^[a-z0-9_]{1,40}$')
     and cardinality(p_tags) = (select count(distinct t) from unnest(p_tags) t);
$$;

comment on function public.promote_tags_shape_ok(text[]) is
  'Shape only. That every tag names a real track is checked by the promote_check_tags trigger, which can read verticals.';

-- plpgsql rather than sql: `jsonb_each` on a non-object raises, and only an
-- explicit IF guarantees it is never reached for one. A CASE in a SQL
-- function can be folded or evaluated in an order nobody chose.
create or replace function public.promote_templates_ok(p_templates jsonb)
returns boolean
language plpgsql immutable
as $$
declare
  v_entry record;
  v_count int := 0;
begin
  if p_templates is null or jsonb_typeof(p_templates) <> 'object' then
    return false;
  end if;
  for v_entry in select e.key, e.value from jsonb_each(p_templates) e loop
    v_count := v_count + 1;
    if v_entry.key !~ '^[a-z]{2}$'
       or jsonb_typeof(v_entry.value) <> 'string'
       or length(btrim(v_entry.value #>> '{}')) not between 1 and 2000 then
      return false;
    end if;
  end loop;
  return v_count <= 12;
end;
$$;

comment on function public.promote_templates_ok(jsonb) is
  'A JSON object of {"<language>": "<post text>"}: two-letter keys, non-empty strings of at most 2000 characters, at most twelve versions.';

-- ═══════════════════════════════════════════════════════════════════════
--  THE CATALOG
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_channels (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (length(btrim(name)) between 3 and 120),
  kind              text not null check (kind in ('reddit','telegram','whatsapp_community','facebook_group',
                                                  'discord','youtube','linkedin','forum','website','other')),
  url               text not null check (public.promote_url_ok(url)),
  vertical_tags     text[] not null check (public.promote_tags_shape_ok(vertical_tags) and cardinality(vertical_tags) >= 1),
  languages         text[] not null default '{}' check (public.promote_codes_ok(languages)),
  join_mode         text not null default 'open' check (join_mode in ('open','request','invite_only')),
  join_instructions text check (join_instructions is null or length(join_instructions) <= 1000),
  posting_notes     text check (posting_notes is null or length(posting_notes) <= 1000),
  post_templates    jsonb not null default '{}'::jsonb check (public.promote_templates_ok(post_templates)),
  -- What the organiser who suggested it said about it. Read by staff only.
  suggestion_note   text check (suggestion_note is null or length(suggestion_note) <= 500),
  -- 'staff' rows are created approved; 'suggestion' rows start pending.
  origin            text not null default 'staff' check (origin in ('staff','suggestion')),
  is_active         boolean not null default true,
  sort_weight       int not null default 100 check (sort_weight between 0 and 1000),
  created_by        uuid references public.profiles(id) on delete set null,
  approved_at       timestamptz,
  approved_by       uuid references public.profiles(id) on delete set null,
  rejected_at       timestamptz,
  rejected_reason   text check (rejected_reason is null or length(btrim(rejected_reason)) between 3 and 300),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  -- One verdict at a time, and a refusal always says why.
  constraint promotion_channels_one_verdict check (approved_at is null or rejected_at is null),
  constraint promotion_channels_rejection_has_reason check ((rejected_at is null) = (rejected_reason is null))
);

comment on table public.promotion_channels is
  'Public places an organiser may share a pool. Visible to organisers only when active, approved and not rejected. Suggestions arrive pending. Holds links, never credentials or member lists.';
comment on column public.promotion_channels.post_templates is
  'One post per language, {"en": "...", "hi": "..."}, with {{title}} {{url}} {{price}} placeholders. Filled in the browser; never posted by the platform.';

-- One live row per address. A rejected suggestion does not block the same
-- address being suggested again later.
create unique index idx_promotion_channels_url
  on public.promotion_channels (lower(url)) where rejected_at is null;
create index idx_promotion_channels_pending
  on public.promotion_channels (created_at) where approved_at is null and rejected_at is null;
create index idx_promotion_channels_created_by
  on public.promotion_channels (created_by, created_at desc);

create trigger trg_touch_promotion_channels before update on public.promotion_channels
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  AN ORGANISER'S OWN CHANNELS — link only, private to them
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_my_channels (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles(id) on delete cascade,
  label         text not null check (length(btrim(label)) between 2 and 120),
  url           text not null check (public.promote_url_ok(url)),
  kind          text not null check (kind in ('reddit','telegram','whatsapp_community','facebook_group',
                                              'discord','youtube','linkedin','forum','website','other')),
  vertical_tags text[] not null default '{}' check (public.promote_tags_shape_ok(vertical_tags)),
  languages     text[] not null default '{}' check (public.promote_codes_ok(languages)),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.promotion_my_channels is
  'An organiser''s own places, as links. Private to the owner: no other organiser and no staff scope can read them.';

create unique index idx_promotion_my_channels_url
  on public.promotion_my_channels (owner_id, lower(url));

create trigger trg_touch_promotion_my_channels before update on public.promotion_my_channels
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  THE LANGUAGE A POOL IS PROMOTED IN
--
--  `campaigns` has no language column and this migration does not add one:
--  the pool table is not this feature's to change. Absent a row here, the
--  language is derived — the class the pool became, then the originator's
--  profile, then English (see `promote_campaign_language`).
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_campaign_settings (
  campaign_id uuid primary key references public.campaigns(id) on delete cascade,
  language    text not null check (language ~ '^[a-z]{2}$'),
  updated_by  uuid references public.profiles(id) on delete set null,
  updated_at  timestamptz not null default now()
);

comment on table public.promotion_campaign_settings is
  'The language a pool is promoted in, chosen by its organiser. Decides which places match and which post version is copied.';

-- ═══════════════════════════════════════════════════════════════════════
--  PROGRESS — one row per pool and place, idempotent by construction
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_progress (
  id            uuid primary key default gen_random_uuid(),
  campaign_id   uuid not null references public.campaigns(id) on delete cascade,
  channel_id    uuid references public.promotion_channels(id) on delete cascade,
  my_channel_id uuid references public.promotion_my_channels(id) on delete cascade,
  -- `ch_<id>` or `my_<id>`: what a copied link carries in `?src=`.
  channel_ref   text not null,
  status        text not null check (status in ('discovered','requested','joined','posted','declined')),
  discovered_at timestamptz,
  requested_at  timestamptz,
  joined_at     timestamptz,
  posted_at     timestamptz,
  declined_at   timestamptz,
  updated_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint promotion_progress_one_place
    check ((channel_id is null) <> (my_channel_id is null)),
  constraint promotion_progress_ref_matches
    check (channel_ref = coalesce('ch_' || channel_id::text, 'my_' || my_channel_id::text)),
  -- The current status always has the moment it was first reached.
  constraint promotion_progress_status_has_time check (
        (status <> 'discovered' or discovered_at is not null)
    and (status <> 'requested'  or requested_at  is not null)
    and (status <> 'joined'     or joined_at     is not null)
    and (status <> 'posted'     or posted_at     is not null)
    and (status <> 'declined'   or declined_at   is not null)
  ),
  constraint promotion_progress_one_per_place unique (campaign_id, channel_ref)
);

comment on table public.promotion_progress is
  'Where an organiser has asked, joined and posted, per pool and place. Readable only by the pool''s organisers and platform staff; written only through promote_set_status.';

create index idx_promotion_progress_channel on public.promotion_progress (channel_id) where channel_id is not null;
create index idx_promotion_progress_my_channel on public.promotion_progress (my_channel_id) where my_channel_id is not null;

-- ═══════════════════════════════════════════════════════════════════════
--  VISITS — the attribution beacon's ledger. Deliberately thin.
-- ═══════════════════════════════════════════════════════════════════════
create table public.promotion_visits (
  id          bigint generated by default as identity primary key,
  campaign_id uuid not null references public.campaigns(id) on delete cascade,
  channel_ref text not null check (channel_ref ~ '^(ch|my)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  -- The signed-in visitor, or null. Nothing else about anybody.
  visitor_id  uuid references public.profiles(id) on delete set null,
  visited_at  timestamptz not null default now()
);

comment on table public.promotion_visits is
  'A visit that arrived through a promoted link. No IP address, no user agent, no contact details. Organisers see counts only, through promote_campaign_attribution.';

create index idx_promotion_visits_campaign on public.promotion_visits (campaign_id, channel_ref, visited_at desc);
create index idx_promotion_visits_visitor on public.promotion_visits (visitor_id, campaign_id, visited_at desc)
  where visitor_id is not null;

-- ═══════════════════════════════════════════════════════════════════════
--  TRIGGERS — a tag names a real track; an organiser keeps at most fifty
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_check_tags()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_bad text;
begin
  select t into v_bad
    from unnest(new.vertical_tags) t
   where not exists (select 1 from public.verticals v where v.key = t)
   limit 1;
  if v_bad is not null then
    raise exception 'VALIDATION_FAILED: % is not a track on this platform', v_bad;
  end if;
  return new;
end;
$$;

create trigger trg_promotion_channels_tags
  before insert or update of vertical_tags on public.promotion_channels
  for each row execute function public.promote_check_tags();

create trigger trg_promotion_my_channels_tags
  before insert or update of vertical_tags on public.promotion_my_channels
  for each row execute function public.promote_check_tags();

-- ⚠️  A COUNT IN THE RPC WOULD NOT HOLD under two tabs saving at once; the
--     advisory lock on the OWNER makes the second writer wait and count
--     again. Same shape as 214's FAQ cap.
create or replace function public.promote_my_channel_cap()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_count int;
begin
  perform pg_advisory_xact_lock(hashtextextended('promote:my:' || new.owner_id::text, 0));
  select count(*) into v_count
    from public.promotion_my_channels mc
   where mc.owner_id = new.owner_id;
  if v_count >= 50 then
    raise exception 'CAPACITY_REACHED: you can keep up to 50 of your own channels';
  end if;
  return new;
end;
$$;

create trigger trg_promotion_my_channels_cap
  before insert on public.promotion_my_channels
  for each row execute function public.promote_my_channel_cap();

-- ═══════════════════════════════════════════════════════════════════════
--  HELPERS
-- ═══════════════════════════════════════════════════════════════════════

-- Named inside the policies below, so it KEEPS its grant to `authenticated`
-- (206: revoking a policy helper breaks RLS rather than tightening it).
create or replace function public.promote_is_organizer(p_campaign_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.campaigns c
     where c.id = p_campaign_id
       and auth.uid() is not null
       and (c.originator_id = auth.uid()
            or (c.mentor_id = auth.uid() and c.status = 'mentor_accepted'))
  );
$$;

comment on function public.promote_is_organizer(uuid) is
  'The pool''s originator, or its accepted Learning Partner. The same rule as faq_author_role (214).';

-- Internal: reached only through the definer functions below.
create or replace function public.promote_campaign_language(p_campaign_id uuid)
returns table (language text, source text)
language sql stable security definer set search_path = public
as $$
  select coalesce(s.language, se.language, pr.lang, 'en'),
         case when s.language is not null then 'chosen'
              when se.language is not null then 'class'
              when pr.lang is not null then 'profile'
              else 'default' end
    from (select 1 as one) anchor
    left join public.promotion_campaign_settings s on s.campaign_id = p_campaign_id
    left join lateral (
      select x.language
        from public.sessions x
       where x.campaign_id = p_campaign_id
       order by x.scheduled_at
       limit 1
    ) se on true
    left join lateral (
      select case when p.preferred_language ~ '^[a-z]{2}$' then p.preferred_language end as lang
        from public.campaigns c
        join public.profiles p on p.id = c.originator_id
       where c.id = p_campaign_id
    ) pr on true;
$$;

comment on function public.promote_campaign_language(uuid) is
  'The language a pool is promoted in: the organiser''s choice, else the language of the class it became, else the originator''s profile language, else English.';

-- Internal. Joins are attributed to the LAST place a member arrived through
-- in the thirty days before they joined. The originator and the accepted
-- partner are never counted as a join.
create or replace function public.promote_attribution_rows(p_campaign_id uuid)
returns table (channel_ref text, visits bigint, visitors bigint, joins bigint)
language sql stable security definer set search_path = public
as $$
  with v as (
    select pv.channel_ref as src_ref, pv.visitor_id, pv.visited_at
      from public.promotion_visits pv
     where pv.campaign_id = p_campaign_id
  ),
  per_ref as (
    select v.src_ref, count(*)::bigint as n_visits, count(distinct v.visitor_id)::bigint as n_visitors
      from v
     group by v.src_ref
  ),
  touched as (
    select distinct on (m.user_id) m.user_id, v.src_ref
      from public.campaign_members m
      join public.campaigns c on c.id = m.campaign_id
      join v on v.visitor_id = m.user_id
            and v.visited_at <= m.joined_at
            and v.visited_at >= m.joined_at - interval '30 days'
     where m.campaign_id = p_campaign_id
       and m.user_id <> c.originator_id
       and m.user_id is distinct from c.mentor_id
     order by m.user_id, v.visited_at desc
  ),
  per_join as (
    select t.src_ref, count(*)::bigint as n_joins
      from touched t
     group by t.src_ref
  )
  select coalesce(r.src_ref, j.src_ref),
         coalesce(r.n_visits, 0)::bigint,
         coalesce(r.n_visitors, 0)::bigint,
         coalesce(j.n_joins, 0)::bigint
    from per_ref r
    full join per_join j on j.src_ref = r.src_ref;
$$;

comment on function public.promote_attribution_rows(uuid) is
  'Visits, distinct signed-in visitors and attributed joins per place for one pool. Read-only; reads campaign_members, never writes it.';

-- Internal: one catalog row as the staff console sees it.
create or replace function public.promote_admin_channel_json(p_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
           'id', pc.id, 'name', pc.name, 'kind', pc.kind, 'url', pc.url,
           'vertical_tags', pc.vertical_tags, 'languages', pc.languages,
           'join_mode', pc.join_mode, 'join_instructions', pc.join_instructions,
           'posting_notes', pc.posting_notes, 'post_templates', pc.post_templates,
           'suggestion_note', pc.suggestion_note, 'origin', pc.origin,
           'is_active', pc.is_active, 'sort_weight', pc.sort_weight,
           'state', case when pc.rejected_at is not null then 'rejected'
                         when pc.approved_at is not null then 'approved'
                         else 'pending' end,
           'created_by', pc.created_by, 'created_by_name', cp.full_name,
           'created_by_username', cp.username,
           'approved_at', pc.approved_at, 'approved_by_name', ap.full_name,
           'rejected_at', pc.rejected_at, 'rejected_reason', pc.rejected_reason,
           'created_at', pc.created_at, 'updated_at', pc.updated_at)
    from public.promotion_channels pc
    left join public.profiles cp on cp.id = pc.created_by
    left join public.profiles ap on ap.id = pc.approved_by
   where pc.id = p_id;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny, then one `for select` policy per table.
--
--  ⚠️  THERE IS NO INSERT/UPDATE/DELETE POLICY ON ANY OF THESE TABLES.
--      Every write is a security-definer RPC below, which is where the flag,
--      the organiser rule and the validation live. A direct `.update()`
--      therefore matches zero rows (the 182 lesson) instead of skipping them.
--
--  Every table HAS a policy, so none joins the deny-all ledger in
--  `rlsOnlyTables.test.ts`.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.promotion_channels          enable row level security;
alter table public.promotion_my_channels       enable row level security;
alter table public.promotion_campaign_settings enable row level security;
alter table public.promotion_progress          enable row level security;
alter table public.promotion_visits            enable row level security;

-- ⚠️  NOT "LISTED ROWS FOR EVERYONE", ON PURPOSE. RLS grants whole rows, and
--     a row carries `created_by` and `suggestion_note` — who suggested a
--     place and what they said about it — which no other organiser should
--     read. Organisers get the listed places through `promote_board`, a
--     definer projection that leaves those columns out (the 012
--     `get_public_mentor` reasoning). Direct reads are for the person who
--     suggested a row, and for platform staff.
create policy promotion_channels_own_or_staff_read on public.promotion_channels
  for select to authenticated
  using (
    created_by = auth.uid()
    or public.has_scope('platform')
  );

-- Private to the owner. Deliberately no staff branch.
create policy promotion_my_channels_owner_read on public.promotion_my_channels
  for select to authenticated
  using (owner_id = auth.uid());

create policy promotion_campaign_settings_organiser_read on public.promotion_campaign_settings
  for select to authenticated
  using (public.promote_is_organizer(campaign_id) or public.has_scope('platform'));

create policy promotion_progress_organiser_read on public.promotion_progress
  for select to authenticated
  using (public.promote_is_organizer(campaign_id) or public.has_scope('platform'));

-- Visits name visitors, so organisers get COUNTS through the RPC and never
-- the rows. Only platform staff may read the rows.
create policy promotion_visits_staff_read on public.promotion_visits
  for select to authenticated
  using (public.has_scope('platform'));

-- ═══════════════════════════════════════════════════════════════════════
--  THE ORGANISER'S BOARD — everything the panel renders, in one read
--
--  Places shown: listed, tagged with the pool's track, and in the pool's
--  language or any language (all languages if asked) — PLUS any place this
--  pool already has progress against, so "Already posted" never loses a
--  row because the language changed or a place was retired since.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_board(
  p_campaign_id   uuid,
  p_all_languages boolean default false
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_campaign  public.campaigns%rowtype;
  v_staff     boolean;
  v_organiser boolean;
  v_role      text;
  v_lang      text;
  v_source    text;
  v_all       boolean := coalesce(p_all_languages, false);
  v_channels  json;
  v_mine      json;
  v_suggested json;
  v_totals    json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  v_staff := public.has_scope('platform');
  if not v_staff and not public.flag_on_for_me('enablePromoteChannels') then
    raise exception 'FEATURE_DISABLED';
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such pool'; end if;

  v_organiser := public.promote_is_organizer(p_campaign_id);
  if not v_organiser and not v_staff then
    raise exception 'FORBIDDEN: only this pool''s organiser sees where it is promoted';
  end if;
  v_role := case when v_campaign.originator_id = v_uid then 'originator'
                 when v_organiser then 'partner'
                 else 'staff' end;

  select l.language, l.source into v_lang, v_source
    from public.promote_campaign_language(p_campaign_id) l;

  select coalesce(json_agg(json_build_object(
           'id', pc.id, 'ref', 'ch_' || pc.id::text, 'name', pc.name, 'kind', pc.kind, 'url', pc.url,
           'vertical_tags', pc.vertical_tags, 'languages', pc.languages, 'join_mode', pc.join_mode,
           'join_instructions', pc.join_instructions, 'posting_notes', pc.posting_notes,
           'post_templates', pc.post_templates, 'sort_weight', pc.sort_weight,
           'available', (pc.is_active and pc.approved_at is not null and pc.rejected_at is null),
           'matched', (pc.is_active and pc.approved_at is not null and pc.rejected_at is null
                       and v_campaign.vertical_key = any(pc.vertical_tags)
                       and (v_all or cardinality(pc.languages) = 0 or v_lang = any(pc.languages))),
           'language_match', case when v_lang = any(pc.languages) then 'exact'
                                  when cardinality(pc.languages) = 0 then 'any'
                                  else 'other' end,
           'status', pp.status, 'discovered_at', pp.discovered_at, 'requested_at', pp.requested_at,
           'joined_at', pp.joined_at, 'posted_at', pp.posted_at, 'declined_at', pp.declined_at,
           'visits', coalesce(a.visits, 0), 'joins', coalesce(a.joins, 0))
         order by (case when v_lang = any(pc.languages) then 0
                        when cardinality(pc.languages) = 0 then 1 else 2 end),
                  pc.sort_weight desc, lower(pc.name) collate "C", pc.id), '[]'::json)
    into v_channels
    from public.promotion_channels pc
    left join public.promotion_progress pp
      on pp.campaign_id = p_campaign_id and pp.channel_id = pc.id
    left join public.promote_attribution_rows(p_campaign_id) a
      on a.channel_ref = 'ch_' || pc.id::text
   where (pc.is_active and pc.approved_at is not null and pc.rejected_at is null
          and v_campaign.vertical_key = any(pc.vertical_tags)
          and (v_all or cardinality(pc.languages) = 0 or v_lang = any(pc.languages)))
      or pp.id is not null;

  -- The caller's OWN channels only, staff included: they are private.
  select coalesce(json_agg(json_build_object(
           'id', mc.id, 'ref', 'my_' || mc.id::text, 'label', mc.label, 'url', mc.url,
           'kind', mc.kind, 'vertical_tags', mc.vertical_tags, 'languages', mc.languages,
           'created_at', mc.created_at,
           'status', pp.status, 'discovered_at', pp.discovered_at, 'requested_at', pp.requested_at,
           'joined_at', pp.joined_at, 'posted_at', pp.posted_at, 'declined_at', pp.declined_at,
           'visits', coalesce(a.visits, 0), 'joins', coalesce(a.joins, 0))
         order by mc.created_at, mc.id), '[]'::json)
    into v_mine
    from public.promotion_my_channels mc
    left join public.promotion_progress pp
      on pp.campaign_id = p_campaign_id and pp.my_channel_id = mc.id
    left join public.promote_attribution_rows(p_campaign_id) a
      on a.channel_ref = 'my_' || mc.id::text
   where mc.owner_id = v_uid;

  select coalesce(json_agg(json_build_object(
           'id', x.id, 'name', x.name, 'url', x.url, 'kind', x.kind,
           'state', x.state, 'rejected_reason', x.rejected_reason, 'created_at', x.created_at)
         order by x.created_at desc, x.id), '[]'::json)
    into v_suggested
    from (
      select pc.id, pc.name, pc.url, pc.kind, pc.rejected_reason, pc.created_at,
             case when pc.rejected_at is not null then 'rejected'
                  when pc.approved_at is not null then 'approved'
                  else 'pending' end as state
        from public.promotion_channels pc
       where pc.created_by = v_uid
         and pc.origin = 'suggestion'
       order by pc.created_at desc
       limit 20
    ) x;

  select json_build_object('visits', coalesce(sum(a.visits), 0), 'joins', coalesce(sum(a.joins), 0))
    into v_totals
    from public.promote_attribution_rows(p_campaign_id) a;

  return json_build_object(
    'campaign', json_build_object(
      'id', v_campaign.id, 'title', v_campaign.title, 'vertical_key', v_campaign.vertical_key,
      'per_learner_paise', v_campaign.per_learner_paise, 'status', v_campaign.status),
    'can_manage', v_organiser,
    'read_only', not v_organiser,
    'role', v_role,
    'language', v_lang,
    'language_source', v_source,
    'all_languages', v_all,
    'channels', v_channels,
    'my_channels', v_mine,
    'suggestions', v_suggested,
    'totals', v_totals);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  ATTRIBUTION — the read-only join of visits to the existing members table
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_campaign_attribution(p_campaign_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_staff boolean;
  v_rows  json;
  v_total json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  v_staff := public.has_scope('platform');
  if not v_staff and not public.flag_on_for_me('enablePromoteChannels') then
    raise exception 'FEATURE_DISABLED';
  end if;
  if not exists (select 1 from public.campaigns c where c.id = p_campaign_id) then
    raise exception 'NOT_FOUND: no such pool';
  end if;
  if not v_staff and not public.promote_is_organizer(p_campaign_id) then
    raise exception 'FORBIDDEN: only this pool''s organiser sees where its people came from';
  end if;

  select coalesce(json_agg(json_build_object(
           'ref', a.channel_ref, 'visits', a.visits, 'visitors', a.visitors, 'joins', a.joins)
         order by a.joins desc, a.visits desc, a.channel_ref), '[]'::json)
    into v_rows
    from public.promote_attribution_rows(p_campaign_id) a;

  select json_build_object('visits', coalesce(sum(a.visits), 0), 'joins', coalesce(sum(a.joins), 0))
    into v_total
    from public.promote_attribution_rows(p_campaign_id) a;

  return json_build_object(
    'campaign_id', p_campaign_id,
    'rows', v_rows,
    'visits', v_total->'visits',
    'joins', v_total->'joins');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  ORGANISER WRITES. Each fails closed on the flag, and none takes a user
--  id: the caller is always auth.uid().
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_set_language(p_campaign_id uuid, p_language text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_lang text := lower(btrim(coalesce(p_language, '')));
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePromoteChannels') then raise exception 'FEATURE_DISABLED'; end if;
  if v_lang !~ '^[a-z]{2}$' then
    raise exception 'VALIDATION_FAILED: a language is a two-letter code such as en or hi';
  end if;
  if not exists (select 1 from public.campaigns c where c.id = p_campaign_id) then
    raise exception 'NOT_FOUND: no such pool';
  end if;
  if not public.promote_is_organizer(p_campaign_id) then
    raise exception 'FORBIDDEN: only this pool''s organiser sets its language';
  end if;

  insert into public.promotion_campaign_settings as s (campaign_id, language, updated_by, updated_at)
  values (p_campaign_id, v_lang, v_uid, now())
  on conflict (campaign_id) do update
     set language = excluded.language,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at;

  return json_build_object('campaign_id', p_campaign_id, 'language', v_lang);
end;
$$;

-- ⚠️  IDEMPOTENT. One row per (pool, place) by constraint; each transition
--     keeps the moment it was FIRST reached, so posting twice is one row
--     with one `posted_at`. `discovered` (opening a place) never overwrites
--     a later status — re-opening a place you posted in is not news.
create or replace function public.promote_set_status(
  p_campaign_id uuid,
  p_channel_ref text,
  p_status      text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_ref     text := lower(btrim(coalesce(p_channel_ref, '')));
  v_status  text := lower(btrim(coalesce(p_status, '')));
  v_channel uuid;
  v_mine    uuid;
  v_existed boolean;
  v_row     public.promotion_progress%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePromoteChannels') then raise exception 'FEATURE_DISABLED'; end if;
  if v_status not in ('discovered','requested','joined','posted','declined') then
    raise exception 'VALIDATION_FAILED: a status is discovered, requested, joined, posted or declined';
  end if;
  if v_ref !~ '^(ch|my)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'VALIDATION_FAILED: that is not a place reference';
  end if;
  if not exists (select 1 from public.campaigns c where c.id = p_campaign_id) then
    raise exception 'NOT_FOUND: no such pool';
  end if;
  if not public.promote_is_organizer(p_campaign_id) then
    raise exception 'FORBIDDEN: only this pool''s organiser records where it was shared';
  end if;

  if left(v_ref, 3) = 'ch_' then
    v_channel := substr(v_ref, 4)::uuid;
    if not exists (
         select 1 from public.promotion_channels pc
          where pc.id = v_channel and pc.is_active
            and pc.approved_at is not null and pc.rejected_at is null)
       and not exists (
         select 1 from public.promotion_progress pp
          where pp.campaign_id = p_campaign_id and pp.channel_id = v_channel) then
      raise exception 'NOT_FOUND: that place is not listed';
    end if;
  else
    v_mine := substr(v_ref, 4)::uuid;
    if not exists (
         select 1 from public.promotion_my_channels mc
          where mc.id = v_mine and mc.owner_id = v_uid) then
      raise exception 'NOT_FOUND: that is not one of your channels';
    end if;
  end if;

  select exists (
    select 1 from public.promotion_progress pp
     where pp.campaign_id = p_campaign_id and pp.channel_ref = v_ref
  ) into v_existed;

  insert into public.promotion_progress as pp
    (campaign_id, channel_id, my_channel_id, channel_ref, status,
     discovered_at, requested_at, joined_at, posted_at, declined_at, updated_by)
  values
    (p_campaign_id, v_channel, v_mine, v_ref, v_status,
     case when v_status = 'discovered' then now() end,
     case when v_status = 'requested'  then now() end,
     case when v_status = 'joined'     then now() end,
     case when v_status = 'posted'     then now() end,
     case when v_status = 'declined'   then now() end,
     v_uid)
  on conflict (campaign_id, channel_ref) do update
     set status        = case when excluded.status = 'discovered' then pp.status else excluded.status end,
         discovered_at = coalesce(pp.discovered_at, excluded.discovered_at),
         requested_at  = coalesce(pp.requested_at,  excluded.requested_at),
         joined_at     = coalesce(pp.joined_at,     excluded.joined_at),
         posted_at     = coalesce(pp.posted_at,     excluded.posted_at),
         declined_at   = coalesce(pp.declined_at,   excluded.declined_at),
         updated_by    = case when excluded.status = 'discovered' then pp.updated_by else excluded.updated_by end,
         updated_at    = case when excluded.status = 'discovered' then pp.updated_at else now() end
  returning pp.* into v_row;

  return json_build_object(
    'ref', v_row.channel_ref, 'status', v_row.status,
    'discovered_at', v_row.discovered_at, 'requested_at', v_row.requested_at,
    'joined_at', v_row.joined_at, 'posted_at', v_row.posted_at, 'declined_at', v_row.declined_at,
    'created', not v_existed);
end;
$$;

create or replace function public.promote_add_my_channel(
  p_label         text,
  p_url           text,
  p_kind          text,
  p_vertical_tags text[] default '{}',
  p_languages     text[] default '{}'
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_label text := btrim(coalesce(p_label, ''));
  v_url   text := btrim(coalesce(p_url, ''));
  v_kind  text := lower(btrim(coalesce(p_kind, '')));
  v_tags  text[] := coalesce(p_vertical_tags, '{}');
  v_langs text[] := coalesce(p_languages, '{}');
  v_row   public.promotion_my_channels%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePromoteChannels') then raise exception 'FEATURE_DISABLED'; end if;

  if length(v_label) not between 2 and 120 then
    raise exception 'VALIDATION_FAILED: a name is between 2 and 120 characters';
  end if;
  if v_url !~* '^https://' then
    raise exception 'INSECURE_URL: only https addresses are accepted';
  end if;
  if not public.promote_url_ok(v_url) then
    raise exception 'VALIDATION_FAILED: that is not a complete https address';
  end if;
  if v_kind not in ('reddit','telegram','whatsapp_community','facebook_group','discord',
                    'youtube','linkedin','forum','website','other') then
    raise exception 'VALIDATION_FAILED: unknown kind of place';
  end if;
  if not public.promote_tags_shape_ok(v_tags) then
    raise exception 'VALIDATION_FAILED: at most twelve distinct tracks';
  end if;
  if not public.promote_codes_ok(v_langs) then
    raise exception 'VALIDATION_FAILED: languages are distinct two-letter codes';
  end if;
  if exists (
    select 1 from public.promotion_my_channels mc
     where mc.owner_id = v_uid and lower(mc.url) = lower(v_url)
  ) then
    raise exception 'CONFLICT: you already keep that address';
  end if;

  insert into public.promotion_my_channels (owner_id, label, url, kind, vertical_tags, languages)
  values (v_uid, v_label, v_url, v_kind, v_tags, v_langs)
  returning * into v_row;

  return json_build_object(
    'id', v_row.id, 'ref', 'my_' || v_row.id::text, 'label', v_row.label, 'url', v_row.url,
    'kind', v_row.kind, 'vertical_tags', v_row.vertical_tags, 'languages', v_row.languages,
    'created_at', v_row.created_at);
end;
$$;

create or replace function public.promote_remove_my_channel(p_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_hit uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePromoteChannels') then raise exception 'FEATURE_DISABLED'; end if;

  -- Its progress rows go with it (on delete cascade): they described a
  -- place that is no longer on the organiser's list.
  delete from public.promotion_my_channels mc
   where mc.id = p_id and mc.owner_id = v_uid
  returning mc.id into v_hit;

  if v_hit is null then raise exception 'NOT_FOUND: that is not one of your channels'; end if;
  return json_build_object('id', v_hit, 'removed', true);
end;
$$;

-- A suggestion is a PENDING catalog row: invisible to every other organiser
-- until a platform admin approves it. Ten a day per person.
create or replace function public.promote_suggest_channel(
  p_name          text,
  p_kind          text,
  p_url           text,
  p_vertical_tags text[],
  p_languages     text[] default '{}',
  p_join_mode     text default 'open',
  p_note          text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text := btrim(coalesce(p_name, ''));
  v_kind   text := lower(btrim(coalesce(p_kind, '')));
  v_url    text := btrim(coalesce(p_url, ''));
  v_tags   text[] := coalesce(p_vertical_tags, '{}');
  v_langs  text[] := coalesce(p_languages, '{}');
  v_mode   text := lower(btrim(coalesce(p_join_mode, 'open')));
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_recent int;
  v_role   text;
  v_id     uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePromoteChannels') then raise exception 'FEATURE_DISABLED'; end if;

  if length(v_name) not between 3 and 120 then
    raise exception 'VALIDATION_FAILED: a name is between 3 and 120 characters';
  end if;
  if v_kind not in ('reddit','telegram','whatsapp_community','facebook_group','discord',
                    'youtube','linkedin','forum','website','other') then
    raise exception 'VALIDATION_FAILED: unknown kind of place';
  end if;
  if v_url !~* '^https://' then
    raise exception 'INSECURE_URL: only https addresses are accepted';
  end if;
  if not public.promote_url_ok(v_url) then
    raise exception 'VALIDATION_FAILED: that is not a complete https address';
  end if;
  if not public.promote_tags_shape_ok(v_tags) or cardinality(v_tags) < 1 then
    raise exception 'VALIDATION_FAILED: choose between one and twelve tracks';
  end if;
  if not public.promote_codes_ok(v_langs) then
    raise exception 'VALIDATION_FAILED: languages are distinct two-letter codes';
  end if;
  if v_mode not in ('open','request','invite_only') then
    raise exception 'VALIDATION_FAILED: a place is open, by request or invite only';
  end if;
  if v_note is not null and length(v_note) > 500 then
    raise exception 'VALIDATION_FAILED: a note is at most 500 characters';
  end if;

  select count(*) into v_recent
    from public.promotion_channels pc
   where pc.created_by = v_uid
     and pc.origin = 'suggestion'
     and pc.created_at > now() - interval '1 day';
  if v_recent >= 10 then
    raise exception 'RATE_LIMITED: at most ten suggestions a day';
  end if;

  if exists (
    select 1 from public.promotion_channels pc
     where lower(pc.url) = lower(v_url) and pc.rejected_at is null
  ) then
    raise exception 'CONFLICT: that place is already listed or waiting for review';
  end if;

  insert into public.promotion_channels
    (name, kind, url, vertical_tags, languages, join_mode, suggestion_note, origin, created_by, is_active)
  values
    (v_name, v_kind, v_url, v_tags, v_langs, v_mode, v_note, 'suggestion', v_uid, true)
  returning id into v_id;

  select coalesce(p.active_role, 'learner') into v_role from public.profiles p where p.id = v_uid;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid,
          case when v_role in ('learner','mentor') then v_role else 'learner' end,
          'promotion.channel_suggested', 'promotion_channel', v_id::text,
          jsonb_build_object('name', v_name, 'url', v_url, 'kind', v_kind,
                             'vertical_tags', to_jsonb(v_tags), 'languages', to_jsonb(v_langs)));

  return json_build_object('id', v_id, 'state', 'pending');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE VISIT BEACON — callable signed out, BY DESIGN
--
--  Deliberately anon-executable (206 keeps a written list of such
--  functions; this one belongs on it). What bounds it:
--    · the flag, resolved for the caller's audience;
--    · the reference must name a real place, or the organiser's own channel;
--    · the organiser's own visits are not counted;
--    · one per signed-in visitor per place per thirty minutes;
--    · three hundred anonymous visits per pool and place per hour;
--    · an in-process limiter per caller in the route in front of it.
--  It stores no IP and no user agent, so there is nothing personal to leak.
--  An unknown reference answers `recorded: false` rather than raising — a
--  beacon should never surface an error to a visitor.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_record_visit(p_campaign_id uuid, p_channel_ref text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_ref      text := lower(btrim(coalesce(p_channel_ref, '')));
  v_campaign public.campaigns%rowtype;
  v_known    boolean := false;
  v_recent   int;
begin
  if not public.flag_on_for_me('enablePromoteChannels') then raise exception 'FEATURE_DISABLED'; end if;
  if v_ref !~ '^(ch|my)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'VALIDATION_FAILED: that is not a place reference';
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such pool'; end if;

  if left(v_ref, 3) = 'ch_' then
    select exists (
      select 1 from public.promotion_channels pc where pc.id = substr(v_ref, 4)::uuid
    ) into v_known;
  else
    select exists (
      select 1 from public.promotion_my_channels mc
       where mc.id = substr(v_ref, 4)::uuid
         and (mc.owner_id = v_campaign.originator_id or mc.owner_id = v_campaign.mentor_id)
    ) into v_known;
  end if;
  if not v_known then
    return json_build_object('recorded', false, 'reason', 'unknown_channel');
  end if;

  if v_uid is not null and (v_uid = v_campaign.originator_id or v_uid = v_campaign.mentor_id) then
    return json_build_object('recorded', false, 'reason', 'organiser');
  end if;

  if v_uid is not null then
    select count(*) into v_recent
      from public.promotion_visits pv
     where pv.campaign_id = p_campaign_id and pv.channel_ref = v_ref and pv.visitor_id = v_uid
       and pv.visited_at > now() - interval '30 minutes';
  else
    select count(*) into v_recent
      from public.promotion_visits pv
     where pv.campaign_id = p_campaign_id and pv.channel_ref = v_ref and pv.visitor_id is null
       and pv.visited_at > now() - interval '1 hour';
  end if;
  if (v_uid is not null and v_recent > 0) then
    return json_build_object('recorded', false, 'reason', 'duplicate');
  end if;
  if (v_uid is null and v_recent >= 300) then
    return json_build_object('recorded', false, 'reason', 'rate_limited');
  end if;

  insert into public.promotion_visits (campaign_id, channel_ref, visitor_id)
  values (p_campaign_id, v_ref, v_uid);

  return json_build_object('recorded', true, 'reason', null);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  STAFF: THE CATALOG CONSOLE. `platform` scope, every change audited.
--
--  ⚠️  NOT GATED ON THE FLAG, like /admin/faq-review and /admin/media: the
--      catalog has to be built BEFORE organisers are switched on, and
--      switching the feature off must not remove the screen for handling
--      suggestions already waiting.
--
--  ⚠️  THE SCOPE CHECK IS INSIDE THE STATEMENTS, NOT AROUND THEM (214's
--      pattern). The function sweep runs unauthenticated and as a plain
--      learner; a body behind an early `require_scope` is never compiled for
--      them, which is how 125 hid. Here the reads and writes EXECUTE for
--      every caller with `where v_allowed`, writing nothing for one without
--      the scope, and `require_scope` is called last only for its error.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.promote_admin_list_channels(
  p_kind     text default null,
  p_vertical text default null,
  p_language text default null,
  p_state    text default null
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_allowed  boolean := public.has_scope('platform');
  v_kind     text := nullif(lower(btrim(coalesce(p_kind, ''))), '');
  v_vertical text := nullif(lower(btrim(coalesce(p_vertical, ''))), '');
  v_language text := nullif(lower(btrim(coalesce(p_language, ''))), '');
  v_state    text := coalesce(nullif(lower(btrim(coalesce(p_state, ''))), ''), 'all');
  v_rows     json;
  v_pending  int;
begin
  if v_state not in ('all','pending','approved','rejected','active','inactive') then
    raise exception 'VALIDATION_FAILED: unknown state filter';
  end if;

  select coalesce(json_agg(public.promote_admin_channel_json(pc.id)
           order by (pc.approved_at is null and pc.rejected_at is null) desc,
                    pc.sort_weight desc, lower(pc.name) collate "C", pc.id), '[]'::json)
    into v_rows
    from public.promotion_channels pc
   where v_allowed
     and (v_kind is null or pc.kind = v_kind)
     and (v_vertical is null or v_vertical = any(pc.vertical_tags))
     and (v_language is null or v_language = any(pc.languages) or cardinality(pc.languages) = 0)
     and (v_state = 'all'
          or (v_state = 'pending'  and pc.approved_at is null and pc.rejected_at is null)
          or (v_state = 'approved' and pc.approved_at is not null)
          or (v_state = 'rejected' and pc.rejected_at is not null)
          or (v_state = 'active'   and pc.is_active and pc.approved_at is not null)
          or (v_state = 'inactive' and not pc.is_active));

  select count(*) into v_pending
    from public.promotion_channels pc
   where v_allowed and pc.approved_at is null and pc.rejected_at is null;

  if not v_allowed then perform public.require_scope('platform'); end if;

  return json_build_object('channels', v_rows, 'pending_count', v_pending);
end;
$$;

-- `p_id` null creates a place, approved by the admin creating it. A value
-- edits that place. Either way the audit row names what changed.
create or replace function public.promote_admin_save_channel(
  p_id                uuid,
  p_name              text,
  p_kind              text,
  p_url               text,
  p_vertical_tags     text[],
  p_languages         text[],
  p_join_mode         text,
  p_join_instructions text,
  p_posting_notes     text,
  p_post_templates    jsonb,
  p_is_active         boolean,
  p_sort_weight       integer,
  p_reason            text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_allowed   boolean := public.has_scope('platform');
  v_name      text := btrim(coalesce(p_name, ''));
  v_kind      text := lower(btrim(coalesce(p_kind, '')));
  v_url       text := btrim(coalesce(p_url, ''));
  v_tags      text[] := coalesce(p_vertical_tags, '{}');
  v_langs     text[] := coalesce(p_languages, '{}');
  v_mode      text := lower(btrim(coalesce(p_join_mode, 'open')));
  v_instr     text := nullif(btrim(coalesce(p_join_instructions, '')), '');
  v_notes     text := nullif(btrim(coalesce(p_posting_notes, '')), '');
  v_templates jsonb := coalesce(p_post_templates, '{}'::jsonb);
  v_active    boolean := coalesce(p_is_active, true);
  v_weight    int := coalesce(p_sort_weight, 100);
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before    public.promotion_channels%rowtype;
  v_changed   text[] := '{}';
  v_id        uuid;
begin
  if length(v_name) not between 3 and 120 then
    raise exception 'VALIDATION_FAILED: a name is between 3 and 120 characters';
  end if;
  if v_kind not in ('reddit','telegram','whatsapp_community','facebook_group','discord',
                    'youtube','linkedin','forum','website','other') then
    raise exception 'VALIDATION_FAILED: unknown kind of place';
  end if;
  if v_url !~* '^https://' then
    raise exception 'INSECURE_URL: only https addresses are accepted';
  end if;
  if not public.promote_url_ok(v_url) then
    raise exception 'VALIDATION_FAILED: that is not a complete https address';
  end if;
  if not public.promote_tags_shape_ok(v_tags) or cardinality(v_tags) < 1 then
    raise exception 'VALIDATION_FAILED: tag between one and twelve tracks';
  end if;
  if not public.promote_codes_ok(v_langs) then
    raise exception 'VALIDATION_FAILED: languages are distinct two-letter codes';
  end if;
  if v_mode not in ('open','request','invite_only') then
    raise exception 'VALIDATION_FAILED: a place is open, by request or invite only';
  end if;
  if (v_instr is not null and length(v_instr) > 1000) or (v_notes is not null and length(v_notes) > 1000) then
    raise exception 'VALIDATION_FAILED: notes are at most 1000 characters';
  end if;
  if not public.promote_templates_ok(v_templates) then
    raise exception 'VALIDATION_FAILED: post versions are {"<language>": "<text>"} with at most 2000 characters each';
  end if;
  if v_weight not between 0 and 1000 then
    raise exception 'VALIDATION_FAILED: the order weight is between 0 and 1000';
  end if;
  if v_reason is not null and length(v_reason) > 300 then
    raise exception 'VALIDATION_FAILED: a reason is at most 300 characters';
  end if;

  if exists (
    select 1 from public.promotion_channels pc
     where lower(pc.url) = lower(v_url) and pc.rejected_at is null
       and pc.id is distinct from p_id
  ) then
    raise exception 'CONFLICT: that place is already listed or waiting for review';
  end if;

  if p_id is null then
    insert into public.promotion_channels
      (name, kind, url, vertical_tags, languages, join_mode, join_instructions, posting_notes,
       post_templates, is_active, sort_weight, origin, created_by, approved_at, approved_by)
    select v_name, v_kind, v_url, v_tags, v_langs, v_mode, v_instr, v_notes,
           v_templates, v_active, v_weight, 'staff', v_uid, now(), v_uid
     where v_allowed
    returning id into v_id;

    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
    select v_uid, 'admin', 'promotion.channel_created', 'promotion_channel', v_id::text, v_reason,
           jsonb_build_object('name', v_name, 'url', v_url, 'kind', v_kind,
                              'vertical_tags', to_jsonb(v_tags), 'languages', to_jsonb(v_langs),
                              'is_active', v_active)
     where v_allowed and v_id is not null;
  else
    select * into v_before from public.promotion_channels pc where pc.id = p_id;

    v_changed := array_remove(array[
      case when v_before.name is distinct from v_name then 'name' end,
      case when v_before.kind is distinct from v_kind then 'kind' end,
      case when v_before.url is distinct from v_url then 'url' end,
      case when v_before.vertical_tags is distinct from v_tags then 'vertical_tags' end,
      case when v_before.languages is distinct from v_langs then 'languages' end,
      case when v_before.join_mode is distinct from v_mode then 'join_mode' end,
      case when v_before.join_instructions is distinct from v_instr then 'join_instructions' end,
      case when v_before.posting_notes is distinct from v_notes then 'posting_notes' end,
      case when v_before.post_templates is distinct from v_templates then 'post_templates' end,
      case when v_before.is_active is distinct from v_active then 'is_active' end,
      case when v_before.sort_weight is distinct from v_weight then 'sort_weight' end
    ], null);

    update public.promotion_channels pc
       set name = v_name, kind = v_kind, url = v_url, vertical_tags = v_tags, languages = v_langs,
           join_mode = v_mode, join_instructions = v_instr, posting_notes = v_notes,
           post_templates = v_templates, is_active = v_active, sort_weight = v_weight
     where pc.id = p_id and v_allowed
    returning pc.id into v_id;

    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
    select v_uid, 'admin', 'promotion.channel_edited', 'promotion_channel', p_id::text, v_reason,
           jsonb_build_object(
             'changed', to_jsonb(v_changed),
             'before', jsonb_build_object('name', v_before.name, 'url', v_before.url,
                         'vertical_tags', to_jsonb(v_before.vertical_tags),
                         'languages', to_jsonb(v_before.languages),
                         'join_mode', v_before.join_mode, 'is_active', v_before.is_active),
             'after', jsonb_build_object('name', v_name, 'url', v_url,
                         'vertical_tags', to_jsonb(v_tags), 'languages', to_jsonb(v_langs),
                         'join_mode', v_mode, 'is_active', v_active))
     where v_allowed and v_id is not null;
  end if;

  if not v_allowed then perform public.require_scope('platform'); end if;
  if v_id is null then raise exception 'NOT_FOUND: no such place'; end if;

  return public.promote_admin_channel_json(v_id);
end;
$$;

create or replace function public.promote_admin_review_channel(
  p_id       uuid,
  p_decision text,
  p_reason   text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_allowed  boolean := public.has_scope('platform');
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_hit      uuid;
begin
  if v_decision not in ('approve','reject') then
    raise exception 'VALIDATION_FAILED: a review decision is approve or reject';
  end if;
  if v_decision = 'reject' and (v_reason is null or length(v_reason) < 3) then
    raise exception 'REASON_REQUIRED: say why this place is not being listed';
  end if;
  if v_reason is not null and length(v_reason) > 300 then
    raise exception 'VALIDATION_FAILED: a reason is at most 300 characters';
  end if;

  update public.promotion_channels pc
     set approved_at     = case when v_decision = 'approve' then now() end,
         approved_by     = case when v_decision = 'approve' then v_uid end,
         rejected_at     = case when v_decision = 'reject' then now() end,
         rejected_reason = case when v_decision = 'reject' then v_reason end
   where pc.id = p_id and v_allowed
  returning pc.id into v_hit;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin',
         case when v_decision = 'approve' then 'promotion.channel_approved' else 'promotion.channel_rejected' end,
         'promotion_channel', p_id::text, v_reason, jsonb_build_object('decision', v_decision)
   where v_allowed and v_hit is not null;

  if not v_allowed then perform public.require_scope('platform'); end if;
  if v_hit is null then raise exception 'NOT_FOUND: no such place'; end if;

  return public.promote_admin_channel_json(v_hit);
end;
$$;

create or replace function public.promote_admin_set_active(
  p_id     uuid,
  p_active boolean,
  p_reason text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_allowed boolean := public.has_scope('platform');
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_hit     uuid;
begin
  if p_active is null then
    raise exception 'VALIDATION_FAILED: say whether the place is active';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why this place is being switched on or off';
  end if;
  if length(v_reason) > 300 then
    raise exception 'VALIDATION_FAILED: a reason is at most 300 characters';
  end if;

  update public.promotion_channels pc
     set is_active = p_active
   where pc.id = p_id and v_allowed
  returning pc.id into v_hit;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin',
         case when p_active then 'promotion.channel_enabled' else 'promotion.channel_disabled' end,
         'promotion_channel', p_id::text, v_reason, jsonb_build_object('is_active', p_active)
   where v_allowed and v_hit is not null;

  if not v_allowed then perform public.require_scope('platform'); end if;
  if v_hit is null then raise exception 'NOT_FOUND: no such place'; end if;

  return public.promote_admin_channel_json(v_hit);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS
--
--  ⚠️  `revoke ... from public` IS NOT ENOUGH ON SUPABASE (225): default
--      privileges grant EXECUTE to `anon` and `authenticated` directly, so
--      every revoke below names them.
-- ═══════════════════════════════════════════════════════════════════════

-- Pure validators: harmless, and named inside CHECK constraints.
revoke all on function public.promote_url_ok(text) from public, anon;
grant execute on function public.promote_url_ok(text) to authenticated, service_role;
revoke all on function public.promote_codes_ok(text[]) from public, anon;
grant execute on function public.promote_codes_ok(text[]) to authenticated, service_role;
revoke all on function public.promote_tags_shape_ok(text[]) from public, anon;
grant execute on function public.promote_tags_shape_ok(text[]) to authenticated, service_role;
revoke all on function public.promote_templates_ok(jsonb) from public, anon;
grant execute on function public.promote_templates_ok(jsonb) to authenticated, service_role;

-- Trigger bodies: not callable directly anyway; hygiene, as in 206.
revoke all on function public.promote_check_tags() from public, anon, authenticated;
revoke all on function public.promote_my_channel_cap() from public, anon, authenticated;

-- Policy helper: named in the policies above, so `authenticated` keeps it.
revoke all on function public.promote_is_organizer(uuid) from public, anon;
grant execute on function public.promote_is_organizer(uuid) to authenticated, service_role;

-- Internal composition only (209's shape 1): reached through the definer
-- functions, which run as their owner, never directly by a session.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'promote_campaign_language(uuid)',
    'promote_attribution_rows(uuid)',
    'promote_admin_channel_json(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to service_role', sig);
  end loop;
end $$;

-- Signed-in only. The organiser rule and the scope are checked in the body.
do $$
declare
  sig text;
begin
  foreach sig in array array[
    'promote_board(uuid,boolean)',
    'promote_campaign_attribution(uuid)',
    'promote_set_language(uuid,text)',
    'promote_set_status(uuid,text,text)',
    'promote_add_my_channel(text,text,text,text[],text[])',
    'promote_remove_my_channel(uuid)',
    'promote_suggest_channel(text,text,text,text[],text[],text,text)',
    'promote_admin_list_channels(text,text,text,text)',
    'promote_admin_save_channel(uuid,text,text,text,text[],text[],text,text,text,jsonb,boolean,integer,text)',
    'promote_admin_review_channel(uuid,text,text)',
    'promote_admin_set_active(uuid,boolean,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', sig);
    execute format('grant execute on function public.%s to authenticated, service_role', sig);
  end loop;
end $$;

-- The beacon: deliberately callable signed out. See its header.
revoke all on function public.promote_record_visit(uuid,text) from public;
grant execute on function public.promote_record_visit(uuid,text) to anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  THE FLAG — ships OFF the documented way
--
--  ⚠️  `rollout = 'none'` IS THE OFF SWITCH; `enabled` is derived by
--      `sync_flag_rollout` (125) and writing it is discarded. All three
--      audiences are explicit `false`, because NULL inherits the master and
--      the beacon is reached by signed-out visitors.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enablePromoteChannels',
  'Promote a pool in public places',
  'Show a pool''s organiser staff-curated public places for its track and language, how to join each through its own process, a post to copy in the pool''s language and a private record of where they asked, joined and posted. Links only: nothing is posted, scraped or imported, and no outside account is connected.',
  'growth', 'medium', 'beta',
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
--  ASSERTED IN THE CHAIN: the shape, and the grants.
--
--  Run BEFORE the PGlite harness's blanket re-grant, so this is the one
--  place a revoke can be checked locally; on a real project it checks the
--  real ACL (225's lesson).
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_sig  text;
  v_cols text;
begin
  foreach v_sig in array array[
    'public.promote_board(uuid,boolean)',
    'public.promote_campaign_attribution(uuid)',
    'public.promote_set_language(uuid,text)',
    'public.promote_set_status(uuid,text,text)',
    'public.promote_add_my_channel(text,text,text,text[],text[])',
    'public.promote_remove_my_channel(uuid)',
    'public.promote_suggest_channel(text,text,text,text[],text[],text,text)',
    'public.promote_admin_list_channels(text,text,text,text)',
    'public.promote_admin_save_channel(uuid,text,text,text,text[],text[],text,text,text,jsonb,boolean,integer,text)',
    'public.promote_admin_review_channel(uuid,text,text)',
    'public.promote_admin_set_active(uuid,boolean,text)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute') then
      raise exception '228: % is executable signed out', v_sig;
    end if;
    if not has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '228: % is not executable by a signed-in user', v_sig;
    end if;
  end loop;

  foreach v_sig in array array[
    'public.promote_campaign_language(uuid)',
    'public.promote_attribution_rows(uuid)',
    'public.promote_admin_channel_json(uuid)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute')
       or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '228: internal helper % is callable by a session', v_sig;
    end if;
  end loop;

  if not has_function_privilege('anon', 'public.promote_record_visit(uuid,text)', 'execute') then
    raise exception '228: the visit beacon must be callable signed out';
  end if;
  if not has_function_privilege('authenticated', 'public.promote_is_organizer(uuid)', 'execute') then
    raise exception '228: the policy helper lost its grant - every read of progress would raise';
  end if;

  -- No column anywhere in this feature can hold a secret or somebody
  -- else's contact details. Asserted, not promised.
  select string_agg(c.table_name || '.' || c.column_name, ', ') into v_cols
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name like 'promotion\_%'
     and c.column_name ~ '(password|secret|token|cookie|credential|api_key|phone|email|ip_addr|user_agent|member)';
  if v_cols is not null then
    raise exception '228: a Promote table carries a column it must not: %', v_cols;
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING.
--
--  One block, one savepoint, one rollback (214's lesson: two adjacent
--  blocks commit the first). It builds a disposable organiser, a stranger
--  and a visitor, a pool and three places, switches the flag on, drives
--  every organiser function end to end — and every staff function as far as
--  a non-admin reaches, which with the in-statement scope check is every
--  statement — then rolls the lot back. `v_stage` survives the abort and
--  says which half failed.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_org      uuid := gen_random_uuid();
  v_other    uuid := gen_random_uuid();
  v_visitor  uuid := gen_random_uuid();
  v_vertical text;
  v_campaign uuid;
  v_any      uuid;
  v_en       uuid;
  v_hidden   uuid;
  v_mine     uuid;
  v_res      json;
  v_stage    text := 'arrange';
begin
  begin
    -- ── Arrange ──────────────────────────────────────────────────────
    select v.key into v_vertical from public.verticals v where v.enabled order by v.key limit 1;
    if v_vertical is null then
      raise exception 'promote-probe-skip: no enabled track to hang a pool from';
    end if;

    insert into auth.users (id) values (v_org), (v_other), (v_visitor);
    insert into public.profiles (id, full_name) values
      (v_org, 'Promote probe organiser'), (v_other, 'Promote probe stranger'),
      (v_visitor, 'Promote probe visitor')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values
      (v_org, 'learner', 'active'), (v_other, 'learner', 'active'), (v_visitor, 'learner', 'active')
      on conflict (user_id, role) do nothing;

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values
      (v_org, 'Promote migration probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_campaign;

    insert into public.promotion_channels (name, kind, url, vertical_tags, languages, approved_at, post_templates)
    values ('Probe place for any language', 'forum', 'https://forum.example.org/promote-probe-any',
            array[v_vertical], '{}', now(), '{"en": "{{title}} at {{price}}: {{url}}"}'::jsonb)
    returning id into v_any;
    insert into public.promotion_channels (name, kind, url, vertical_tags, languages, approved_at)
    values ('Probe English place', 'reddit', 'https://www.reddit.com/r/promote_probe_en',
            array[v_vertical], array['en'], now())
    returning id into v_en;
    insert into public.promotion_channels (name, kind, url, vertical_tags, languages, approved_at, is_active)
    values ('Probe retired place', 'website', 'https://retired.example.org/promote-probe',
            array[v_vertical], '{}', now(), false)
    returning id into v_hidden;

    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true
     where key = 'enablePromoteChannels';

    -- ── Act, as the organiser ────────────────────────────────────────
    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);

    v_res := public.promote_board(v_campaign, false);
    if (v_res->>'can_manage')::boolean is not true or v_res->>'role' <> 'originator' then
      raise exception '228: the originator must manage their own pool, got %', v_res->>'role';
    end if;
    if json_array_length(v_res->'channels') <> 2 then
      raise exception '228: expected the two listed places in English, got %', json_array_length(v_res->'channels');
    end if;

    perform public.promote_set_language(v_campaign, 'hi');
    v_res := public.promote_board(v_campaign, false);
    if v_res->>'language' <> 'hi' or v_res->>'language_source' <> 'chosen' then
      raise exception '228: the chosen language did not stick (% / %)', v_res->>'language', v_res->>'language_source';
    end if;
    if json_array_length(v_res->'channels') <> 1 then
      raise exception '228: an English-only place must be hidden from a Hindi pool';
    end if;
    v_res := public.promote_board(v_campaign, true);
    if json_array_length(v_res->'channels') <> 2 then
      raise exception '228: all languages must widen the list to both listed places';
    end if;

    v_res := public.promote_set_status(v_campaign, 'ch_' || v_any::text, 'discovered');
    if (v_res->>'created')::boolean is not true then
      raise exception '228: the first status must create the row';
    end if;
    perform public.promote_set_status(v_campaign, 'ch_' || v_any::text, 'posted');
    v_res := public.promote_set_status(v_campaign, 'ch_' || v_any::text, 'posted');
    if (v_res->>'created')::boolean or v_res->>'status' <> 'posted' or v_res->>'posted_at' is null then
      raise exception '228: posting twice must update one row, got %', v_res;
    end if;
    if (select count(*) from public.promotion_progress pp where pp.campaign_id = v_campaign) <> 1 then
      raise exception '228: posting twice must leave exactly one row';
    end if;
    v_res := public.promote_set_status(v_campaign, 'ch_' || v_any::text, 'discovered');
    if v_res->>'status' <> 'posted' then
      raise exception '228: opening a place again must not undo "posted"';
    end if;

    v_res := public.promote_add_my_channel('My probe group', 'https://t.me/promote_probe_group',
                                           'telegram', array[v_vertical], array['hi']);
    v_mine := (v_res->>'id')::uuid;
    perform public.promote_set_status(v_campaign, 'my_' || v_mine::text, 'requested');

    begin
      perform public.promote_add_my_channel('Plain web page', 'http://example.org/plain', 'website', '{}', '{}');
      raise exception '228: an http address must be refused';
    exception when others then
      if sqlerrm not like 'INSECURE_URL%' then raise; end if;
    end;

    v_res := public.promote_suggest_channel('Probe suggested place', 'telegram',
                                            'https://t.me/promote_probe_suggested', array[v_vertical],
                                            array['hi'], 'request', 'A busy study group');
    if v_res->>'state' <> 'pending' then
      raise exception '228: a suggestion must start pending';
    end if;

    v_res := public.promote_board(v_campaign, true);
    if json_array_length(v_res->'suggestions') <> 1 then
      raise exception '228: the suggester must see their own pending suggestion';
    end if;
    if json_array_length(v_res->'channels') <> 2 then
      raise exception '228: a pending suggestion must not be listed, and a retired place must not be shown';
    end if;
    if json_array_length(v_res->'my_channels') <> 1 then
      raise exception '228: the organiser must see their own channel';
    end if;

    -- The staff functions, as a non-admin: every statement runs, nothing is
    -- written, and the refusal is a scope refusal.
    begin
      perform public.promote_admin_list_channels(null, null, null, 'pending');
      raise exception '228: admin_list must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.promote_admin_save_channel(null, 'Probe staff place', 'forum',
        'https://staff.example.org/promote-probe', array[v_vertical], '{}', 'open', null, null,
        '{}'::jsonb, true, 100, null);
      raise exception '228: admin_save (create) must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.promote_admin_save_channel(v_any, 'Probe place for any language', 'forum',
        'https://forum.example.org/promote-probe-any', array[v_vertical], array['en'], 'request',
        'Ask the moderators', 'No links on Mondays', '{"hi": "{{title}} {{url}}"}'::jsonb, true, 200, 'probe edit');
      raise exception '228: admin_save (edit) must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.promote_admin_review_channel(v_any, 'reject', 'probe rejection');
      raise exception '228: admin_review must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.promote_admin_set_active(v_any, false, 'probe switch off');
      raise exception '228: admin_set_active must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    if not exists (
      select 1 from public.promotion_channels pc
       where pc.id = v_any and pc.is_active and pc.rejected_at is null
         and pc.sort_weight = 100 and cardinality(pc.languages) = 0
    ) then
      raise exception '228: a refused staff call changed the catalog';
    end if;

    -- ── A stranger ───────────────────────────────────────────────────
    perform set_config('request.jwt.claim.sub', v_other::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_other::text, 'role', 'authenticated')::text, true);
    begin
      perform public.promote_set_status(v_campaign, 'ch_' || v_any::text, 'declined');
      raise exception '228: a stranger must not record progress';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.promote_board(v_campaign, false);
      raise exception '228: a stranger must not read the board';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.promote_remove_my_channel(v_mine);
      raise exception '228: a stranger must not remove somebody else''s channel';
    exception when others then
      if sqlerrm not like 'NOT_FOUND%' then raise; end if;
    end;

    -- ── The visitor arrives through a place, then joins ──────────────
    perform set_config('request.jwt.claim.sub', v_visitor::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_visitor::text, 'role', 'authenticated')::text, true);
    v_res := public.promote_record_visit(v_campaign, 'ch_' || v_any::text);
    if (v_res->>'recorded')::boolean is not true then
      raise exception '228: the first visit must be recorded, got %', v_res;
    end if;
    v_res := public.promote_record_visit(v_campaign, 'ch_' || v_any::text);
    if v_res->>'reason' <> 'duplicate' then
      raise exception '228: a repeat visit inside the window must not count, got %', v_res;
    end if;
    v_res := public.promote_record_visit(v_campaign, 'ch_' || gen_random_uuid()::text);
    if v_res->>'reason' <> 'unknown_channel' then
      raise exception '228: an unknown place must not be recorded, got %', v_res;
    end if;
    insert into public.campaign_members (campaign_id, user_id) values (v_campaign, v_visitor);

    -- ── Signed out ───────────────────────────────────────────────────
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    v_res := public.promote_record_visit(v_campaign, 'my_' || v_mine::text);
    if (v_res->>'recorded')::boolean is not true then
      raise exception '228: a signed-out visit must be recorded, got %', v_res;
    end if;
    begin
      perform public.promote_board(v_campaign, false);
      raise exception '228: a signed-out caller must not read the board';
    exception when others then
      if sqlerrm not like 'UNAUTHENTICATED%' then raise; end if;
    end;

    -- ── Back to the organiser: attribution, and removal ──────────────
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
    v_res := public.promote_record_visit(v_campaign, 'ch_' || v_any::text);
    if v_res->>'reason' <> 'organiser' then
      raise exception '228: the organiser''s own visit must not count, got %', v_res;
    end if;
    v_res := public.promote_campaign_attribution(v_campaign);
    if (v_res->>'visits')::int <> 2 or (v_res->>'joins')::int <> 1 then
      raise exception '228: expected 2 visits and 1 attributed join, got %', v_res;
    end if;
    v_res := public.promote_board(v_campaign, false);
    if (v_res->'totals'->>'joins')::int <> 1 then
      raise exception '228: the board must carry the attributed join';
    end if;

    v_res := public.promote_remove_my_channel(v_mine);
    if exists (select 1 from public.promotion_progress pp where pp.my_channel_id = v_mine) then
      raise exception '228: removing a channel must remove its progress';
    end if;

    if v_hidden is null or v_en is null then
      raise exception '228: the fixture lost a place';
    end if;

    raise exception 'promote-probe-rollback';
  exception when others then
    if sqlerrm like 'promote-probe-rollback%' then
      raise notice '228: the Promote write path ran end to end and was rolled back';
    elsif v_stage = 'arrange' then
      -- A database where the fixture cannot be built must not report a
      -- working function as broken. Said out loud rather than passing.
      raise notice '228: Promote write-path probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '228:%' then
      raise;
    else
      raise exception '228: the Promote write path is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- And the rollback really happened: the flag is off and nothing was left.
do $$
declare
  v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enablePromoteChannels';
  if not found then raise exception '228: enablePromoteChannels was not created'; end if;
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '228: enablePromoteChannels must ship off (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not false or v_flag.mentor_enabled is not false
     or v_flag.anonymous_enabled is not false then
    raise exception '228: every audience must be explicitly off, not inherited';
  end if;
  if v_flag.is_connected is not true then
    raise exception '228: the flag must be marked connected - it has a runtime reader';
  end if;

  if exists (select 1 from public.promotion_channels)
     or exists (select 1 from public.promotion_my_channels)
     or exists (select 1 from public.promotion_campaign_settings)
     or exists (select 1 from public.promotion_progress)
     or exists (select 1 from public.promotion_visits) then
    raise exception '228: the probe left rows behind - the rollback did not take';
  end if;
end $$;
