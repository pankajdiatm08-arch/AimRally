-- ═══════════════════════════════════════════════════════════════════════
--  235 — CAMPAIGN DEMAND SIGNALS: PEOPLE ASKING, ELSEWHERE, FOR WHAT A POOL OFFERS
-- ═══════════════════════════════════════════════════════════════════════
--
--  The owner, 4 Oct 2026: "language means the posted message of potential
--  customer on different platform on different language but align to
--  organizer campaign."
--
--  Promote (228) answers "where could I share this pool?". This answers the
--  reverse: "who is already ASKING for it?" — a public post on Reddit, a
--  YouTube comment, a message in a Telegram or WhatsApp group, written in
--  Hindi, Bengali, Tamil, Telugu, Marathi, Urdu, Hinglish or English, that
--  asks for what the pool teaches. It is matched to the pool and shown to the
--  pool's organiser, with the reasons it matched and a "View original" link.
--
--  ── HOW A SIGNAL ARRIVES. NOTHING IS SCRAPED. ─────────────────────────
--
--    manual     the organiser (or staff) pastes a post's link and its words
--    import     staff import a CSV or JSON export a platform gave them
--    connector  an official API the organiser holds credentials for, through
--               an interface in `src/lib/demandSignals/connectors`. The
--               credentials are used for that one call and never stored —
--               there is no column in this file that could hold one.
--
--  The platform never opens the link. It never contacts anybody: the
--  organiser uses "View original" and decides what to do on the platform.
--
--  ── PRIVACY (DPDP ACT) ───────────────────────────────────────────────
--
--  Stored: the post's words (at most 500 characters), its https link, the
--  platform, the detected language, the matched terms and the score. NEVER
--  the poster's name, handle, phone or email: no column can hold one (asserted
--  below), the excerpt CHECK refuses phone/email/link shapes, and the link
--  CHECK refuses profile addresses and links that carry a handle. Signals are
--  deleted 90 days after they are stored; every status change is audited.
--
--  ── THE VOCABULARY IS DATA ───────────────────────────────────────────
--
--  The matcher knows no word that is not a row here:
--    demand_topic_concepts   what a pool can be about + its tracks
--    demand_topic_terms      every way of writing a concept, per language
--    demand_lexicon_terms    language markers, intent cues, schedule words …
--  Staff add, edit and switch off rows at runtime, audited. A new exam or a
--  new spelling is a row, never a deploy. The seed at the end of this file is
--  inserted once (`on conflict do nothing`) and is launch behaviour.
--
--  ⚠️  `search_synonyms` (111) IS REUSED, NOT EXTENDED. Its CHECK is ASCII-only
--      by design and `learning_text_canonicalized` applies every row to every
--      search query, so widening it would move search results. The server
--      applies its rows to a post read-only, before these tables are used.
--
--  ── THE FLAG ─────────────────────────────────────────────────────────
--
--  `enableCampaignDemandSignals` ships `rollout='none'`, every audience an
--  explicit false (125/178). Every signal function checks it FIRST, then
--  authority, then writes and audits. Vocabulary curation is configuration,
--  like `search_synonyms`, and is not gated on it — it has to be built before
--  organisers are switched on. Retention is not gated either: rows stored
--  while the flag was on are still deleted on time after it goes off.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  PURE VALIDATORS — `immutable`, resolved at create time, used in CHECKs.
--  The TypeScript twins (src/lib/demandSignals/urls.ts, privacy.ts) produce
--  values these accept; `demandSignals.test.ts` (pglite) runs one table of
--  cases through both.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.demand_signal_host_of(p_url text)
returns text
language sql immutable
as $$
  select lower(substring(p_url from '^https://([^/?#:]+)'));
$$;

create or replace function public.demand_signal_platform_of(p_url text)
returns text
language sql immutable
as $$
  select case
           when x.h is null then null
           when x.h = 'reddit.com' or x.h like '%.reddit.com' then 'reddit'
           when x.h = 'facebook.com' or x.h like '%.facebook.com' then 'facebook'
           when x.h in ('t.me', 'telegram.me') or x.h like '%.t.me' or x.h like '%.telegram.me' then 'telegram'
           when x.h in ('x.com', 'twitter.com') or x.h like '%.x.com' or x.h like '%.twitter.com' then 'x'
           when x.h = 'youtube.com' or x.h like '%.youtube.com' then 'youtube'
           when x.h = 'instagram.com' or x.h like '%.instagram.com' then 'instagram'
           when x.h = 'quora.com' or x.h like '%.quora.com' then 'quora'
           when x.h = 'linkedin.com' or x.h like '%.linkedin.com' then 'linkedin'
           when x.h in ('whatsapp.com', 'wa.me') or x.h like '%.whatsapp.com' then 'whatsapp'
           else 'web'
         end
    from (select public.demand_signal_host_of(p_url) as h) x;
$$;

comment on function public.demand_signal_platform_of(text) is
  'The platform an https address belongs to, by hostname. Mirrored by platformOfHost in src/lib/demandSignals/urls.ts.';

-- A link to a POST, never to a person: no handle, no profile, no shortener.
create or replace function public.demand_signal_url_ok(p_url text)
returns boolean
language sql immutable
as $$
  select p_url is not null
     and length(p_url) between 12 and 500
     and p_url ~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(/[^[:space:]]*)?$'
     and position('@' in p_url) = 0
     and p_url !~* '%40'
     and p_url !~* '^https://([a-z0-9-]+\.)*(wa\.me|bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|buff\.ly|is\.gd|cutt\.ly|rebrand\.ly|shorturl\.at|rb\.gy|tiny\.cc|lnkd\.in|fb\.me|fb\.watch|youtu\.be|redd\.it|amzn\.to)(/|$)'
     and p_url !~* '^https://([a-z0-9-]+\.)*reddit\.com/(u|user)/'
     and p_url !~* '^https://([a-z0-9-]+\.)*linkedin\.com/(in|pub|posts)/'
     and p_url !~* '^https://([a-z0-9-]+\.)*youtube\.com/(channel/|c/|user/)'
     and p_url !~* '^https://([a-z0-9-]+\.)*quora\.com/(profile/|[^/]+/answer/)'
     and (p_url !~* '^https://([a-z0-9-]+\.)*(x|twitter)\.com/' or p_url ~ '^https://x\.com/i/status/[0-9]{1,25}$')
     and (p_url !~* '^https://([a-z0-9-]+\.)*facebook\.com/'
          or p_url ~ '^https://www\.facebook\.com/groups/[A-Za-z0-9._-]{1,80}/posts/[0-9]{1,25}/(\?comment_id=[0-9]{1,25})?$')
     and (p_url !~* '^https://([a-z0-9-]+\.)*instagram\.com/'
          or p_url ~ '^https://www\.instagram\.com/(p|reel)/[A-Za-z0-9_-]{5,40}/$');
$$;

comment on function public.demand_signal_url_ok(text) is
  'A canonical https link to a public post: no userinfo, no shortener, no profile, no handle in the address. src/lib/demandSignals/urls.ts produces these.';

-- The excerpt carries words, never a way to reach the poster.
create or replace function public.demand_signal_text_clean(p_text text)
returns boolean
language sql immutable
as $$
  select p_text is not null
     and p_text !~* '[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+'
     and p_text !~* 'https?://'
     and p_text !~* '(^|[^a-z0-9])(www\.|wa\.me/|t\.me/)'
     and p_text !~ '(^|[^0-9])(\+?91[ -]?)?[6-9][0-9]{9}($|[^0-9])'
     and p_text !~ '(^|[^0-9])[6-9][0-9]{4}[ -][0-9]{5}($|[^0-9])'
     and p_text !~ '(^|[^0-9])[6-9][0-9]{2}[ -][0-9]{3}[ -][0-9]{4}($|[^0-9])'
     and p_text !~* '(^|[^a-z0-9_.@/])@[a-z0-9_]';
$$;

comment on function public.demand_signal_text_clean(text) is
  'No email address, no link, no @handle and no Indian phone number in its canonical shapes. The server strips these first (privacy.ts); this refuses any that got through.';

-- plpgsql: an explicit loop guarantees `->>` is never applied to a non-object.
create or replace function public.demand_signal_terms_ok(p_terms jsonb)
returns boolean
language plpgsql immutable
as $$
declare
  v_item  jsonb;
  v_count int := 0;
begin
  if p_terms is null or jsonb_typeof(p_terms) <> 'array' then
    return false;
  end if;
  for v_item in select e.value from jsonb_array_elements(p_terms) e loop
    v_count := v_count + 1;
    if jsonb_typeof(v_item) is distinct from 'object'
       or jsonb_typeof(v_item->'term') is distinct from 'string'
       or coalesce(length(v_item->>'term'), 0) not between 1 and 80
       or jsonb_typeof(v_item->'concept') is distinct from 'string'
       or coalesce(v_item->>'concept', '') !~ '^[a-z][a-z0-9_]{1,59}$'
       or jsonb_typeof(v_item->'label') is distinct from 'string'
       or coalesce(length(v_item->>'label'), 0) not between 1 and 80
       or coalesce(v_item->>'relation', 'same') not in ('same', 'related', 'implied') then
      return false;
    end if;
  end loop;
  return v_count between 1 and 20;
end;
$$;

create or replace function public.demand_vocab_keys_ok(p_keys text[])
returns boolean
language sql immutable
as $$
  select p_keys is not null
     and cardinality(p_keys) <= 12
     and not exists (select 1 from unnest(p_keys) k where k is null or k !~ '^[a-z0-9_]{1,60}$')
     and cardinality(p_keys) = (select count(distinct k) from unnest(p_keys) k);
$$;

create or replace function public.demand_vocab_term_ok(p_term text)
returns boolean
language sql immutable
as $$
  select p_term is not null
     and length(btrim(p_term)) between 1 and 80
     and p_term = btrim(p_term)
     and p_term !~ '[[:cntrl:]]';
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE VOCABULARY
-- ═══════════════════════════════════════════════════════════════════════
create table public.demand_topic_concepts (
  key        text primary key check (key ~ '^[a-z][a-z0-9_]{1,59}$'),
  label      text not null check (length(btrim(label)) between 2 and 80),
  kind       text not null check (kind in ('exam', 'subject', 'skill', 'topic', 'stage', 'generic')),
  families   text[] not null default '{}' check (public.demand_vocab_keys_ok(families)),
  implies    text[] not null default '{}' check (public.demand_vocab_keys_ok(implies)),
  verticals  text[] not null default '{}' check (public.demand_vocab_keys_ok(verticals)),
  active     boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.demand_topic_concepts is
  'What a pool can be about (an exam, subject, skill, topic, stage, or a generic want), its families, what it implies and the tracks that mean it. Data, edited by platform staff.';

create table public.demand_topic_terms (
  id            uuid primary key default gen_random_uuid(),
  concept_key   text not null references public.demand_topic_concepts(key) on update cascade on delete cascade,
  term          text not null check (public.demand_vocab_term_ok(term)),
  language_code text not null check (language_code in ('en', 'hi-Latn', 'hi', 'mr', 'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'ur', 'any')),
  active        boolean not null default true,
  created_by    uuid references public.profiles(id) on delete set null,
  updated_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.demand_topic_terms is
  'Every way of writing a concept, in any language and script. hi-Latn rows are compared through the romanised-Hindi key, so one spelling covers its variants.';

create unique index idx_demand_topic_terms_unique on public.demand_topic_terms (concept_key, lower(term));

create table public.demand_lexicon_terms (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in (
                  'hinglish', 'english', 'hindi_marker', 'marathi_marker', 'seeking', 'offering', 'urgency',
                  'opt_out', 'schedule', 'mode', 'level', 'negation', 'language_name', 'lang_only',
                  'lang_preferred', 'lang_locative', 'currency', 'name_intro', 'contact_cue', 'ambiguous',
                  'ambiguous_needs', 'ambiguous_against', 'ambiguous_acronym')),
  term          text not null check (public.demand_vocab_term_ok(term)),
  value         text check (value is null or value ~ '^[a-z0-9_-]{1,60}$'),
  weight        numeric(4, 2) not null default 1 check (weight between 0 and 5),
  language_code text not null check (language_code in ('en', 'hi-Latn', 'hi', 'mr', 'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'ur', 'any')),
  active        boolean not null default true,
  created_by    uuid references public.profiles(id) on delete set null,
  updated_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.demand_lexicon_terms is
  'Word lists that are not topics: language markers, intent and urgency cues, schedule and level words, language names, opt-out phrases. Data, edited by platform staff.';

create unique index idx_demand_lexicon_terms_unique on public.demand_lexicon_terms (kind, lower(term), coalesce(value, ''));

create trigger trg_touch_demand_topic_concepts before update on public.demand_topic_concepts
  for each row execute function public.touch_updated_at();
create trigger trg_touch_demand_topic_terms before update on public.demand_topic_terms
  for each row execute function public.touch_updated_at();
create trigger trg_touch_demand_lexicon_terms before update on public.demand_lexicon_terms
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  THE SIGNALS
-- ═══════════════════════════════════════════════════════════════════════
create table public.campaign_demand_imports (
  id             uuid primary key default gen_random_uuid(),
  campaign_id    uuid not null references public.campaigns(id) on delete cascade,
  method         text not null check (method in ('import', 'connector')),
  connector      text check (connector is null or connector ~ '^[a-z0-9_]{2,40}$'),
  -- `partial` when some sources failed and others did not: never reported
  -- as a success it was not (owner's #123).
  status         text not null check (status in ('succeeded', 'partial', 'failed')),
  received       int not null default 0 check (received between 0 and 100000),
  added          int not null default 0 check (added >= 0),
  duplicates     int not null default 0 check (duplicates >= 0),
  not_relevant   int not null default 0 check (not_relevant >= 0),
  refused        int not null default 0 check (refused >= 0),
  -- One entry per source: {source, ok, fetched, cursor, error}. Counts and
  -- error sentences only — never a credential.
  source_results jsonb not null default '[]'::jsonb
                 check (jsonb_typeof(source_results) = 'array' and pg_column_size(source_results) <= 20000),
  run_by         uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),

  constraint campaign_demand_imports_connector_named check ((method = 'connector') = (connector is not null))
);

comment on table public.campaign_demand_imports is
  'One row per staff import or connector run: how many posts arrived, were added, were duplicates, were not relevant or were refused, and how each source did.';

create index idx_campaign_demand_imports_campaign on public.campaign_demand_imports (campaign_id, created_at desc);

create table public.campaign_demand_signals (
  id                  uuid primary key default gen_random_uuid(),
  campaign_id         uuid not null references public.campaigns(id) on delete cascade,
  platform            text not null check (platform in ('reddit', 'facebook', 'telegram', 'whatsapp', 'x', 'youtube',
                                                        'instagram', 'quora', 'linkedin', 'web')),
  source_url          text check (source_url is null or public.demand_signal_url_ok(source_url)),
  source_host         text,
  source_external_id  text check (source_external_id is null or source_external_id ~ '^[A-Za-z0-9:_./-]{1,120}$'),
  text_key            text not null check (text_key ~ '^[0-9a-f]{32}$'),
  excerpt             text not null check (length(btrim(excerpt)) between 8 and 500 and public.demand_signal_text_clean(excerpt)),
  language            text not null check (language in ('hi', 'hi-Latn', 'mr', 'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml',
                                                        'or', 'ur', 'en', 'und')),
  language_confidence text not null check (language_confidence in ('high', 'low')),
  script              text not null check (script in ('Deva', 'Beng', 'Taml', 'Telu', 'Gujr', 'Guru', 'Knda', 'Mlym',
                                                      'Orya', 'Arab', 'Latn', 'none')),
  -- The language somebody asks to be TAUGHT in, kept apart from the language
  -- the post is written in (owner's #14).
  requested_language  text check (requested_language is null or requested_language in
                                  ('hi', 'en', 'bn', 'ta', 'te', 'mr', 'ur', 'gu', 'pa', 'kn', 'ml', 'or')),
  intent              text not null check (intent in ('seeking', 'offering', 'unclear')),
  matched_terms       jsonb not null check (public.demand_signal_terms_ok(matched_terms)),
  score               smallint not null check (score between 1 and 100),
  score_parts         jsonb not null default '{}'::jsonb
                      check (jsonb_typeof(score_parts) = 'object' and pg_column_size(score_parts) <= 8000),
  -- The poster's own "do not contact": a signal marked so cannot be marked
  -- contacted (owner's #102/#110).
  opt_out             boolean not null default false,
  posted_at           timestamptz,
  entry_method        text not null check (entry_method in ('manual', 'import', 'connector')),
  connector           text check (connector is null or connector ~ '^[a-z0-9_]{2,40}$'),
  import_id           uuid references public.campaign_demand_imports(id) on delete set null,
  status              text not null default 'new' check (status in ('new', 'contacted', 'joined', 'dismissed')),
  status_changed_at   timestamptz,
  status_changed_by   uuid references public.profiles(id) on delete set null,
  -- Reported by a person; the platform never opens the link to check.
  source_status       text not null default 'unverified' check (source_status in ('unverified', 'removed')),
  source_status_at    timestamptz,
  -- WHO ADDED IT on this platform — the organiser or staff, never the poster.
  added_by            uuid references public.profiles(id) on delete set null,
  seen_count          int not null default 1 check (seen_count between 1 and 100000),
  last_seen_at        timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  expires_at          timestamptz not null default (now() + interval '90 days'),

  -- WhatsApp messages have no public address; everything else must have one.
  constraint campaign_demand_signals_link_rule check (source_url is not null or platform = 'whatsapp'),
  constraint campaign_demand_signals_link_matches check (
    source_url is null
    or (source_host = public.demand_signal_host_of(source_url) and platform = public.demand_signal_platform_of(source_url))),
  constraint campaign_demand_signals_retention check (expires_at <= created_at + interval '90 days'),
  constraint campaign_demand_signals_connector_named check ((entry_method = 'connector') = (connector is not null)),
  constraint campaign_demand_signals_status_time check (status = 'new' or status_changed_at is not null),
  constraint campaign_demand_signals_posted_sane check (posted_at is null or posted_at <= created_at + interval '1 day')
);

comment on table public.campaign_demand_signals is
  'A public post by a potential learner, in any language, matched to a pool and shown to its organiser. Holds the words (<=500 chars), the link, the platform, the detected language, matched terms and score — never the poster''s name, handle, phone or email. Deleted 90 days after it is stored.';

-- One signal per post per pool: the same link added twice is "seen twice".
create unique index idx_campaign_demand_signals_link
  on public.campaign_demand_signals (campaign_id, source_url) where source_url is not null;
create unique index idx_campaign_demand_signals_text
  on public.campaign_demand_signals (campaign_id, platform, text_key) where source_url is null;
create index idx_campaign_demand_signals_board on public.campaign_demand_signals (campaign_id, expires_at);
create index idx_campaign_demand_signals_expiry on public.campaign_demand_signals (expires_at);
create index idx_campaign_demand_signals_added_by on public.campaign_demand_signals (added_by, created_at desc);

-- ═══════════════════════════════════════════════════════════════════════
--  HELPERS
-- ═══════════════════════════════════════════════════════════════════════

-- Named inside the policy below, so it KEEPS its grant to `authenticated`
-- (206: revoking a policy helper breaks RLS rather than tightening it). The
-- same rule as promote_is_organizer (228) and faq_author_role (214), written
-- out again so this module does not depend on Promote's.
create or replace function public.demand_signal_is_organizer(p_campaign_id uuid)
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

-- Internal: one signal as every reader sees it.
create or replace function public.demand_signal_row_json(p_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
           'id', s.id, 'campaign_id', s.campaign_id, 'platform', s.platform,
           'source_url', s.source_url, 'source_host', s.source_host, 'source_external_id', s.source_external_id,
           'excerpt', s.excerpt, 'language', s.language, 'language_confidence', s.language_confidence,
           'script', s.script, 'requested_language', s.requested_language, 'intent', s.intent,
           'matched_terms', s.matched_terms, 'score', s.score, 'score_parts', s.score_parts,
           'opt_out', s.opt_out, 'posted_at', s.posted_at, 'entry_method', s.entry_method,
           'connector', s.connector, 'import_id', s.import_id, 'status', s.status,
           'status_changed_at', s.status_changed_at, 'source_status', s.source_status,
           'source_status_at', s.source_status_at, 'seen_count', s.seen_count,
           'last_seen_at', s.last_seen_at, 'created_at', s.created_at, 'expires_at', s.expires_at,
           'added_by_me', (s.added_by is not null and s.added_by = auth.uid()))
    from public.campaign_demand_signals s
   where s.id = p_id;
$$;

-- Internal: the role an audit row records for the caller.
create or replace function public.demand_signal_actor_role(p_campaign_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
           when p_campaign_id is not null and public.demand_signal_is_organizer(p_campaign_id)
             then coalesce((select case when p.active_role in ('learner', 'mentor') then p.active_role end
                              from public.profiles p where p.id = auth.uid()), 'learner')
           when public.has_scope('platform') then 'admin'
           else 'learner'
         end;
$$;

-- Internal: retention for one pool, run before every write to it. Audited
-- when it removes anything. The scheduled sweep is `demand_signals_purge_expired`.
create or replace function public.demand_signals_purge_campaign(p_campaign_id uuid)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_count integer;
begin
  with gone as (
    delete from public.campaign_demand_signals s
     where s.campaign_id = p_campaign_id and s.expires_at <= now()
    returning s.id
  )
  select count(*)::integer into v_count from gone;

  if v_count > 0 then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (null, 'system', 'demand_signal.retention_purged', 'campaign', p_campaign_id::text,
            jsonb_build_object('purged', v_count, 'retention_days', 90));
  end if;
  return v_count;
end;
$$;

-- Internal: validate one signal and store it, or count it as seen again.
-- Every write path — one paste, a staff import, a connector run — goes
-- through here, so none can skip a rule another must pass.
create or replace function public.demand_signal_insert(
  p_campaign_id uuid,
  p_signal      jsonb,
  p_method      text,
  p_connector   text,
  p_import_id   uuid,
  p_actor       uuid
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_platform  text;
  v_url       text;
  v_excerpt   text;
  v_language  text;
  v_conf      text;
  v_script    text;
  v_requested text;
  v_intent    text;
  v_terms     jsonb;
  v_score     integer;
  v_parts     jsonb;
  v_opt_out   boolean;
  v_posted    timestamptz;
  v_external  text;
  v_text_key  text;
  v_existing  uuid;
  v_id        uuid;
  v_seen      integer;
begin
  if p_signal is null or jsonb_typeof(p_signal) <> 'object' then
    raise exception 'VALIDATION_FAILED: a signal is an object';
  end if;

  v_platform  := lower(btrim(coalesce(p_signal->>'platform', '')));
  v_url       := nullif(btrim(coalesce(p_signal->>'source_url', '')), '');
  v_excerpt   := btrim(coalesce(p_signal->>'excerpt', ''));
  v_language  := coalesce(p_signal->>'language', '');
  v_conf      := coalesce(p_signal->>'language_confidence', '');
  v_script    := coalesce(p_signal->>'script', '');
  v_requested := nullif(p_signal->>'requested_language', '');
  v_intent    := coalesce(p_signal->>'intent', '');
  v_terms     := coalesce(p_signal->'matched_terms', 'null'::jsonb);
  v_parts     := coalesce(p_signal->'score_parts', '{}'::jsonb);
  v_external  := nullif(p_signal->>'source_external_id', '');

  if v_platform not in ('reddit', 'facebook', 'telegram', 'whatsapp', 'x', 'youtube', 'instagram', 'quora', 'linkedin', 'web') then
    raise exception 'VALIDATION_FAILED: unknown platform';
  end if;
  if v_url is null and v_platform <> 'whatsapp' then
    raise exception 'VALIDATION_FAILED: a post needs its link; only a WhatsApp message may be added without one';
  end if;
  if v_url is not null then
    if not public.demand_signal_url_ok(v_url) then
      raise exception 'VALIDATION_FAILED: that is not a link to a public post (profiles, shorteners and handles are refused)';
    end if;
    if public.demand_signal_platform_of(v_url) <> v_platform then
      raise exception 'VALIDATION_FAILED: the platform does not match the link';
    end if;
  end if;
  if length(v_excerpt) not between 8 and 500 then
    raise exception 'VALIDATION_FAILED: an excerpt is between 8 and 500 characters';
  end if;
  if not public.demand_signal_text_clean(v_excerpt) then
    raise exception 'CONTACT_DETAILS_NOT_ALLOWED: the excerpt still contains a link, a handle, an email address or a phone number';
  end if;
  if v_language not in ('hi', 'hi-Latn', 'mr', 'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'ur', 'en', 'und')
     or v_conf not in ('high', 'low')
     or v_script not in ('Deva', 'Beng', 'Taml', 'Telu', 'Gujr', 'Guru', 'Knda', 'Mlym', 'Orya', 'Arab', 'Latn', 'none') then
    raise exception 'VALIDATION_FAILED: unknown language, confidence or script';
  end if;
  if v_requested is not null and v_requested not in ('hi', 'en', 'bn', 'ta', 'te', 'mr', 'ur', 'gu', 'pa', 'kn', 'ml', 'or') then
    raise exception 'VALIDATION_FAILED: unknown requested language';
  end if;
  if v_intent not in ('seeking', 'offering', 'unclear') then
    raise exception 'VALIDATION_FAILED: unknown intent';
  end if;
  if not public.demand_signal_terms_ok(v_terms) then
    raise exception 'VALIDATION_FAILED: a signal needs between one and twenty matched terms';
  end if;
  if jsonb_typeof(v_parts) <> 'object' or pg_column_size(v_parts) > 8000 then
    raise exception 'VALIDATION_FAILED: score parts are a small object';
  end if;
  if v_external is not null and v_external !~ '^[A-Za-z0-9:_./-]{1,120}$' then
    raise exception 'VALIDATION_FAILED: unreadable external id';
  end if;
  if jsonb_typeof(p_signal->'score') is distinct from 'number' then
    raise exception 'VALIDATION_FAILED: a score is a whole number from 1 to 100';
  end if;
  v_score := (p_signal->>'score')::numeric::integer;
  if v_score not between 1 and 100 then
    raise exception 'VALIDATION_FAILED: a score is a whole number from 1 to 100';
  end if;
  if p_signal ? 'opt_out' and jsonb_typeof(p_signal->'opt_out') is distinct from 'boolean' then
    raise exception 'VALIDATION_FAILED: opt_out is true or false';
  end if;
  v_opt_out := coalesce((p_signal->>'opt_out')::boolean, false);

  if nullif(p_signal->>'posted_at', '') is not null then
    begin
      v_posted := (p_signal->>'posted_at')::timestamptz;
    exception when others then
      raise exception 'VALIDATION_FAILED: the posted date could not be read';
    end;
    if v_posted > now() + interval '1 day' or v_posted < now() - interval '10 years' then
      raise exception 'VALIDATION_FAILED: the posted date is not plausible';
    end if;
  end if;

  v_text_key := md5(lower(regexp_replace(v_excerpt, '\s+', ' ', 'g')));

  if v_url is not null then
    select s.id into v_existing from public.campaign_demand_signals s
     where s.campaign_id = p_campaign_id and s.source_url = v_url;
  else
    select s.id into v_existing from public.campaign_demand_signals s
     where s.campaign_id = p_campaign_id and s.source_url is null
       and s.platform = v_platform and s.text_key = v_text_key;
  end if;

  if v_existing is not null then
    update public.campaign_demand_signals s
       set seen_count = least(s.seen_count + 1, 100000), last_seen_at = now()
     where s.id = v_existing
    returning s.id, s.seen_count into v_id, v_seen;
    return json_build_object('id', v_id, 'created', false, 'seen_count', v_seen);
  end if;

  insert into public.campaign_demand_signals
    (campaign_id, platform, source_url, source_host, source_external_id, text_key, excerpt, language,
     language_confidence, script, requested_language, intent, matched_terms, score, score_parts, opt_out,
     posted_at, entry_method, connector, import_id, added_by)
  values
    (p_campaign_id, v_platform, v_url, public.demand_signal_host_of(v_url), v_external, v_text_key, v_excerpt,
     v_language, v_conf, v_script, v_requested, v_intent, v_terms, v_score, v_parts, v_opt_out,
     v_posted, p_method, p_connector, p_import_id, p_actor)
  returning id, seen_count into v_id, v_seen;

  return json_build_object('id', v_id, 'created', true, 'seen_count', v_seen);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny, one `for select` policy per table, no write policy.
--
--  ⚠️  EVERY WRITE IS A SECURITY-DEFINER FUNCTION BELOW. A direct `.update()`
--      matches zero rows (the 182 lesson) instead of skipping a rule.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.demand_topic_concepts    enable row level security;
alter table public.demand_topic_terms       enable row level security;
alter table public.demand_lexicon_terms     enable row level security;
alter table public.campaign_demand_imports  enable row level security;
alter table public.campaign_demand_signals  enable row level security;

-- The vocabulary is read by everyone through `demand_vocab_snapshot`, which
-- leaves out who wrote each row. Direct reads are for staff.
create policy demand_topic_concepts_staff_read on public.demand_topic_concepts
  for select to authenticated using (public.has_scope('platform'));
create policy demand_topic_terms_staff_read on public.demand_topic_terms
  for select to authenticated using (public.has_scope('platform'));
create policy demand_lexicon_terms_staff_read on public.demand_lexicon_terms
  for select to authenticated using (public.has_scope('platform'));

-- A pool's signals: its organiser and platform staff. Never another
-- organiser (owner's #107), and never once they have expired.
create policy campaign_demand_signals_organiser_read on public.campaign_demand_signals
  for select to authenticated
  using (expires_at > now()
         and (public.demand_signal_is_organizer(campaign_id) or public.has_scope('platform')));

create policy campaign_demand_imports_organiser_read on public.campaign_demand_imports
  for select to authenticated
  using (public.demand_signal_is_organizer(campaign_id) or public.has_scope('platform'));

-- ═══════════════════════════════════════════════════════════════════════
--  THE ORGANISER'S BOARD
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.demand_signals_board(p_campaign_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid         uuid := auth.uid();
  v_campaign    public.campaigns%rowtype;
  v_organiser   boolean;
  v_staff       boolean;
  v_signals     json;
  v_counts      json;
  v_imports     json;
  v_calibration json;
begin
  if not public.flag_on_for_me('enableCampaignDemandSignals') then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such pool'; end if;

  v_organiser := public.demand_signal_is_organizer(p_campaign_id);
  v_staff := public.has_scope('platform');
  if not v_organiser and not v_staff then
    raise exception 'FORBIDDEN: only this pool''s organiser sees who is asking for it';
  end if;

  select coalesce(json_agg(public.demand_signal_row_json(s.id)
           order by (s.status = 'dismissed'), s.score desc, coalesce(s.posted_at, s.created_at) desc, s.id), '[]'::json)
    into v_signals
    from public.campaign_demand_signals s
   where s.campaign_id = p_campaign_id and s.expires_at > now();

  select json_build_object(
           'total', count(*),
           'new', count(*) filter (where s.status = 'new'),
           'contacted', count(*) filter (where s.status = 'contacted'),
           'joined', count(*) filter (where s.status = 'joined'),
           'dismissed', count(*) filter (where s.status = 'dismissed'))
    into v_counts
    from public.campaign_demand_signals s
   where s.campaign_id = p_campaign_id and s.expires_at > now();

  select coalesce(json_agg(json_build_object(
           'id', i.id, 'method', i.method, 'connector', i.connector, 'status', i.status,
           'received', i.received, 'added', i.added, 'duplicates', i.duplicates,
           'not_relevant', i.not_relevant, 'refused', i.refused,
           'source_results', i.source_results, 'created_at', i.created_at)
           order by i.created_at desc, i.id), '[]'::json)
    into v_imports
    from (select * from public.campaign_demand_imports x
           where x.campaign_id = p_campaign_id
           order by x.created_at desc limit 5) i;

  -- How each band has actually turned out: predicted strength against what
  -- the organiser recorded (owner's #101).
  select coalesce(json_agg(json_build_object('band', b.band, 'total', b.total, 'contacted', b.contacted,
                                              'joined', b.joined, 'dismissed', b.dismissed) order by b.ord), '[]'::json)
    into v_calibration
    from (
      select case when s.score >= 65 then 'strong' when s.score >= 40 then 'good' else 'weak' end as band,
             case when s.score >= 65 then 1 when s.score >= 40 then 2 else 3 end as ord,
             count(*) as total,
             count(*) filter (where s.status = 'contacted') as contacted,
             count(*) filter (where s.status = 'joined') as joined,
             count(*) filter (where s.status = 'dismissed') as dismissed
        from public.campaign_demand_signals s
       where s.campaign_id = p_campaign_id and s.expires_at > now()
       group by 1, 2
    ) b;

  return json_build_object(
    'campaign', json_build_object(
      'id', v_campaign.id, 'title', v_campaign.title, 'description', v_campaign.description,
      'mentor_outline', v_campaign.mentor_outline, 'vertical_key', v_campaign.vertical_key,
      'status', v_campaign.status, 'has_partner', v_campaign.mentor_id is not null),
    'can_manage', v_organiser,
    'read_only', not v_organiser,
    'role', case when v_campaign.originator_id = v_uid then 'originator'
                 when v_organiser then 'partner' else 'staff' end,
    'signals', v_signals,
    'counts', v_counts,
    'imports', v_imports,
    'calibration', v_calibration,
    'retention_days', 90);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  WRITES. Flag first, then authority, then the write, then the audit row.
--  None takes a user id: the caller is always auth.uid().
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.demand_signal_add(p_campaign_id uuid, p_signal jsonb)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_campaign  public.campaigns%rowtype;
  v_organiser boolean;
  v_staff     boolean;
  v_recent    integer;
  v_result    json;
  v_id        uuid;
begin
  if not public.flag_on_for_me('enableCampaignDemandSignals') then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such pool'; end if;
  v_organiser := public.demand_signal_is_organizer(p_campaign_id);
  v_staff := public.has_scope('platform');
  if not v_organiser and not v_staff then
    raise exception 'FORBIDDEN: only this pool''s organiser records who is asking for it';
  end if;
  if v_campaign.status in ('expired', 'cancelled') then
    raise exception 'CAMPAIGN_CLOSED: this pool is over';
  end if;

  select count(*) into v_recent
    from public.campaign_demand_signals s
   where s.added_by = v_uid and s.entry_method = 'manual' and s.created_at > now() - interval '1 day';
  if v_recent >= 100 then
    raise exception 'RATE_LIMITED: at most one hundred posts a day';
  end if;

  perform public.demand_signals_purge_campaign(p_campaign_id);

  v_result := public.demand_signal_insert(p_campaign_id, p_signal, 'manual', null, null, v_uid);
  v_id := (v_result->>'id')::uuid;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, public.demand_signal_actor_role(p_campaign_id),
          case when (v_result->>'created')::boolean then 'demand_signal.added' else 'demand_signal.seen_again' end,
          'campaign_demand_signal', v_id::text,
          jsonb_build_object('campaign_id', p_campaign_id, 'platform', p_signal->>'platform',
                             'language', p_signal->>'language', 'score', p_signal->'score',
                             'seen_count', (v_result->>'seen_count')::int));

  return json_build_object('created', (v_result->>'created')::boolean, 'signal', public.demand_signal_row_json(v_id));
end;
$$;

create or replace function public.demand_signal_import(
  p_campaign_id uuid,
  p_method      text,
  p_connector   text,
  p_signals     jsonb,
  p_summary     jsonb
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid          uuid := auth.uid();
  v_method       text := lower(btrim(coalesce(p_method, '')));
  v_connector    text := nullif(lower(btrim(coalesce(p_connector, ''))), '');
  v_campaign     public.campaigns%rowtype;
  v_organiser    boolean;
  v_staff        boolean;
  v_recent       integer;
  v_sources      jsonb := coalesce(p_summary->'source_results', '[]'::jsonb);
  v_received     integer;
  v_not_relevant integer;
  v_refused      integer;
  v_status       text;
  v_import       uuid;
  v_item         jsonb;
  v_result       json;
  v_added        integer := 0;
  v_dupes        integer := 0;
begin
  if not public.flag_on_for_me('enableCampaignDemandSignals') then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if v_method not in ('import', 'connector') then
    raise exception 'VALIDATION_FAILED: an import is a staff import or a connector run';
  end if;

  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such pool'; end if;
  v_organiser := public.demand_signal_is_organizer(p_campaign_id);
  v_staff := public.has_scope('platform');
  -- A platform export is staff work; a connector run may be the organiser's own.
  if v_method = 'import' and not v_staff then
    raise exception 'FORBIDDEN: imports are made by platform staff';
  end if;
  if v_method = 'connector' and not v_organiser and not v_staff then
    raise exception 'FORBIDDEN: only this pool''s organiser brings in posts for it';
  end if;
  if v_campaign.status in ('expired', 'cancelled') then
    raise exception 'CAMPAIGN_CLOSED: this pool is over';
  end if;

  if (v_method = 'connector') <> (v_connector is not null) then
    raise exception 'VALIDATION_FAILED: a connector run names its connector, and an import does not';
  end if;
  if v_connector is not null and v_connector !~ '^[a-z0-9_]{2,40}$' then
    raise exception 'VALIDATION_FAILED: unknown connector';
  end if;
  if p_signals is null or jsonb_typeof(p_signals) <> 'array' or jsonb_array_length(p_signals) > 200 then
    raise exception 'VALIDATION_FAILED: at most two hundred posts at a time';
  end if;
  if p_summary is null or jsonb_typeof(p_summary) <> 'object'
     or jsonb_typeof(v_sources) <> 'array' or jsonb_array_length(v_sources) > 20 then
    raise exception 'VALIDATION_FAILED: unreadable run summary';
  end if;
  begin
    v_received := coalesce((p_summary->>'received')::integer, jsonb_array_length(p_signals));
    v_not_relevant := coalesce((p_summary->>'not_relevant')::integer, 0);
    v_refused := coalesce((p_summary->>'refused')::integer, 0);
  exception when others then
    raise exception 'VALIDATION_FAILED: unreadable run summary';
  end;
  if v_received < 0 or v_not_relevant < 0 or v_refused < 0 or v_received > 100000 then
    raise exception 'VALIDATION_FAILED: unreadable run summary';
  end if;

  select count(*) into v_recent
    from public.campaign_demand_imports i
   where i.campaign_id = p_campaign_id and i.created_at > now() - interval '1 day';
  if v_recent >= 20 then
    raise exception 'RATE_LIMITED: at most twenty imports a day for one pool';
  end if;

  -- Honest status: a run where some sources failed is PARTIAL, never "all
  -- succeeded" (owner's #123); one where every source failed is FAILED.
  v_status := case
    when not exists (select 1 from jsonb_array_elements(v_sources) e where (e.value->>'ok') = 'false') then 'succeeded'
    when exists (select 1 from jsonb_array_elements(v_sources) e where (e.value->>'ok') = 'true') then 'partial'
    else 'failed'
  end;

  perform public.demand_signals_purge_campaign(p_campaign_id);

  insert into public.campaign_demand_imports
    (campaign_id, method, connector, status, received, not_relevant, refused, source_results, run_by)
  values
    (p_campaign_id, v_method, v_connector, v_status, v_received, v_not_relevant, v_refused, v_sources, v_uid)
  returning id into v_import;

  for v_item in select e.value from jsonb_array_elements(p_signals) e loop
    v_result := public.demand_signal_insert(p_campaign_id, v_item, v_method, v_connector, v_import, v_uid);
    if (v_result->>'created')::boolean then v_added := v_added + 1; else v_dupes := v_dupes + 1; end if;
  end loop;

  update public.campaign_demand_imports i
     set added = v_added, duplicates = v_dupes
   where i.id = v_import;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, public.demand_signal_actor_role(p_campaign_id), 'demand_signal.imported',
          'campaign_demand_import', v_import::text,
          jsonb_build_object('campaign_id', p_campaign_id, 'method', v_method, 'connector', v_connector,
                             'status', v_status, 'received', v_received, 'added', v_added,
                             'duplicates', v_dupes, 'not_relevant', v_not_relevant, 'refused', v_refused));

  return json_build_object(
    'import_id', v_import, 'status', v_status, 'received', v_received, 'added', v_added,
    'duplicates', v_dupes, 'not_relevant', v_not_relevant, 'refused', v_refused, 'source_results', v_sources);
end;
$$;

-- The organiser's own record of what they did. Staff may only DISMISS, with
-- a reason — moderation, not somebody's outreach.
create or replace function public.demand_signal_set_status(
  p_signal_id uuid,
  p_status    text,
  p_reason    text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_status    text := lower(btrim(coalesce(p_status, '')));
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row       public.campaign_demand_signals%rowtype;
  v_organiser boolean;
  v_staff     boolean;
begin
  if not public.flag_on_for_me('enableCampaignDemandSignals') then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if v_status not in ('new', 'contacted', 'joined', 'dismissed') then
    raise exception 'VALIDATION_FAILED: a status is new, contacted, joined or dismissed';
  end if;
  if v_reason is not null and length(v_reason) > 300 then
    raise exception 'VALIDATION_FAILED: a reason is at most 300 characters';
  end if;

  select * into v_row from public.campaign_demand_signals s where s.id = p_signal_id and s.expires_at > now();
  if not found then raise exception 'NOT_FOUND: no such signal'; end if;

  v_organiser := public.demand_signal_is_organizer(v_row.campaign_id);
  v_staff := public.has_scope('platform');
  if not v_organiser and not v_staff then
    raise exception 'FORBIDDEN: only this pool''s organiser records what happened';
  end if;
  if not v_organiser then
    if v_status <> 'dismissed' then
      raise exception 'FORBIDDEN: staff may only dismiss a signal';
    end if;
    if v_reason is null or length(v_reason) < 3 then
      raise exception 'REASON_REQUIRED: say why this is being dismissed';
    end if;
  end if;
  if v_status = 'contacted' and v_row.opt_out then
    raise exception 'CONFLICT: the poster asked not to be contacted';
  end if;

  if v_row.status = v_status then
    return public.demand_signal_row_json(v_row.id);
  end if;

  update public.campaign_demand_signals s
     set status = v_status, status_changed_at = now(), status_changed_by = v_uid
   where s.id = v_row.id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, public.demand_signal_actor_role(v_row.campaign_id), 'demand_signal.status_changed',
          'campaign_demand_signal', v_row.id::text, v_reason,
          jsonb_build_object('campaign_id', v_row.campaign_id, 'from', v_row.status, 'to', v_status));

  return public.demand_signal_row_json(v_row.id);
end;
$$;

-- "The original is gone." Reported by a person — nothing here opens the link.
create or replace function public.demand_signal_set_source_status(p_signal_id uuid, p_source_status text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_status text := lower(btrim(coalesce(p_source_status, '')));
  v_row    public.campaign_demand_signals%rowtype;
begin
  if not public.flag_on_for_me('enableCampaignDemandSignals') then raise exception 'FEATURE_DISABLED'; end if;
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if v_status not in ('unverified', 'removed') then
    raise exception 'VALIDATION_FAILED: the original is either there or removed';
  end if;

  select * into v_row from public.campaign_demand_signals s where s.id = p_signal_id and s.expires_at > now();
  if not found then raise exception 'NOT_FOUND: no such signal'; end if;
  if not public.demand_signal_is_organizer(v_row.campaign_id) and not public.has_scope('platform') then
    raise exception 'FORBIDDEN: only this pool''s organiser records that';
  end if;
  if v_row.source_url is null then
    raise exception 'VALIDATION_FAILED: this message never had a public link';
  end if;
  if v_row.source_status = v_status then
    return public.demand_signal_row_json(v_row.id);
  end if;

  update public.campaign_demand_signals s
     set source_status = v_status, source_status_at = now()
   where s.id = v_row.id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, public.demand_signal_actor_role(v_row.campaign_id), 'demand_signal.source_status_changed',
          'campaign_demand_signal', v_row.id::text,
          jsonb_build_object('campaign_id', v_row.campaign_id, 'from', v_row.source_status, 'to', v_status));

  return public.demand_signal_row_json(v_row.id);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  STAFF: EVERY POOL'S SIGNALS, IMPORTS AND CALIBRATION. `platform` scope.
--
--  ⚠️  THE SCOPE CHECK IS INSIDE THE STATEMENTS (214/228's pattern), so the
--      function sweep — unauthenticated and as a plain learner — compiles
--      every statement; `require_scope` is called last, for its error only.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.demand_signals_admin_list(
  p_campaign_id uuid default null,
  p_platform    text default null,
  p_language    text default null,
  p_status      text default null
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_allowed     boolean;
  v_platform    text := nullif(lower(btrim(coalesce(p_platform, ''))), '');
  v_language    text := nullif(btrim(coalesce(p_language, '')), '');
  v_status      text := nullif(lower(btrim(coalesce(p_status, ''))), '');
  v_signals     json;
  v_pools       json;
  v_imports     json;
  v_calibration json;
begin
  if not public.flag_on_for_me('enableCampaignDemandSignals') then raise exception 'FEATURE_DISABLED'; end if;
  v_allowed := public.has_scope('platform');
  if v_status is not null and v_status not in ('new', 'contacted', 'joined', 'dismissed') then
    raise exception 'VALIDATION_FAILED: unknown status filter';
  end if;

  select coalesce(json_agg(x.j order by x.score desc, x.created_at desc, x.id), '[]'::json)
    into v_signals
    from (
      select s.id, s.score, s.created_at,
             (public.demand_signal_row_json(s.id)::jsonb || jsonb_build_object('campaign_title', c.title))::json as j
        from public.campaign_demand_signals s
        join public.campaigns c on c.id = s.campaign_id
       where v_allowed
         and s.expires_at > now()
         and (p_campaign_id is null or s.campaign_id = p_campaign_id)
         and (v_platform is null or s.platform = v_platform)
         and (v_language is null or s.language = v_language)
         and (v_status is null or s.status = v_status)
       order by s.score desc, s.created_at desc, s.id
       limit 200
    ) x;

  select coalesce(json_agg(json_build_object(
           'id', p.id, 'title', p.title, 'vertical_key', p.vertical_key, 'status', p.status,
           'signals', p.signals) order by p.signals desc, p.created_at desc, p.id), '[]'::json)
    into v_pools
    from (
      select c.id, c.title, c.vertical_key, c.status, c.created_at,
             (select count(*) from public.campaign_demand_signals s
               where s.campaign_id = c.id and s.expires_at > now()) as signals
        from public.campaigns c
       where v_allowed and c.status in ('gathering_learners', 'open_to_mentors', 'mentor_accepted')
       order by c.created_at desc
       limit 100
    ) p;

  select coalesce(json_agg(json_build_object(
           'id', i.id, 'campaign_id', i.campaign_id, 'campaign_title', c.title, 'method', i.method,
           'connector', i.connector, 'status', i.status, 'received', i.received, 'added', i.added,
           'duplicates', i.duplicates, 'not_relevant', i.not_relevant, 'refused', i.refused,
           'source_results', i.source_results, 'created_at', i.created_at) order by i.created_at desc, i.id), '[]'::json)
    into v_imports
    from (select * from public.campaign_demand_imports x
           where v_allowed and (p_campaign_id is null or x.campaign_id = p_campaign_id)
           order by x.created_at desc limit 20) i
    join public.campaigns c on c.id = i.campaign_id;

  select coalesce(json_agg(json_build_object('band', b.band, 'total', b.total, 'contacted', b.contacted,
                                              'joined', b.joined, 'dismissed', b.dismissed) order by b.ord), '[]'::json)
    into v_calibration
    from (
      select case when s.score >= 65 then 'strong' when s.score >= 40 then 'good' else 'weak' end as band,
             case when s.score >= 65 then 1 when s.score >= 40 then 2 else 3 end as ord,
             count(*) as total,
             count(*) filter (where s.status = 'contacted') as contacted,
             count(*) filter (where s.status = 'joined') as joined,
             count(*) filter (where s.status = 'dismissed') as dismissed
        from public.campaign_demand_signals s
       where v_allowed and s.expires_at > now()
         and (p_campaign_id is null or s.campaign_id = p_campaign_id)
       group by 1, 2
    ) b;

  if not v_allowed then perform public.require_scope('platform'); end if;

  return json_build_object('signals', v_signals, 'pools', v_pools, 'imports', v_imports,
                           'calibration', v_calibration, 'retention_days', 90);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RETENTION — 90 days, whatever the flag says. Run by the scheduled sweep
--  (`/api/cron/demand-signals-retention`) and by every write to a pool.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.demand_signals_purge_expired()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_service boolean := coalesce(auth.jwt()->>'role', '') = 'service_role';
  v_staff   boolean := public.has_scope('platform');
  v_count   integer := 0;
begin
  if not v_service and not v_staff then
    raise exception 'FORBIDDEN: retention runs as the platform';
  end if;

  with gone as (
    delete from public.campaign_demand_signals s where s.expires_at <= now() returning s.id
  )
  select count(*)::integer into v_count from gone;

  if v_count > 0 then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (auth.uid(), case when v_staff then 'admin' else 'system' end, 'demand_signal.retention_purged',
            'campaign_demand_signal', null, jsonb_build_object('purged', v_count, 'retention_days', 90));
  end if;

  return json_build_object('purged', v_count, 'retention_days', 90);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE VOCABULARY, READ AND CURATED
-- ═══════════════════════════════════════════════════════════════════════

-- Everything the matcher needs, active rows only, and nothing about who
-- wrote them. Not gated on the flag: it is a word list, like search_synonyms.
create or replace function public.demand_vocab_snapshot()
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object(
    'concepts', coalesce((
      select json_agg(json_build_object('key', c.key, 'label', c.label, 'kind', c.kind, 'families', c.families,
                                        'implies', c.implies, 'verticals', c.verticals) order by c.key)
        from public.demand_topic_concepts c where c.active), '[]'::json),
    'terms', coalesce((
      select json_agg(json_build_object('concept_key', t.concept_key, 'term', t.term, 'language_code', t.language_code)
                      order by t.concept_key, lower(t.term))
        from public.demand_topic_terms t
        join public.demand_topic_concepts c on c.key = t.concept_key and c.active
       where t.active), '[]'::json),
    'lexicon', coalesce((
      select json_agg(json_build_object('kind', l.kind, 'term', l.term, 'value', l.value, 'weight', l.weight,
                                        'language_code', l.language_code) order by l.kind, lower(l.term))
        from public.demand_lexicon_terms l where l.active), '[]'::json),
    'loaded_at', now());
$$;

create or replace function public.demand_vocab_admin_list()
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_allowed  boolean := public.has_scope('platform');
  v_concepts json;
  v_terms    json;
  v_lexicon  json;
begin
  select coalesce(json_agg(json_build_object(
           'key', c.key, 'label', c.label, 'kind', c.kind, 'families', c.families, 'implies', c.implies,
           'verticals', c.verticals, 'active', c.active, 'updated_at', c.updated_at,
           'updated_by_name', p.full_name) order by c.kind, c.key), '[]'::json)
    into v_concepts
    from public.demand_topic_concepts c
    left join public.profiles p on p.id = c.updated_by
   where v_allowed;

  select coalesce(json_agg(json_build_object(
           'id', t.id, 'concept_key', t.concept_key, 'term', t.term, 'language_code', t.language_code,
           'active', t.active, 'updated_at', t.updated_at, 'updated_by_name', p.full_name)
           order by t.concept_key, lower(t.term)), '[]'::json)
    into v_terms
    from public.demand_topic_terms t
    left join public.profiles p on p.id = t.updated_by
   where v_allowed;

  select coalesce(json_agg(json_build_object(
           'id', l.id, 'kind', l.kind, 'term', l.term, 'value', l.value, 'weight', l.weight,
           'language_code', l.language_code, 'active', l.active, 'updated_at', l.updated_at,
           'updated_by_name', p.full_name) order by l.kind, lower(l.term)), '[]'::json)
    into v_lexicon
    from public.demand_lexicon_terms l
    left join public.profiles p on p.id = l.updated_by
   where v_allowed;

  if not v_allowed then perform public.require_scope('platform'); end if;

  return json_build_object('concepts', v_concepts, 'terms', v_terms, 'lexicon', v_lexicon);
end;
$$;

create or replace function public.demand_vocab_save_concept(
  p_key       text,
  p_label     text,
  p_kind      text,
  p_families  text[],
  p_implies   text[],
  p_verticals text[],
  p_active    boolean,
  p_reason    text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_allowed   boolean := public.has_scope('platform');
  v_key       text := lower(btrim(coalesce(p_key, '')));
  v_label     text := btrim(coalesce(p_label, ''));
  v_kind      text := lower(btrim(coalesce(p_kind, '')));
  v_families  text[] := coalesce(p_families, '{}');
  v_implies   text[] := coalesce(p_implies, '{}');
  v_verticals text[] := coalesce(p_verticals, '{}');
  v_active    boolean := coalesce(p_active, true);
  v_reason    text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before    public.demand_topic_concepts%rowtype;
  v_hit       text;
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the vocabulary is changing';
  end if;
  if length(v_reason) > 300 then raise exception 'VALIDATION_FAILED: a reason is at most 300 characters'; end if;
  if v_key !~ '^[a-z][a-z0-9_]{1,59}$' then
    raise exception 'VALIDATION_FAILED: a concept key is lower-case letters, digits and underscores';
  end if;
  if length(v_label) not between 2 and 80 then raise exception 'VALIDATION_FAILED: a label is 2 to 80 characters'; end if;
  if v_kind not in ('exam', 'subject', 'skill', 'topic', 'stage', 'generic') then
    raise exception 'VALIDATION_FAILED: unknown kind of concept';
  end if;
  if not public.demand_vocab_keys_ok(v_families) or not public.demand_vocab_keys_ok(v_implies)
     or not public.demand_vocab_keys_ok(v_verticals) then
    raise exception 'VALIDATION_FAILED: families, implications and tracks are short lower-case keys';
  end if;
  if v_key = any(v_implies) then raise exception 'VALIDATION_FAILED: a concept cannot imply itself'; end if;
  if exists (select 1 from unnest(v_implies) k
              where not exists (select 1 from public.demand_topic_concepts c where c.key = k)) then
    raise exception 'VALIDATION_FAILED: it implies a concept that does not exist';
  end if;
  if exists (select 1 from unnest(v_verticals) k
              where not exists (select 1 from public.verticals v where v.key = k)) then
    raise exception 'VALIDATION_FAILED: that is not a track on this platform';
  end if;

  select * into v_before from public.demand_topic_concepts c where c.key = v_key;

  insert into public.demand_topic_concepts as c
    (key, label, kind, families, implies, verticals, active, created_by, updated_by)
  select v_key, v_label, v_kind, v_families, v_implies, v_verticals, v_active, v_uid, v_uid
   where v_allowed
  on conflict (key) do update
     set label = excluded.label, kind = excluded.kind, families = excluded.families,
         implies = excluded.implies, verticals = excluded.verticals, active = excluded.active,
         updated_by = excluded.updated_by
  returning c.key into v_hit;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin', 'demand_vocab.concept_saved', 'demand_topic_concept', v_key, v_reason,
         jsonb_build_object(
           'created', v_before.key is null,
           'before', case when v_before.key is null then null else jsonb_build_object(
                       'label', v_before.label, 'kind', v_before.kind, 'families', to_jsonb(v_before.families),
                       'implies', to_jsonb(v_before.implies), 'verticals', to_jsonb(v_before.verticals),
                       'active', v_before.active) end,
           'after', jsonb_build_object('label', v_label, 'kind', v_kind, 'families', to_jsonb(v_families),
                                       'implies', to_jsonb(v_implies), 'verticals', to_jsonb(v_verticals),
                                       'active', v_active))
   where v_allowed and v_hit is not null;

  if not v_allowed then perform public.require_scope('platform'); end if;

  return json_build_object('key', v_hit, 'created', v_before.key is null);
end;
$$;

create or replace function public.demand_vocab_save_term(
  p_id            uuid,
  p_concept_key   text,
  p_term          text,
  p_language_code text,
  p_active        boolean,
  p_reason        text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_allowed boolean := public.has_scope('platform');
  v_concept text := lower(btrim(coalesce(p_concept_key, '')));
  v_term    text := btrim(coalesce(p_term, ''));
  v_lang    text := btrim(coalesce(p_language_code, ''));
  v_active  boolean := coalesce(p_active, true);
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before  public.demand_topic_terms%rowtype;
  v_id      uuid;
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the vocabulary is changing';
  end if;
  if length(v_reason) > 300 then raise exception 'VALIDATION_FAILED: a reason is at most 300 characters'; end if;
  if not public.demand_vocab_term_ok(v_term) then
    raise exception 'VALIDATION_FAILED: a term is 1 to 80 characters';
  end if;
  if v_lang not in ('en', 'hi-Latn', 'hi', 'mr', 'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'ur', 'any') then
    raise exception 'VALIDATION_FAILED: unknown language';
  end if;
  if not exists (select 1 from public.demand_topic_concepts c where c.key = v_concept) then
    raise exception 'NOT_FOUND: no such concept';
  end if;
  if exists (select 1 from public.demand_topic_terms t
              where t.concept_key = v_concept and lower(t.term) = lower(v_term) and t.id is distinct from p_id) then
    raise exception 'CONFLICT: that term is already listed for this concept';
  end if;

  if p_id is null then
    insert into public.demand_topic_terms (concept_key, term, language_code, active, created_by, updated_by)
    select v_concept, v_term, v_lang, v_active, v_uid, v_uid
     where v_allowed
    returning id into v_id;
  else
    select * into v_before from public.demand_topic_terms t where t.id = p_id;
    update public.demand_topic_terms t
       set concept_key = v_concept, term = v_term, language_code = v_lang, active = v_active, updated_by = v_uid
     where t.id = p_id and v_allowed
    returning t.id into v_id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin', 'demand_vocab.term_saved', 'demand_topic_term', v_id::text, v_reason,
         jsonb_build_object(
           'created', p_id is null,
           'before', case when v_before.id is null then null else jsonb_build_object(
                       'concept_key', v_before.concept_key, 'term', v_before.term,
                       'language_code', v_before.language_code, 'active', v_before.active) end,
           'after', jsonb_build_object('concept_key', v_concept, 'term', v_term,
                                       'language_code', v_lang, 'active', v_active))
   where v_allowed and v_id is not null;

  if not v_allowed then perform public.require_scope('platform'); end if;
  if v_id is null then raise exception 'NOT_FOUND: no such term'; end if;

  return json_build_object('id', v_id, 'concept_key', v_concept, 'term', v_term, 'language_code', v_lang, 'active', v_active);
end;
$$;

create or replace function public.demand_vocab_save_lexicon(
  p_id            uuid,
  p_kind          text,
  p_term          text,
  p_value         text,
  p_weight        numeric,
  p_language_code text,
  p_active        boolean,
  p_reason        text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_allowed boolean := public.has_scope('platform');
  v_kind    text := lower(btrim(coalesce(p_kind, '')));
  v_term    text := btrim(coalesce(p_term, ''));
  v_value   text := nullif(lower(btrim(coalesce(p_value, ''))), '');
  v_weight  numeric := coalesce(p_weight, 1);
  v_lang    text := btrim(coalesce(p_language_code, ''));
  v_active  boolean := coalesce(p_active, true);
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before  public.demand_lexicon_terms%rowtype;
  v_id      uuid;
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the vocabulary is changing';
  end if;
  if length(v_reason) > 300 then raise exception 'VALIDATION_FAILED: a reason is at most 300 characters'; end if;
  if v_kind not in ('hinglish', 'english', 'hindi_marker', 'marathi_marker', 'seeking', 'offering', 'urgency',
                    'opt_out', 'schedule', 'mode', 'level', 'negation', 'language_name', 'lang_only',
                    'lang_preferred', 'lang_locative', 'currency', 'name_intro', 'contact_cue', 'ambiguous',
                    'ambiguous_needs', 'ambiguous_against', 'ambiguous_acronym') then
    raise exception 'VALIDATION_FAILED: unknown kind of word list';
  end if;
  if not public.demand_vocab_term_ok(v_term) then
    raise exception 'VALIDATION_FAILED: a term is 1 to 80 characters';
  end if;
  if v_value is not null and v_value !~ '^[a-z0-9_-]{1,60}$' then
    raise exception 'VALIDATION_FAILED: a value is a short lower-case key';
  end if;
  if v_weight < 0 or v_weight > 5 then raise exception 'VALIDATION_FAILED: a weight is between 0 and 5'; end if;
  if v_lang not in ('en', 'hi-Latn', 'hi', 'mr', 'bn', 'ta', 'te', 'gu', 'pa', 'kn', 'ml', 'or', 'ur', 'any') then
    raise exception 'VALIDATION_FAILED: unknown language';
  end if;
  if v_kind in ('ambiguous', 'ambiguous_needs', 'ambiguous_against', 'ambiguous_acronym')
     and not exists (select 1 from public.demand_topic_concepts c where c.key = v_value) then
    raise exception 'VALIDATION_FAILED: an ambiguous word names the concept it may mean';
  end if;
  if exists (select 1 from public.demand_lexicon_terms l
              where l.kind = v_kind and lower(l.term) = lower(v_term) and coalesce(l.value, '') = coalesce(v_value, '')
                and l.id is distinct from p_id) then
    raise exception 'CONFLICT: that word is already in this list';
  end if;

  if p_id is null then
    insert into public.demand_lexicon_terms (kind, term, value, weight, language_code, active, created_by, updated_by)
    select v_kind, v_term, v_value, v_weight, v_lang, v_active, v_uid, v_uid
     where v_allowed
    returning id into v_id;
  else
    select * into v_before from public.demand_lexicon_terms l where l.id = p_id;
    update public.demand_lexicon_terms l
       set kind = v_kind, term = v_term, value = v_value, weight = v_weight, language_code = v_lang,
           active = v_active, updated_by = v_uid
     where l.id = p_id and v_allowed
    returning l.id into v_id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  select v_uid, 'admin', 'demand_vocab.lexicon_saved', 'demand_lexicon_term', v_id::text, v_reason,
         jsonb_build_object(
           'created', p_id is null,
           'before', case when v_before.id is null then null else jsonb_build_object(
                       'kind', v_before.kind, 'term', v_before.term, 'value', v_before.value,
                       'weight', v_before.weight, 'language_code', v_before.language_code,
                       'active', v_before.active) end,
           'after', jsonb_build_object('kind', v_kind, 'term', v_term, 'value', v_value, 'weight', v_weight,
                                       'language_code', v_lang, 'active', v_active))
   where v_allowed and v_id is not null;

  if not v_allowed then perform public.require_scope('platform'); end if;
  if v_id is null then raise exception 'NOT_FOUND: no such word'; end if;

  return json_build_object('id', v_id, 'kind', v_kind, 'term', v_term, 'value', v_value, 'weight', v_weight,
                           'language_code', v_lang, 'active', v_active);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS. `revoke ... from public` IS NOT ENOUGH ON SUPABASE (225): default
--  privileges grant to `anon` and `authenticated` directly, so every revoke
--  names all three.
-- ═══════════════════════════════════════════════════════════════════════
revoke all on table public.demand_topic_concepts   from public, anon, authenticated;
revoke all on table public.demand_topic_terms      from public, anon, authenticated;
revoke all on table public.demand_lexicon_terms    from public, anon, authenticated;
revoke all on table public.campaign_demand_imports from public, anon, authenticated;
revoke all on table public.campaign_demand_signals from public, anon, authenticated;
grant select on table public.demand_topic_concepts   to authenticated;
grant select on table public.demand_topic_terms      to authenticated;
grant select on table public.demand_lexicon_terms    to authenticated;
grant select on table public.campaign_demand_imports to authenticated;
grant select on table public.campaign_demand_signals to authenticated;
grant all on table public.demand_topic_concepts   to service_role;
grant all on table public.demand_topic_terms      to service_role;
grant all on table public.demand_lexicon_terms    to service_role;
grant all on table public.campaign_demand_imports to service_role;
grant all on table public.campaign_demand_signals to service_role;

do $$
declare
  sig text;
begin
  -- Pure validators and the policy helper: named in CHECKs and the policy.
  foreach sig in array array[
    'demand_signal_host_of(text)',
    'demand_signal_platform_of(text)',
    'demand_signal_url_ok(text)',
    'demand_signal_text_clean(text)',
    'demand_signal_terms_ok(jsonb)',
    'demand_vocab_keys_ok(text[])',
    'demand_vocab_term_ok(text)',
    'demand_signal_is_organizer(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to authenticated, service_role', sig);
  end loop;

  -- Internal composition only: reached through the definer functions.
  foreach sig in array array[
    'demand_signal_row_json(uuid)',
    'demand_signal_actor_role(uuid)',
    'demand_signals_purge_campaign(uuid)',
    'demand_signal_insert(uuid,jsonb,text,text,uuid,uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to service_role', sig);
  end loop;

  -- Signed-in only; the flag, the organiser rule and the scope are checked inside.
  foreach sig in array array[
    'demand_signals_board(uuid)',
    'demand_signal_add(uuid,jsonb)',
    'demand_signal_import(uuid,text,text,jsonb,jsonb)',
    'demand_signal_set_status(uuid,text,text)',
    'demand_signal_set_source_status(uuid,text)',
    'demand_signals_admin_list(uuid,text,text,text)',
    'demand_signals_purge_expired()',
    'demand_vocab_snapshot()',
    'demand_vocab_admin_list()',
    'demand_vocab_save_concept(text,text,text,text[],text[],text[],boolean,text)',
    'demand_vocab_save_term(uuid,text,text,text,boolean,text)',
    'demand_vocab_save_lexicon(uuid,text,text,text,numeric,text,boolean,text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', sig);
    execute format('grant execute on function public.%s to authenticated, service_role', sig);
  end loop;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE FLAG — ships OFF the documented way (125/178): `rollout = 'none'`,
--  every audience an explicit false. Signed-out visitors never get it.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableCampaignDemandSignals',
  'People asking for a pool, from other platforms',
  'Show a pool''s organiser public posts by potential learners on other platforms, in any language, that ask for what the pool offers - matched by a curated multilingual vocabulary, with the reasons and a View original link. Posts are pasted, imported by staff or brought in through an official API; nothing is scraped, nobody is contacted by the platform, and no poster''s name, handle, phone or email is stored. Signals are deleted after 90 days.',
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
--  SEED VOCABULARY — inserted once; staff own it from here.
--
--  Deterministic ids (md5 of what the row says) so the mock driver's CSV
--  copy of this seed (`mock-data/demand_*.csv`, exported from Postgres by
--  `scripts/export-demand-vocabulary.ts`) carries the same ids, and the
--  pglite CSV loader meets the migration's rows as conflicts, not duplicates.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.demand_topic_concepts (key, label, kind, families, implies, verticals) values
  ('bpsc', 'BPSC', 'exam', '{civil_services}', '{}', '{bpsc}'),
  ('upsc', 'UPSC', 'exam', '{civil_services}', '{}', '{}'),
  ('state_psc', 'State PSC', 'exam', '{civil_services}', '{}', '{}'),
  ('ssc', 'SSC', 'exam', '{govt_jobs}', '{}', '{ssc}'),
  ('bank_po', 'Bank PO', 'exam', '{govt_jobs}', '{}', '{bank_po}'),
  ('railway', 'Railway exams', 'exam', '{govt_jobs}', '{}', '{}'),
  ('cuet', 'CUET', 'exam', '{university_entrance}', '{}', '{cuet}'),
  ('bhu_entrance', 'BHU entrance', 'exam', '{university_entrance}', '{}', '{bhu_entrance}'),
  ('jee', 'JEE', 'exam', '{engineering_entrance}', '{}', '{}'),
  ('neet', 'NEET', 'exam', '{medical_entrance}', '{}', '{}'),
  ('gate', 'GATE', 'exam', '{engineering_pg}', '{}', '{gate}'),
  ('ugc_net', 'UGC NET', 'exam', '{teaching_exams}', '{}', '{}'),
  ('ctet', 'CTET / TET', 'exam', '{teaching_exams}', '{}', '{}'),
  ('physics', 'Physics', 'subject', '{engineering_entrance,medical_entrance}', '{}', '{}'),
  ('chemistry', 'Chemistry', 'subject', '{engineering_entrance,medical_entrance}', '{}', '{}'),
  ('biology', 'Biology', 'subject', '{medical_entrance}', '{}', '{}'),
  ('mathematics', 'Mathematics', 'subject', '{engineering_entrance,engineering_pg}', '{}', '{}'),
  ('geography', 'Geography', 'subject', '{civil_services}', '{}', '{}'),
  ('history', 'History', 'subject', '{civil_services}', '{}', '{}'),
  ('polity', 'Polity', 'subject', '{civil_services}', '{}', '{}'),
  ('economy', 'Economy', 'subject', '{civil_services}', '{}', '{}'),
  ('general_studies', 'General studies', 'subject', '{civil_services,university_entrance}', '{}', '{}'),
  ('current_affairs', 'Current affairs', 'subject', '{civil_services,govt_jobs,university_entrance}', '{}', '{}'),
  ('reasoning', 'Reasoning', 'subject', '{govt_jobs,university_entrance}', '{}', '{}'),
  ('quant', 'Quantitative aptitude', 'subject', '{govt_jobs,university_entrance}', '{}', '{}'),
  ('english_language', 'Spoken English and grammar', 'subject', '{govt_jobs,university_entrance}', '{}', '{}'),
  ('computer_science', 'Computer science', 'subject', '{engineering_pg,software}', '{}', '{}'),
  ('rotational_motion', 'Rotational motion', 'topic', '{}', '{physics}', '{}'),
  ('mechanics', 'Mechanics', 'topic', '{}', '{physics}', '{}'),
  ('electromagnetism', 'Electricity and magnetism', 'topic', '{}', '{physics}', '{}'),
  ('organic_chemistry', 'Organic chemistry', 'topic', '{}', '{chemistry}', '{}'),
  ('genetics', 'Genetics', 'topic', '{}', '{biology}', '{}'),
  ('calculus', 'Calculus', 'topic', '{}', '{mathematics}', '{}'),
  ('mains', 'Mains', 'stage', '{}', '{}', '{}'),
  ('prelims', 'Prelims', 'stage', '{}', '{}', '{}'),
  ('interview', 'Interview', 'stage', '{}', '{}', '{}'),
  ('answer_writing', 'Answer writing', 'stage', '{}', '{}', '{}'),
  ('mock_test', 'Mock tests', 'stage', '{}', '{}', '{}'),
  ('previous_year_papers', 'Previous year papers', 'stage', '{}', '{}', '{}'),
  ('optional_subject', 'Optional subject', 'stage', '{}', '{}', '{}'),
  ('essay', 'Essay', 'stage', '{}', '{}', '{}'),
  ('doubt_clearing', 'Doubt clearing', 'stage', '{}', '{}', '{}'),
  ('python', 'Python', 'skill', '{software,data}', '{}', '{}'),
  ('django', 'Django', 'skill', '{software}', '{python}', '{}'),
  ('flask', 'Flask / FastAPI', 'skill', '{software}', '{python}', '{}'),
  ('java', 'Java', 'skill', '{software}', '{}', '{}'),
  ('spring_boot', 'Spring Boot', 'skill', '{software}', '{java}', '{}'),
  ('javascript', 'JavaScript', 'skill', '{software}', '{}', '{}'),
  ('react', 'React', 'skill', '{software}', '{javascript}', '{}'),
  ('node', 'Node.js', 'skill', '{software}', '{javascript}', '{}'),
  ('sql', 'SQL', 'skill', '{data,software}', '{}', '{}'),
  ('data_analytics', 'Data analytics', 'skill', '{data}', '{}', '{}'),
  ('machine_learning', 'Machine learning', 'skill', '{data}', '{}', '{}'),
  ('dsa', 'DSA', 'skill', '{software,engineering_pg}', '{}', '{}'),
  ('system_design', 'System design', 'skill', '{software}', '{}', '{}'),
  ('testing', 'Software testing / SDET', 'skill', '{software}', '{}', '{sdet}'),
  ('full_stack', 'Full-stack development', 'skill', '{software}', '{}', '{fde}'),
  ('devops', 'DevOps and cloud', 'skill', '{software}', '{}', '{}'),
  ('app_development', 'App development', 'skill', '{software}', '{}', '{}'),
  ('c_cpp', 'C / C++', 'skill', '{software}', '{}', '{}'),
  ('mentor', 'A mentor or teacher', 'generic', '{}', '{}', '{}'),
  ('preparation', 'Preparation', 'generic', '{}', '{}', '{}'),
  ('coaching', 'Classes', 'generic', '{}', '{}', '{}'),
  ('study_group', 'A study group', 'generic', '{}', '{}', '{}')
on conflict (key) do nothing;

-- A seed track key this database does not have (fde and sdet are created by
-- environment seed data, not by a migration) is KEPT: it simply matches no
-- pool until the track exists. Dropping it here would lose the mapping on
-- every database where the track is added later.

insert into public.demand_topic_terms (id, concept_key, term, language_code)
select md5('demand-term:' || v.c || ':' || lower(v.t))::uuid, v.c, v.t, v.l
  from (values
    ('bpsc', 'bpsc', 'en'), ('bpsc', 'bihar psc', 'en'), ('bpsc', 'bihar public service commission', 'en'),
    ('bpsc', 'बीपीएससी', 'hi'), ('bpsc', 'बी पी एस सी', 'hi'), ('bpsc', 'बिहार लोक सेवा आयोग', 'hi'), ('bpsc', 'বিপিএসসি', 'bn'),
    ('upsc', 'upsc', 'en'), ('upsc', 'ias', 'en'), ('upsc', 'civil services', 'en'), ('upsc', 'civil service', 'en'),
    ('upsc', 'यूपीएससी', 'hi'), ('upsc', 'आईएएस', 'hi'), ('upsc', 'सिविल सेवा', 'hi'), ('upsc', 'संघ लोक सेवा आयोग', 'hi'),
    ('upsc', 'ইউপিএসসি', 'bn'), ('upsc', 'யுபிஎஸ்சி', 'ta'), ('upsc', 'యూపీఎస్సీ', 'te'), ('upsc', 'یو پی ایس سی', 'ur'),
    ('state_psc', 'uppsc', 'en'), ('state_psc', 'mppsc', 'en'), ('state_psc', 'rpsc', 'en'), ('state_psc', 'jpsc', 'en'),
    ('state_psc', 'wbcs', 'en'), ('state_psc', 'tnpsc', 'en'), ('state_psc', 'appsc', 'en'), ('state_psc', 'tspsc', 'en'),
    ('state_psc', 'mpsc', 'en'), ('state_psc', 'opsc', 'en'), ('state_psc', 'state psc', 'en'), ('state_psc', 'pcs', 'en'),
    ('state_psc', 'यूपीपीएससी', 'hi'), ('state_psc', 'एमपीपीएससी', 'hi'), ('state_psc', 'पीसीएस', 'hi'),
    ('ssc', 'ssc', 'en'), ('ssc', 'ssc cgl', 'en'), ('ssc', 'cgl', 'en'), ('ssc', 'chsl', 'en'),
    ('ssc', 'एसएससी', 'hi'), ('ssc', 'এসএসসি', 'bn'), ('ssc', 'எஸ்எஸ்சி', 'ta'),
    ('bank_po', 'bank po', 'en'), ('bank_po', 'ibps', 'en'), ('bank_po', 'ibps po', 'en'), ('bank_po', 'sbi po', 'en'),
    ('bank_po', 'rbi grade b', 'en'), ('bank_po', 'banking exam', 'en'), ('bank_po', 'bank exam', 'en'),
    ('bank_po', 'बैंक पीओ', 'hi'), ('bank_po', 'बैंकिंग', 'hi'), ('bank_po', 'आईबीपीएस', 'hi'), ('bank_po', 'ব্যাংক পিও', 'bn'),
    ('railway', 'rrb', 'en'), ('railway', 'rrb ntpc', 'en'), ('railway', 'ntpc', 'en'), ('railway', 'railway exam', 'en'),
    ('railway', 'रेलवे परीक्षा', 'hi'),
    ('cuet', 'cuet', 'en'), ('cuet', 'cuet ug', 'en'), ('cuet', 'cuet pg', 'en'), ('cuet', 'सीयूईटी', 'hi'), ('cuet', 'সিইউইটি', 'bn'),
    ('bhu_entrance', 'bhu', 'en'), ('bhu_entrance', 'bhu entrance', 'en'), ('bhu_entrance', 'bhu set', 'en'),
    ('bhu_entrance', 'banaras hindu university', 'en'), ('bhu_entrance', 'बीएचयू', 'hi'),
    ('bhu_entrance', 'बनारस हिंदू विश्वविद्यालय', 'hi'), ('bhu_entrance', 'काशी हिंदू विश्वविद्यालय', 'hi'),
    ('jee', 'jee', 'en'), ('jee', 'iit jee', 'en'), ('jee', 'jee main', 'en'), ('jee', 'jee mains', 'en'),
    ('jee', 'jee advanced', 'en'), ('jee', 'जेईई', 'hi'), ('jee', 'आईआईटी जेईई', 'hi'), ('jee', 'জেইই', 'bn'),
    ('jee', 'ஜேஇஇ', 'ta'), ('jee', 'జేఈఈ', 'te'),
    ('neet', 'neet', 'en'), ('neet', 'neet ug', 'en'), ('neet', 'नीट', 'hi'), ('neet', 'নিট', 'bn'), ('neet', 'நீட்', 'ta'), ('neet', 'నీట్', 'te'),
    ('gate', 'gate exam', 'en'), ('gate', 'gate cse', 'en'), ('gate', 'gate cs', 'en'), ('gate', 'gate ece', 'en'),
    ('gate', 'gate da', 'en'), ('gate', 'gate ee', 'en'), ('gate', 'gate civil', 'en'), ('gate', 'गेट परीक्षा', 'hi'),
    ('ugc_net', 'ugc net', 'en'), ('ugc_net', 'net jrf', 'en'), ('ugc_net', 'ugc net jrf', 'en'), ('ugc_net', 'यूजीसी नेट', 'hi'),
    ('ctet', 'ctet', 'en'), ('ctet', 'stet', 'en'), ('ctet', 'teacher eligibility test', 'en'), ('ctet', 'सीटेट', 'hi'), ('ctet', 'टीईटी', 'hi'),
    ('physics', 'physics', 'en'), ('physics', 'भौतिकी', 'hi'), ('physics', 'भौतिक विज्ञान', 'hi'), ('physics', 'फिजिक्स', 'hi'),
    ('physics', 'পদার্থবিজ্ঞান', 'bn'), ('physics', 'পদার্থবিদ্যা', 'bn'), ('physics', 'ফিজিক্স', 'bn'), ('physics', 'இயற்பியல்', 'ta'),
    ('physics', 'భౌతిక శాస్త్రం', 'te'), ('physics', 'భౌతికశాస్త్రం', 'te'), ('physics', 'ఫిజిక్స్', 'te'), ('physics', 'فزکس', 'ur'),
    ('chemistry', 'chemistry', 'en'), ('chemistry', 'रसायन विज्ञान', 'hi'), ('chemistry', 'रसायन', 'hi'), ('chemistry', 'केमिस्ट्री', 'hi'),
    ('chemistry', 'রসায়ন', 'bn'), ('chemistry', 'வேதியியல்', 'ta'), ('chemistry', 'రసాయన శాస్త్రం', 'te'), ('chemistry', 'కెమిస్ట్రీ', 'te'),
    ('chemistry', 'کیمسٹری', 'ur'),
    ('biology', 'biology', 'en'), ('biology', 'जीव विज्ञान', 'hi'), ('biology', 'जीवविज्ञान', 'hi'), ('biology', 'बायोलॉजी', 'hi'),
    ('biology', 'জীববিজ্ঞান', 'bn'), ('biology', 'உயிரியல்', 'ta'), ('biology', 'జీవశాస్త్రం', 'te'), ('biology', 'బయాలజీ', 'te'),
    ('biology', 'بائیولوجی', 'ur'),
    ('mathematics', 'maths', 'en'), ('mathematics', 'math', 'en'), ('mathematics', 'mathematics', 'en'), ('mathematics', 'गणित', 'hi'),
    ('mathematics', 'मैथ्स', 'hi'), ('mathematics', 'গণিত', 'bn'), ('mathematics', 'கணிதம்', 'ta'), ('mathematics', 'గణితం', 'te'),
    ('mathematics', 'ریاضی', 'ur'),
    ('geography', 'geography', 'en'), ('geography', 'भूगोल', 'hi'), ('geography', 'ভূগোল', 'bn'), ('geography', 'புவியியல்', 'ta'),
    ('geography', 'భూగోళశాస్త్రం', 'te'), ('geography', 'جغرافیہ', 'ur'),
    ('history', 'history', 'en'), ('history', 'इतिहास', 'hi'), ('history', 'ইতিহাস', 'bn'), ('history', 'வரலாறு', 'ta'),
    ('history', 'చరిత్ర', 'te'), ('history', 'تاریخ', 'ur'),
    ('polity', 'polity', 'en'), ('polity', 'indian polity', 'en'), ('polity', 'constitution', 'en'), ('polity', 'राजव्यवस्था', 'hi'),
    ('polity', 'संविधान', 'hi'), ('polity', 'রাষ্ট্রবিজ্ঞান', 'bn'), ('polity', 'அரசியலமைப்பு', 'ta'), ('polity', 'రాజ్యాంగం', 'te'),
    ('economy', 'economy', 'en'), ('economy', 'economics', 'en'), ('economy', 'अर्थव्यवस्था', 'hi'), ('economy', 'अर्थशास्त्र', 'hi'),
    ('economy', 'অর্থনীতি', 'bn'), ('economy', 'பொருளாதாரம்', 'ta'), ('economy', 'అర్థశాస్త్రం', 'te'), ('economy', 'معاشیات', 'ur'),
    ('general_studies', 'general studies', 'en'), ('general_studies', 'सामान्य अध्ययन', 'hi'),
    ('current_affairs', 'current affairs', 'en'), ('current_affairs', 'general knowledge', 'en'),
    ('current_affairs', 'करंट अफेयर्स', 'hi'), ('current_affairs', 'समसामयिकी', 'hi'), ('current_affairs', 'सामान्य ज्ञान', 'hi'),
    ('reasoning', 'reasoning', 'en'), ('reasoning', 'logical reasoning', 'en'), ('reasoning', 'रीजनिंग', 'hi'), ('reasoning', 'तर्कशक्ति', 'hi'),
    ('quant', 'quant', 'en'), ('quant', 'quantitative aptitude', 'en'), ('quant', 'aptitude', 'en'), ('quant', 'क्वांट', 'hi'),
    ('quant', 'अंकगणित', 'hi'),
    ('english_language', 'spoken english', 'en'), ('english_language', 'english speaking', 'en'),
    ('english_language', 'english grammar', 'en'), ('english_language', 'communication skills', 'en'),
    ('english_language', 'अंग्रेजी बोलना', 'hi'), ('english_language', 'इंग्लिश स्पीकिंग', 'hi'),
    ('computer_science', 'computer science', 'en'), ('computer_science', 'operating systems', 'en'),
    ('computer_science', 'computer networks', 'en'), ('computer_science', 'dbms', 'en'), ('computer_science', 'compiler design', 'en'),
    ('rotational_motion', 'rotational motion', 'en'), ('rotational_motion', 'rotation', 'en'),
    ('rotational_motion', 'rotational dynamics', 'en'), ('rotational_motion', 'torque', 'en'),
    ('rotational_motion', 'moment of inertia', 'en'), ('rotational_motion', 'घूर्णन गति', 'hi'), ('rotational_motion', 'घूर्णी गति', 'hi'),
    ('rotational_motion', 'ঘূর্ণন গতি', 'bn'), ('rotational_motion', 'சுழற்சி இயக்கம்', 'ta'), ('rotational_motion', 'భ్రమణ చలనం', 'te'),
    ('mechanics', 'mechanics', 'en'), ('mechanics', 'kinematics', 'en'), ('mechanics', 'laws of motion', 'en'),
    ('mechanics', 'यांत्रिकी', 'hi'), ('mechanics', 'गति के नियम', 'hi'),
    ('electromagnetism', 'electrostatics', 'en'), ('electromagnetism', 'current electricity', 'en'),
    ('electromagnetism', 'magnetism', 'en'), ('electromagnetism', 'electromagnetism', 'en'),
    ('organic_chemistry', 'organic chemistry', 'en'), ('organic_chemistry', 'कार्बनिक रसायन', 'hi'),
    ('genetics', 'genetics', 'en'), ('genetics', 'heredity', 'en'), ('genetics', 'आनुवंशिकी', 'hi'),
    ('calculus', 'calculus', 'en'), ('calculus', 'differentiation', 'en'), ('calculus', 'कलन', 'hi'),
    ('mains', 'mains', 'en'), ('mains', 'main exam', 'en'), ('mains', 'mains exam', 'en'), ('mains', 'मुख्य परीक्षा', 'hi'),
    ('mains', 'मेन्स', 'hi'), ('mains', 'मेंस', 'hi'), ('mains', 'মেইনস', 'bn'), ('mains', 'মূল পরীক্ষা', 'bn'),
    ('mains', 'மெயின்ஸ்', 'ta'), ('mains', 'முதன்மைத் தேர்வு', 'ta'), ('mains', 'మెయిన్స్', 'te'),
    ('prelims', 'prelims', 'en'), ('prelims', 'preliminary', 'en'), ('prelims', 'prelim', 'en'), ('prelims', 'pre exam', 'en'),
    ('prelims', 'pt exam', 'en'), ('prelims', 'प्रारंभिक परीक्षा', 'hi'), ('prelims', 'प्रीलिम्स', 'hi'), ('prelims', 'प्री परीक्षा', 'hi'),
    ('prelims', 'প্রিলিমস', 'bn'), ('prelims', 'முதல்நிலைத் தேர்வு', 'ta'), ('prelims', 'ప్రిలిమ్స్', 'te'),
    ('interview', 'interview', 'en'), ('interview', 'personality test', 'en'), ('interview', 'mock interview', 'en'),
    ('interview', 'interview panel', 'en'), ('interview', 'साक्षात्कार', 'hi'), ('interview', 'इंटरव्यू', 'hi'),
    ('interview', 'इन्टरव्यू', 'hi'), ('interview', 'ইন্টারভিউ', 'bn'), ('interview', 'সাক্ষাৎকার', 'bn'),
    ('interview', 'நேர்காணல்', 'ta'), ('interview', 'இன்டர்வியூ', 'ta'), ('interview', 'இண்டர்வியூ', 'ta'),
    ('interview', 'ఇంటర్వ్యూ', 'te'), ('interview', 'ముఖాముఖి', 'te'), ('interview', 'انٹرویو', 'ur'),
    ('answer_writing', 'answer writing', 'en'), ('answer_writing', 'answer write', 'en'),
    ('answer_writing', 'answer likhna', 'hi-Latn'), ('answer_writing', 'उत्तर लेखन', 'hi'),
    ('answer_writing', 'उत्तर लिखना', 'hi'), ('answer_writing', 'उत्तर लिखने', 'hi'), ('answer_writing', 'आंसर राइटिंग', 'hi'),
    ('answer_writing', 'উত্তর লেখা', 'bn'), ('answer_writing', 'பதில் எழுதுதல்', 'ta'), ('answer_writing', 'సమాధానం రాయడం', 'te'),
    ('mock_test', 'mock test', 'en'), ('mock_test', 'test series', 'en'), ('mock_test', 'practice test', 'en'),
    ('mock_test', 'मॉक टेस्ट', 'hi'), ('mock_test', 'टेस्ट सीरीज', 'hi'), ('mock_test', 'মক টেস্ট', 'bn'),
    ('previous_year_papers', 'previous year papers', 'en'), ('previous_year_papers', 'previous year questions', 'en'),
    ('previous_year_papers', 'previous year paper', 'en'), ('previous_year_papers', 'pyq', 'en'),
    ('previous_year_papers', 'पिछले वर्ष के प्रश्न', 'hi'), ('previous_year_papers', 'पिछले साल के प्रश्न', 'hi'),
    ('optional_subject', 'optional', 'en'), ('optional_subject', 'optional subject', 'en'),
    ('optional_subject', 'optional paper', 'en'), ('optional_subject', 'वैकल्पिक विषय', 'hi'), ('optional_subject', 'ऑप्शनल', 'hi'),
    ('essay', 'essay', 'en'), ('essay', 'essay writing', 'en'), ('essay', 'निबंध', 'hi'), ('essay', 'निबंध लेखन', 'hi'), ('essay', 'রচনা', 'bn'),
    ('doubt_clearing', 'doubt clearing', 'en'), ('doubt_clearing', 'doubt solving', 'en'), ('doubt_clearing', 'doubt session', 'en'),
    ('doubt_clearing', 'doubt', 'en'), ('doubt_clearing', 'डाउट', 'hi'), ('doubt_clearing', 'शंका समाधान', 'hi'),
    ('python', 'python', 'en'), ('python', 'python3', 'en'), ('python', 'पाइथन', 'hi'), ('python', 'पायथन', 'hi'),
    ('python', 'পাইথন', 'bn'), ('python', 'பைதான்', 'ta'), ('python', 'பைத்தான்', 'ta'), ('python', 'పైథాన్', 'te'),
    ('python', 'پائتھن', 'ur'), ('python', 'پائیتھن', 'ur'),
    ('django', 'django', 'en'), ('django', 'जैंगो', 'hi'), ('django', 'জ্যাঙ্গো', 'bn'), ('django', 'ஜாங்கோ', 'ta'), ('django', 'జాంగో', 'te'),
    ('flask', 'flask', 'en'), ('flask', 'fastapi', 'en'),
    ('java', 'core java', 'en'), ('java', 'java developer', 'en'), ('java', 'advanced java', 'en'), ('java', 'जावा', 'hi'),
    ('java', 'জাভা', 'bn'), ('java', 'ஜாவா', 'ta'), ('java', 'జావా', 'te'), ('java', 'جاوا', 'ur'),
    ('spring_boot', 'spring boot', 'en'), ('spring_boot', 'springboot', 'en'), ('spring_boot', 'spring framework', 'en'),
    ('spring_boot', 'spring mvc', 'en'), ('spring_boot', 'स्प्रिंग बूट', 'hi'),
    ('javascript', 'javascript', 'en'), ('javascript', 'js', 'en'), ('javascript', 'typescript', 'en'), ('javascript', 'जावास्क्रिप्ट', 'hi'),
    ('react', 'react', 'en'), ('react', 'reactjs', 'en'), ('react', 'react js', 'en'), ('react', 'react native', 'en'), ('react', 'रिएक्ट', 'hi'),
    ('node', 'nodejs', 'en'), ('node', 'node js', 'en'), ('node', 'express js', 'en'), ('node', 'expressjs', 'en'),
    ('sql', 'sql', 'en'), ('sql', 'mysql', 'en'), ('sql', 'postgresql', 'en'), ('sql', 'postgres', 'en'), ('sql', 'एसक्यूएल', 'hi'),
    ('data_analytics', 'data analytics', 'en'), ('data_analytics', 'data analysis', 'en'), ('data_analytics', 'data analyst', 'en'),
    ('data_analytics', 'business analytics', 'en'), ('data_analytics', 'product analytics', 'en'), ('data_analytics', 'analytics', 'en'),
    ('data_analytics', 'power bi', 'en'), ('data_analytics', 'tableau', 'en'), ('data_analytics', 'excel', 'en'),
    ('data_analytics', 'डेटा एनालिटिक्स', 'hi'), ('data_analytics', 'डाटा एनालिसिस', 'hi'),
    ('machine_learning', 'machine learning', 'en'), ('machine_learning', 'ml', 'en'), ('machine_learning', 'deep learning', 'en'),
    ('machine_learning', 'artificial intelligence', 'en'), ('machine_learning', 'data science', 'en'), ('machine_learning', 'मशीन लर्निंग', 'hi'),
    ('dsa', 'dsa', 'en'), ('dsa', 'data structures', 'en'), ('dsa', 'algorithms', 'en'), ('dsa', 'leetcode', 'en'),
    ('dsa', 'competitive programming', 'en'), ('dsa', 'डीएसए', 'hi'),
    ('system_design', 'system design', 'en'), ('system_design', 'lld', 'en'), ('system_design', 'hld', 'en'),
    ('system_design', 'low level design', 'en'), ('system_design', 'high level design', 'en'),
    ('testing', 'software testing', 'en'), ('testing', 'manual testing', 'en'), ('testing', 'automation testing', 'en'),
    ('testing', 'test automation', 'en'), ('testing', 'selenium', 'en'), ('testing', 'playwright', 'en'), ('testing', 'cypress', 'en'),
    ('testing', 'sdet', 'en'), ('testing', 'api testing', 'en'), ('testing', 'qa', 'en'), ('testing', 'quality assurance', 'en'),
    ('testing', 'टेस्टिंग', 'hi'),
    ('full_stack', 'full stack', 'en'), ('full_stack', 'fullstack', 'en'), ('full_stack', 'mern', 'en'), ('full_stack', 'mean stack', 'en'),
    ('full_stack', 'web development', 'en'), ('full_stack', 'forward deployed engineer', 'en'),
    ('full_stack', 'forward deployment engineer', 'en'), ('full_stack', 'fde', 'en'), ('full_stack', 'फुल स्टैक', 'hi'),
    ('devops', 'devops', 'en'), ('devops', 'aws', 'en'), ('devops', 'azure', 'en'), ('devops', 'gcp', 'en'), ('devops', 'docker', 'en'),
    ('devops', 'kubernetes', 'en'), ('devops', 'cloud computing', 'en'),
    ('app_development', 'android', 'en'), ('app_development', 'kotlin', 'en'), ('app_development', 'flutter', 'en'),
    ('app_development', 'app development', 'en'),
    ('c_cpp', 'c++', 'en'), ('c_cpp', 'cpp', 'en'), ('c_cpp', 'c programming', 'en'),
    ('mentor', 'mentor', 'en'), ('mentor', 'mentorship', 'en'), ('mentor', 'mentoring', 'en'), ('mentor', 'teacher', 'en'),
    ('mentor', 'tutor', 'en'), ('mentor', 'tuition', 'en'), ('mentor', 'guide', 'en'), ('mentor', 'guidance', 'en'),
    ('mentor', 'coach', 'en'), ('mentor', 'faculty', 'en'), ('mentor', 'मेंटर', 'hi'), ('mentor', 'मेन्टर', 'hi'),
    ('mentor', 'शिक्षक', 'hi'), ('mentor', 'टीचर', 'hi'), ('mentor', 'ट्यूटर', 'hi'), ('mentor', 'गुरु', 'hi'),
    ('mentor', 'मार्गदर्शक', 'hi'), ('mentor', 'मार्गदर्शन', 'hi'), ('mentor', 'अध्यापक', 'hi'), ('mentor', 'শিক্ষক', 'bn'),
    ('mentor', 'মেন্টর', 'bn'), ('mentor', 'টিউটর', 'bn'), ('mentor', 'ஆசிரியர்', 'ta'), ('mentor', 'வழிகாட்டி', 'ta'),
    ('mentor', 'மென்டர்', 'ta'), ('mentor', 'ఉపాధ్యాయుడు', 'te'), ('mentor', 'గురువు', 'te'), ('mentor', 'మెంటర్', 'te'),
    ('mentor', 'ట్యూటర్', 'te'), ('mentor', 'టీచర్', 'te'), ('mentor', 'استاد', 'ur'), ('mentor', 'ٹیوٹر', 'ur'),
    ('mentor', 'مینٹر', 'ur'), ('mentor', 'ਅਧਿਆਪਕ', 'pa'), ('mentor', 'શિક્ષક', 'gu'), ('mentor', 'ಶಿಕ್ಷಕ', 'kn'),
    ('mentor', 'അധ്യാപകൻ', 'ml'), ('mentor', 'ଶିକ୍ଷକ', 'or'),
    ('preparation', 'preparation', 'en'), ('preparation', 'prepare', 'en'), ('preparation', 'preparing', 'en'),
    ('preparation', 'prep', 'en'), ('preparation', 'tayari', 'hi-Latn'), ('preparation', 'tyari', 'hi-Latn'),
    ('preparation', 'तैयारी', 'hi'), ('preparation', 'तयारी', 'mr'), ('preparation', 'প্রস্তুতি', 'bn'), ('preparation', 'தயாரிப்பு', 'ta'),
    ('preparation', 'ప్రిపరేషన్', 'te'), ('preparation', 'సన్నద్ధత', 'te'), ('preparation', 'تیاری', 'ur'),
    ('coaching', 'coaching', 'en'), ('coaching', 'classes', 'en'), ('coaching', 'batch', 'en'), ('coaching', 'course', 'en'),
    ('coaching', 'कोचिंग', 'hi'), ('coaching', 'क्लास', 'hi'), ('coaching', 'बैच', 'hi'), ('coaching', 'কোচিং', 'bn'),
    ('coaching', 'கோச்சிங்', 'ta'), ('coaching', 'కోచింగ్', 'te'),
    ('study_group', 'study group', 'en'), ('study_group', 'study partner', 'en'), ('study_group', 'group study', 'en'),
    ('study_group', 'study buddy', 'en'), ('study_group', 'ग्रुप स्टडी', 'hi')
  ) as v(c, t, l)
on conflict do nothing;

insert into public.demand_lexicon_terms (id, kind, term, value, weight, language_code)
select md5('demand-lexicon:' || v.k || ':' || lower(v.t) || ':' || coalesce(v.v, ''))::uuid, v.k, v.t, v.v, v.w, v.l
  from (values
    -- romanised Hindi: ONE spelling per word; `romanKey` covers the variants
    ('hinglish', 'chahiye', null::text, 1.0, 'hi-Latn'), ('hinglish', 'chahta', null, 1.0, 'hi-Latn'),
    ('hinglish', 'chahti', null, 1.0, 'hi-Latn'), ('hinglish', 'chahte', null, 1.0, 'hi-Latn'),
    ('hinglish', 'kaise', null, 1.0, 'hi-Latn'), ('hinglish', 'kaisa', null, 1.0, 'hi-Latn'), ('hinglish', 'kaisi', null, 1.0, 'hi-Latn'),
    ('hinglish', 'kya', null, 1.0, 'hi-Latn'), ('hinglish', 'kyu', null, 1.0, 'hi-Latn'), ('hinglish', 'kyun', null, 1.0, 'hi-Latn'),
    ('hinglish', 'kyunki', null, 1.0, 'hi-Latn'), ('hinglish', 'nahi', null, 1.0, 'hi-Latn'), ('hinglish', 'nahin', null, 1.0, 'hi-Latn'),
    ('hinglish', 'nhi', null, 1.0, 'hi-Latn'), ('hinglish', 'hai', null, 1.0, 'hi-Latn'), ('hinglish', 'hain', null, 1.0, 'hi-Latn'),
    ('hinglish', 'hoon', null, 1.0, 'hi-Latn'), ('hinglish', 'mujhe', null, 1.0, 'hi-Latn'), ('hinglish', 'mujhko', null, 1.0, 'hi-Latn'),
    ('hinglish', 'mera', null, 1.0, 'hi-Latn'), ('hinglish', 'meri', null, 1.0, 'hi-Latn'), ('hinglish', 'mere', null, 1.0, 'hi-Latn'),
    ('hinglish', 'humein', null, 1.0, 'hi-Latn'), ('hinglish', 'hume', null, 1.0, 'hi-Latn'), ('hinglish', 'aap', null, 1.0, 'hi-Latn'),
    ('hinglish', 'aapka', null, 1.0, 'hi-Latn'), ('hinglish', 'apna', null, 1.0, 'hi-Latn'), ('hinglish', 'apni', null, 1.0, 'hi-Latn'),
    ('hinglish', 'karna', null, 1.0, 'hi-Latn'), ('hinglish', 'karni', null, 1.0, 'hi-Latn'), ('hinglish', 'karke', null, 1.0, 'hi-Latn'),
    ('hinglish', 'karo', null, 1.0, 'hi-Latn'), ('hinglish', 'kariye', null, 1.0, 'hi-Latn'), ('hinglish', 'kijiye', null, 1.0, 'hi-Latn'),
    ('hinglish', 'karein', null, 1.0, 'hi-Latn'), ('hinglish', 'krna', null, 1.0, 'hi-Latn'), ('hinglish', 'karne', null, 1.0, 'hi-Latn'),
    ('hinglish', 'padhai', null, 1.0, 'hi-Latn'), ('hinglish', 'padhna', null, 1.0, 'hi-Latn'), ('hinglish', 'padhne', null, 1.0, 'hi-Latn'),
    ('hinglish', 'padhao', null, 1.0, 'hi-Latn'), ('hinglish', 'padhaiye', null, 1.0, 'hi-Latn'), ('hinglish', 'padhata', null, 1.0, 'hi-Latn'),
    ('hinglish', 'padhati', null, 1.0, 'hi-Latn'), ('hinglish', 'batao', null, 1.0, 'hi-Latn'), ('hinglish', 'bataiye', null, 1.0, 'hi-Latn'),
    ('hinglish', 'btao', null, 1.0, 'hi-Latn'), ('hinglish', 'samajh', null, 1.0, 'hi-Latn'), ('hinglish', 'samjh', null, 1.0, 'hi-Latn'),
    ('hinglish', 'samjhao', null, 1.0, 'hi-Latn'), ('hinglish', 'samajhna', null, 1.0, 'hi-Latn'), ('hinglish', 'raha', null, 1.0, 'hi-Latn'),
    ('hinglish', 'rahi', null, 1.0, 'hi-Latn'), ('hinglish', 'rahe', null, 1.0, 'hi-Latn'), ('hinglish', 'wala', null, 1.0, 'hi-Latn'),
    ('hinglish', 'wali', null, 1.0, 'hi-Latn'), ('hinglish', 'wale', null, 1.0, 'hi-Latn'), ('hinglish', 'yaar', null, 1.0, 'hi-Latn'),
    ('hinglish', 'tayari', null, 1.0, 'hi-Latn'), ('hinglish', 'tyari', null, 1.0, 'hi-Latn'), ('hinglish', 'liye', null, 1.0, 'hi-Latn'),
    ('hinglish', 'kab', null, 1.0, 'hi-Latn'), ('hinglish', 'kahan', null, 1.0, 'hi-Latn'), ('hinglish', 'kitna', null, 1.0, 'hi-Latn'),
    ('hinglish', 'kitni', null, 1.0, 'hi-Latn'), ('hinglish', 'kitne', null, 1.0, 'hi-Latn'), ('hinglish', 'kuch', null, 1.0, 'hi-Latn'),
    ('hinglish', 'kuchh', null, 1.0, 'hi-Latn'), ('hinglish', 'bahut', null, 1.0, 'hi-Latn'), ('hinglish', 'bohot', null, 1.0, 'hi-Latn'),
    ('hinglish', 'sikhna', null, 1.0, 'hi-Latn'), ('hinglish', 'sikhao', null, 1.0, 'hi-Latn'), ('hinglish', 'sikhata', null, 1.0, 'hi-Latn'),
    ('hinglish', 'abhi', null, 1.0, 'hi-Latn'), ('hinglish', 'jaldi', null, 1.0, 'hi-Latn'), ('hinglish', 'accha', null, 1.0, 'hi-Latn'),
    ('hinglish', 'theek', null, 1.0, 'hi-Latn'), ('hinglish', 'bhi', null, 1.0, 'hi-Latn'), ('hinglish', 'toh', null, 1.0, 'hi-Latn'),
    ('hinglish', 'matlab', null, 1.0, 'hi-Latn'), ('hinglish', 'jaise', null, 1.0, 'hi-Latn'), ('hinglish', 'koi', null, 1.0, 'hi-Latn'),
    ('hinglish', 'kisi', null, 1.0, 'hi-Latn'), ('hinglish', 'aur', null, 1.0, 'hi-Latn'), ('hinglish', 'lekin', null, 1.0, 'hi-Latn'),
    ('hinglish', 'tha', null, 1.0, 'hi-Latn'), ('hinglish', 'thi', null, 1.0, 'hi-Latn'), ('hinglish', 'gaya', null, 1.0, 'hi-Latn'),
    ('hinglish', 'gayi', null, 1.0, 'hi-Latn'), ('hinglish', 'milega', null, 1.0, 'hi-Latn'), ('hinglish', 'milegi', null, 1.0, 'hi-Latn'),
    ('hinglish', 'sakta', null, 1.0, 'hi-Latn'), ('hinglish', 'sakti', null, 1.0, 'hi-Latn'), ('hinglish', 'sakte', null, 1.0, 'hi-Latn'),
    ('hinglish', 'dena', null, 1.0, 'hi-Latn'), ('hinglish', 'chalega', null, 1.0, 'hi-Latn'), ('hinglish', 'sirf', null, 1.0, 'hi-Latn'),
    ('hinglish', 'bilkul', null, 1.0, 'hi-Latn'), ('hinglish', 'zaroor', null, 1.0, 'hi-Latn'), ('hinglish', 'zarurat', null, 1.0, 'hi-Latn'),
    ('hinglish', 'madad', null, 1.0, 'hi-Latn'), ('hinglish', 'hoga', null, 1.0, 'hi-Latn'), ('hinglish', 'hogi', null, 1.0, 'hi-Latn'),
    ('hinglish', 'dijiye', null, 1.0, 'hi-Latn'), ('hinglish', 'pata', null, 1.0, 'hi-Latn'), ('hinglish', 'mein', null, 1.0, 'hi-Latn'),
    ('hinglish', 'coaching', null, 0.5, 'hi-Latn'), ('hinglish', 'sir', null, 0.5, 'hi-Latn'), ('hinglish', 'mam', null, 0.5, 'hi-Latn'),
    ('hinglish', 'tuition', null, 0.5, 'hi-Latn'), ('hinglish', 'batch', null, 0.5, 'hi-Latn'), ('hinglish', 'bhai', null, 0.5, 'hi-Latn'),
    ('hinglish', 'didi', null, 0.5, 'hi-Latn'),
    -- ordinary English: function words 1, common content words 0.5
    ('english', 'the', null, 1.0, 'en'), ('english', 'a', null, 1.0, 'en'), ('english', 'an', null, 1.0, 'en'),
    ('english', 'is', null, 1.0, 'en'), ('english', 'are', null, 1.0, 'en'), ('english', 'am', null, 1.0, 'en'),
    ('english', 'was', null, 1.0, 'en'), ('english', 'were', null, 1.0, 'en'), ('english', 'be', null, 1.0, 'en'),
    ('english', 'i', null, 1.0, 'en'), ('english', 'my', null, 1.0, 'en'), ('english', 'you', null, 1.0, 'en'),
    ('english', 'your', null, 1.0, 'en'), ('english', 'we', null, 1.0, 'en'), ('english', 'our', null, 1.0, 'en'),
    ('english', 'they', null, 1.0, 'en'), ('english', 'it', null, 1.0, 'en'), ('english', 'for', null, 1.0, 'en'),
    ('english', 'of', null, 1.0, 'en'), ('english', 'in', null, 1.0, 'en'), ('english', 'on', null, 1.0, 'en'),
    ('english', 'at', null, 1.0, 'en'), ('english', 'with', null, 1.0, 'en'), ('english', 'from', null, 1.0, 'en'),
    ('english', 'by', null, 1.0, 'en'), ('english', 'about', null, 1.0, 'en'), ('english', 'and', null, 1.0, 'en'),
    ('english', 'or', null, 1.0, 'en'), ('english', 'but', null, 1.0, 'en'), ('english', 'not', null, 1.0, 'en'),
    ('english', 'no', null, 1.0, 'en'), ('english', 'any', null, 1.0, 'en'), ('english', 'anyone', null, 1.0, 'en'),
    ('english', 'someone', null, 1.0, 'en'), ('english', 'need', null, 1.0, 'en'), ('english', 'needed', null, 1.0, 'en'),
    ('english', 'looking', null, 1.0, 'en'), ('english', 'want', null, 1.0, 'en'), ('english', 'help', null, 1.0, 'en'),
    ('english', 'please', null, 1.0, 'en'), ('english', 'can', null, 1.0, 'en'), ('english', 'could', null, 1.0, 'en'),
    ('english', 'would', null, 1.0, 'en'), ('english', 'should', null, 1.0, 'en'), ('english', 'will', null, 1.0, 'en'),
    ('english', 'who', null, 1.0, 'en'), ('english', 'what', null, 1.0, 'en'), ('english', 'where', null, 1.0, 'en'),
    ('english', 'when', null, 1.0, 'en'), ('english', 'how', null, 1.0, 'en'), ('english', 'which', null, 1.0, 'en'),
    ('english', 'this', null, 1.0, 'en'), ('english', 'that', null, 1.0, 'en'), ('english', 'there', null, 1.0, 'en'),
    ('english', 'have', null, 1.0, 'en'), ('english', 'has', null, 1.0, 'en'), ('english', 'do', null, 1.0, 'en'),
    ('english', 'does', null, 1.0, 'en'), ('english', 'get', null, 1.0, 'en'), ('english', 'good', null, 1.0, 'en'),
    ('english', 'best', null, 1.0, 'en'), ('english', 'know', null, 1.0, 'en'), ('english', 'suggest', null, 1.0, 'en'),
    ('english', 'recommend', null, 1.0, 'en'), ('english', 'available', null, 1.0, 'en'), ('english', 'if', null, 1.0, 'en'),
    ('english', 'very', null, 1.0, 'en'), ('english', 'just', null, 1.0, 'en'), ('english', 'also', null, 1.0, 'en'),
    ('english', 'now', null, 1.0, 'en'),
    ('english', 'answer', null, 0.5, 'en'), ('english', 'writing', null, 0.5, 'en'), ('english', 'practice', null, 0.5, 'en'),
    ('english', 'preparation', null, 0.5, 'en'), ('english', 'teacher', null, 0.5, 'en'), ('english', 'mentor', null, 0.5, 'en'),
    ('english', 'tutor', null, 0.5, 'en'), ('english', 'guidance', null, 0.5, 'en'), ('english', 'classes', null, 0.5, 'en'),
    ('english', 'class', null, 0.5, 'en'), ('english', 'course', null, 0.5, 'en'), ('english', 'exam', null, 0.5, 'en'),
    ('english', 'study', null, 0.5, 'en'), ('english', 'learn', null, 0.5, 'en'), ('english', 'weekend', null, 0.5, 'en'),
    ('english', 'online', null, 0.5, 'en'), ('english', 'interview', null, 0.5, 'en'), ('english', 'questions', null, 0.5, 'en'),
    ('english', 'paper', null, 0.5, 'en'), ('english', 'syllabus', null, 0.5, 'en'), ('english', 'notes', null, 0.5, 'en'),
    ('english', 'test', null, 0.5, 'en'), ('english', 'series', null, 0.5, 'en'), ('english', 'group', null, 0.5, 'en'),
    ('english', 'join', null, 0.5, 'en'), ('english', 'interesting', null, 0.5, 'en'), ('english', 'topic', null, 0.5, 'en'),
    ('english', 'nice', null, 0.5, 'en'), ('english', 'content', null, 0.5, 'en'), ('english', 'great', null, 0.5, 'en'),
    ('english', 'thanks', null, 0.5, 'en'), ('english', 'video', null, 0.5, 'en'), ('english', 'teach', null, 0.5, 'en'),
    ('english', 'teaching', null, 0.5, 'en'), ('english', 'students', null, 0.5, 'en'), ('english', 'free', null, 0.5, 'en'),
    -- Devanagari: which of Hindi and Marathi
    ('hindi_marker', 'है', null, 1.0, 'hi'), ('hindi_marker', 'हैं', null, 1.0, 'hi'), ('hindi_marker', 'हूं', null, 1.0, 'hi'),
    ('hindi_marker', 'नहीं', null, 1.0, 'hi'), ('hindi_marker', 'मुझे', null, 1.0, 'hi'), ('hindi_marker', 'मेरा', null, 1.0, 'hi'),
    ('hindi_marker', 'मेरी', null, 1.0, 'hi'), ('hindi_marker', 'मेरे', null, 1.0, 'hi'), ('hindi_marker', 'चाहिए', null, 1.0, 'hi'),
    ('hindi_marker', 'चाहिये', null, 1.0, 'hi'), ('hindi_marker', 'लिए', null, 1.0, 'hi'), ('hindi_marker', 'क्या', null, 1.0, 'hi'),
    ('hindi_marker', 'कैसे', null, 1.0, 'hi'), ('hindi_marker', 'कोई', null, 1.0, 'hi'), ('hindi_marker', 'में', null, 1.0, 'hi'),
    ('hindi_marker', 'और', null, 1.0, 'hi'), ('hindi_marker', 'का', null, 1.0, 'hi'), ('hindi_marker', 'की', null, 1.0, 'hi'),
    ('hindi_marker', 'के', null, 1.0, 'hi'), ('hindi_marker', 'को', null, 1.0, 'hi'), ('hindi_marker', 'से', null, 1.0, 'hi'),
    ('hindi_marker', 'भी', null, 1.0, 'hi'), ('hindi_marker', 'था', null, 1.0, 'hi'), ('hindi_marker', 'थी', null, 1.0, 'hi'),
    ('hindi_marker', 'रहा', null, 1.0, 'hi'), ('hindi_marker', 'रही', null, 1.0, 'hi'), ('hindi_marker', 'करना', null, 1.0, 'hi'),
    ('hindi_marker', 'करने', null, 1.0, 'hi'), ('hindi_marker', 'बताइए', null, 1.0, 'hi'), ('hindi_marker', 'बताओ', null, 1.0, 'hi'),
    ('hindi_marker', 'सकता', null, 1.0, 'hi'), ('hindi_marker', 'सकती', null, 1.0, 'hi'), ('hindi_marker', 'आप', null, 1.0, 'hi'),
    ('hindi_marker', 'तैयारी', null, 1.0, 'hi'), ('hindi_marker', 'जरूरत', null, 1.0, 'hi'), ('hindi_marker', 'मदद', null, 1.0, 'hi'),
    ('marathi_marker', 'आहे', null, 1.0, 'mr'), ('marathi_marker', 'आहेत', null, 1.0, 'mr'), ('marathi_marker', 'नाही', null, 1.0, 'mr'),
    ('marathi_marker', 'मला', null, 1.0, 'mr'), ('marathi_marker', 'माझा', null, 1.0, 'mr'), ('marathi_marker', 'माझी', null, 1.0, 'mr'),
    ('marathi_marker', 'माझे', null, 1.0, 'mr'), ('marathi_marker', 'आम्ही', null, 1.0, 'mr'), ('marathi_marker', 'तुम्ही', null, 1.0, 'mr'),
    ('marathi_marker', 'आपण', null, 1.0, 'mr'), ('marathi_marker', 'साठी', null, 1.0, 'mr'), ('marathi_marker', 'पाहिजे', null, 1.0, 'mr'),
    ('marathi_marker', 'मध्ये', null, 1.0, 'mr'), ('marathi_marker', 'कसे', null, 1.0, 'mr'), ('marathi_marker', 'कसा', null, 1.0, 'mr'),
    ('marathi_marker', 'काय', null, 1.0, 'mr'), ('marathi_marker', 'होते', null, 1.0, 'mr'), ('marathi_marker', 'करायचा', null, 1.0, 'mr'),
    ('marathi_marker', 'करायची', null, 1.0, 'mr'), ('marathi_marker', 'करायचे', null, 1.0, 'mr'), ('marathi_marker', 'हवा', null, 1.0, 'mr'),
    ('marathi_marker', 'हवी', null, 1.0, 'mr'), ('marathi_marker', 'हवे', null, 1.0, 'mr'), ('marathi_marker', 'शिकवणी', null, 1.0, 'mr'),
    ('marathi_marker', 'कोणी', null, 1.0, 'mr'), ('marathi_marker', 'आणि', null, 1.0, 'mr'), ('marathi_marker', 'पण', null, 1.0, 'mr'),
    ('marathi_marker', 'खूप', null, 1.0, 'mr'), ('marathi_marker', 'तयारी', null, 1.0, 'mr'), ('marathi_marker', 'आता', null, 1.0, 'mr'),
    ('marathi_marker', 'सांगा', null, 1.0, 'mr'), ('marathi_marker', 'मिळेल', null, 1.0, 'mr'),
    -- asking to learn
    ('seeking', 'need', null, 1.0, 'en'), ('seeking', 'needed', null, 1.0, 'en'), ('seeking', 'looking for', null, 2.0, 'en'),
    ('seeking', 'searching for', null, 2.0, 'en'), ('seeking', 'want', null, 1.0, 'en'), ('seeking', 'wanted', null, 1.0, 'en'),
    ('seeking', 'require', null, 1.0, 'en'), ('seeking', 'required', null, 1.0, 'en'), ('seeking', 'help', null, 1.0, 'en'),
    ('seeking', 'anyone suggest', null, 2.0, 'en'), ('seeking', 'can anyone', null, 1.0, 'en'), ('seeking', 'does anyone', null, 1.0, 'en'),
    ('seeking', 'suggest', null, 1.0, 'en'), ('seeking', 'recommend', null, 1.0, 'en'), ('seeking', 'guide me', null, 2.0, 'en'),
    ('seeking', 'please guide', null, 2.0, 'en'), ('seeking', 'how to prepare', null, 1.0, 'en'),
    ('seeking', 'chahiye', null, 2.0, 'hi-Latn'), ('seeking', 'batao', null, 1.0, 'hi-Latn'), ('seeking', 'bataiye', null, 1.0, 'hi-Latn'),
    ('seeking', 'koi hai', null, 1.0, 'hi-Latn'), ('seeking', 'koi batao', null, 2.0, 'hi-Latn'), ('seeking', 'sikhna hai', null, 2.0, 'hi-Latn'),
    ('seeking', 'padhna hai', null, 2.0, 'hi-Latn'), ('seeking', 'samajh nahi', null, 1.0, 'hi-Latn'), ('seeking', 'help karo', null, 1.0, 'hi-Latn'),
    ('seeking', 'kaise kare', null, 1.0, 'hi-Latn'), ('seeking', 'madad', null, 1.0, 'hi-Latn'), ('seeking', 'zarurat', null, 1.0, 'hi-Latn'),
    ('seeking', 'चाहिए', null, 2.0, 'hi'), ('seeking', 'चाहिये', null, 2.0, 'hi'), ('seeking', 'जरूरत', null, 1.0, 'hi'),
    ('seeking', 'बताइए', null, 1.0, 'hi'), ('seeking', 'बताओ', null, 1.0, 'hi'), ('seeking', 'बताएं', null, 1.0, 'hi'),
    ('seeking', 'ढूंढ', null, 1.0, 'hi'), ('seeking', 'खोज रहा', null, 2.0, 'hi'), ('seeking', 'खोज रही', null, 2.0, 'hi'),
    ('seeking', 'मदद', null, 1.0, 'hi'), ('seeking', 'सीखना', null, 1.0, 'hi'), ('seeking', 'समझ नहीं', null, 1.0, 'hi'),
    ('seeking', 'कोई है', null, 1.0, 'hi'), ('seeking', 'पाहिजे', null, 2.0, 'mr'), ('seeking', 'हवा आहे', null, 2.0, 'mr'),
    ('seeking', 'हवी आहे', null, 2.0, 'mr'), ('seeking', 'शोधत', null, 2.0, 'mr'), ('seeking', 'मदत', null, 1.0, 'mr'),
    ('seeking', 'খুঁজছি', null, 2.0, 'bn'), ('seeking', 'দরকার', null, 2.0, 'bn'), ('seeking', 'চাই', null, 1.0, 'bn'),
    ('seeking', 'সাহায্য', null, 1.0, 'bn'), ('seeking', 'প্রয়োজন', null, 1.0, 'bn'),
    ('seeking', 'தேவை', null, 2.0, 'ta'), ('seeking', 'வேண்டும்', null, 1.0, 'ta'), ('seeking', 'உதவி', null, 1.0, 'ta'),
    ('seeking', 'தேடுகிறேன்', null, 2.0, 'ta'), ('seeking', 'யாராவது', null, 1.0, 'ta'),
    ('seeking', 'కావాలి', null, 2.0, 'te'), ('seeking', 'అవసరం', null, 1.0, 'te'), ('seeking', 'సహాయం', null, 1.0, 'te'),
    ('seeking', 'వెతుకుతున్నాను', null, 2.0, 'te'), ('seeking', 'ఎవరైనా', null, 1.0, 'te'),
    ('seeking', 'چاہیے', null, 2.0, 'ur'), ('seeking', 'ضرورت', null, 1.0, 'ur'), ('seeking', 'مدد', null, 1.0, 'ur'), ('seeking', 'تلاش', null, 1.0, 'ur'),
    ('seeking', 'જોઈએ', null, 2.0, 'gu'), ('seeking', 'જરૂર', null, 1.0, 'gu'), ('seeking', 'ਚਾਹੀਦਾ', null, 2.0, 'pa'), ('seeking', 'ਲੋੜ', null, 1.0, 'pa'),
    ('seeking', 'ಬೇಕು', null, 2.0, 'kn'), ('seeking', 'ಅಗತ್ಯ', null, 1.0, 'kn'), ('seeking', 'വേണം', null, 2.0, 'ml'), ('seeking', 'ആവശ്യം', null, 1.0, 'ml'),
    ('seeking', 'ଦରକାର', null, 2.0, 'or'), ('seeking', 'ଆବଶ୍ୟକ', null, 1.0, 'or'),
    -- offering to teach
    ('offering', 'available for', null, 1.0, 'en'), ('offering', 'available to teach', null, 2.0, 'en'),
    ('offering', 'mentoring available', null, 2.0, 'en'), ('offering', 'i teach', null, 2.0, 'en'), ('offering', 'i can teach', null, 2.0, 'en'),
    ('offering', 'i will teach', null, 2.0, 'en'), ('offering', 'i offer', null, 2.0, 'en'), ('offering', 'offering', null, 1.0, 'en'),
    ('offering', 'taking students', null, 2.0, 'en'), ('offering', 'taking classes', null, 2.0, 'en'), ('offering', 'join my batch', null, 2.0, 'en'),
    ('offering', 'join my class', null, 2.0, 'en'), ('offering', 'join my course', null, 2.0, 'en'), ('offering', 'new batch', null, 1.0, 'en'),
    ('offering', 'enroll now', null, 2.0, 'en'), ('offering', 'admissions open', null, 2.0, 'en'), ('offering', 'i mentor', null, 2.0, 'en'),
    ('offering', 'padhata hoon', null, 2.0, 'hi-Latn'), ('offering', 'padhati hoon', null, 2.0, 'hi-Latn'),
    ('offering', 'sikhata hoon', null, 2.0, 'hi-Latn'), ('offering', 'batch shuru', null, 1.0, 'hi-Latn'),
    ('offering', 'पढ़ाता', null, 2.0, 'hi'), ('offering', 'पढ़ाती', null, 2.0, 'hi'), ('offering', 'पढ़ाऊंगा', null, 2.0, 'hi'),
    ('offering', 'सिखाता', null, 2.0, 'hi'), ('offering', 'सिखाती', null, 2.0, 'hi'), ('offering', 'उपलब्ध हूं', null, 2.0, 'hi'),
    ('offering', 'नया बैच', null, 1.0, 'hi'), ('offering', 'एडमिशन शुरू', null, 2.0, 'hi'), ('offering', 'शिकवतो', null, 2.0, 'mr'),
    ('offering', 'শেখাই', null, 2.0, 'bn'), ('offering', 'পড়াই', null, 2.0, 'bn'), ('offering', 'கற்பிக்கிறேன்', null, 2.0, 'ta'),
    ('offering', 'கற்றுத்தருகிறேன்', null, 2.0, 'ta'), ('offering', 'బోధిస్తాను', null, 2.0, 'te'), ('offering', 'నేర్పిస్తాను', null, 2.0, 'te'),
    ('offering', 'پڑھاتا', null, 2.0, 'ur'), ('offering', 'سکھاتا', null, 2.0, 'ur'),
    -- soon
    ('urgency', 'urgent', null, 1.0, 'en'), ('urgency', 'urgently', null, 1.0, 'en'), ('urgency', 'asap', null, 1.0, 'en'),
    ('urgency', 'immediately', null, 1.0, 'en'), ('urgency', 'right now', null, 1.0, 'en'), ('urgency', 'this week', null, 1.0, 'en'),
    ('urgency', 'jaldi', null, 1.0, 'hi-Latn'), ('urgency', 'turant', null, 1.0, 'hi-Latn'), ('urgency', 'तुरंत', null, 1.0, 'hi'),
    ('urgency', 'जल्दी', null, 1.0, 'hi'), ('urgency', 'এখনই', null, 1.0, 'bn'), ('urgency', 'জরুরি', null, 1.0, 'bn'),
    ('urgency', 'உடனே', null, 1.0, 'ta'), ('urgency', 'அவசரம்', null, 1.0, 'ta'), ('urgency', 'అత్యవసరం', null, 1.0, 'te'),
    ('urgency', 'వెంటనే', null, 1.0, 'te'), ('urgency', 'فوری', null, 1.0, 'ur'),
    -- the poster's own "do not contact"
    ('opt_out', 'do not contact', null, 1.0, 'en'), ('opt_out', 'dont contact', null, 1.0, 'en'), ('opt_out', 'don t contact', null, 1.0, 'en'),
    ('opt_out', 'no dm', null, 1.0, 'en'), ('opt_out', 'no dms', null, 1.0, 'en'), ('opt_out', 'no pm', null, 1.0, 'en'),
    ('opt_out', 'do not dm', null, 1.0, 'en'), ('opt_out', 'don t dm', null, 1.0, 'en'), ('opt_out', 'dont dm', null, 1.0, 'en'),
    ('opt_out', 'do not message', null, 1.0, 'en'), ('opt_out', 'don t message', null, 1.0, 'en'), ('opt_out', 'no promotions', null, 1.0, 'en'),
    ('opt_out', 'no spam', null, 1.0, 'en'), ('opt_out', 'contact mat', null, 1.0, 'hi-Latn'), ('opt_out', 'message mat', null, 1.0, 'hi-Latn'),
    ('opt_out', 'dm mat', null, 1.0, 'hi-Latn'), ('opt_out', 'संपर्क न करें', null, 1.0, 'hi'), ('opt_out', 'संपर्क मत', null, 1.0, 'hi'),
    ('opt_out', 'मैसेज मत', null, 1.0, 'hi'), ('opt_out', 'যোগাযোগ করবেন না', null, 1.0, 'bn'),
    ('opt_out', 'தொடர்பு கொள்ள வேண்டாம்', null, 1.0, 'ta'), ('opt_out', 'సంప్రదించవద్దు', null, 1.0, 'te'),
    ('opt_out', 'رابطہ نہ کریں', null, 1.0, 'ur'),
    -- when
    ('schedule', 'weekend', 'weekend', 1.0, 'en'), ('schedule', 'weekends', 'weekend', 1.0, 'en'), ('schedule', 'saturday', 'weekend', 1.0, 'en'),
    ('schedule', 'sunday', 'weekend', 1.0, 'en'), ('schedule', 'shanivar', 'weekend', 1.0, 'hi-Latn'), ('schedule', 'ravivar', 'weekend', 1.0, 'hi-Latn'),
    ('schedule', 'शनिवार', 'weekend', 1.0, 'hi'), ('schedule', 'रविवार', 'weekend', 1.0, 'hi'), ('schedule', 'वीकेंड', 'weekend', 1.0, 'hi'),
    ('schedule', 'सप्ताहांत', 'weekend', 1.0, 'hi'), ('schedule', 'শনিবার', 'weekend', 1.0, 'bn'), ('schedule', 'রবিবার', 'weekend', 1.0, 'bn'),
    ('schedule', 'সপ্তাহান্ত', 'weekend', 1.0, 'bn'), ('schedule', 'উইকেন্ড', 'weekend', 1.0, 'bn'), ('schedule', 'வார இறுதி', 'weekend', 1.0, 'ta'),
    ('schedule', 'சனிக்கிழமை', 'weekend', 1.0, 'ta'), ('schedule', 'ஞாயிற்றுக்கிழமை', 'weekend', 1.0, 'ta'),
    ('schedule', 'వారాంత', 'weekend', 1.0, 'te'), ('schedule', 'శనివారం', 'weekend', 1.0, 'te'), ('schedule', 'ఆదివారం', 'weekend', 1.0, 'te'),
    ('schedule', 'వీకెండ్', 'weekend', 1.0, 'te'), ('schedule', 'ویک اینڈ', 'weekend', 1.0, 'ur'), ('schedule', 'اتوار', 'weekend', 1.0, 'ur'),
    ('schedule', 'weekday', 'weekday', 1.0, 'en'), ('schedule', 'weekdays', 'weekday', 1.0, 'en'),
    ('schedule', 'monday to friday', 'weekday', 1.0, 'en'),
    ('schedule', 'evening', 'evening', 1.0, 'en'), ('schedule', 'evenings', 'evening', 1.0, 'en'), ('schedule', 'shaam', 'evening', 1.0, 'hi-Latn'),
    ('schedule', 'शाम', 'evening', 1.0, 'hi'), ('schedule', 'সন্ধ্যা', 'evening', 1.0, 'bn'), ('schedule', 'மாலை', 'evening', 1.0, 'ta'),
    ('schedule', 'సాయంత్రం', 'evening', 1.0, 'te'), ('schedule', 'شام', 'evening', 1.0, 'ur'),
    ('schedule', 'morning', 'morning', 1.0, 'en'), ('schedule', 'mornings', 'morning', 1.0, 'en'), ('schedule', 'subah', 'morning', 1.0, 'hi-Latn'),
    ('schedule', 'सुबह', 'morning', 1.0, 'hi'), ('schedule', 'সকাল', 'morning', 1.0, 'bn'), ('schedule', 'காலை', 'morning', 1.0, 'ta'),
    ('schedule', 'ఉదయం', 'morning', 1.0, 'te'), ('schedule', 'صبح', 'morning', 1.0, 'ur'),
    ('schedule', 'night', 'night', 1.0, 'en'), ('schedule', 'raat', 'night', 1.0, 'hi-Latn'), ('schedule', 'रात', 'night', 1.0, 'hi'),
    -- how
    ('mode', 'online', 'online', 1.0, 'en'), ('mode', 'virtual', 'online', 1.0, 'en'), ('mode', 'zoom', 'online', 1.0, 'en'),
    ('mode', 'google meet', 'online', 1.0, 'en'), ('mode', 'ऑनलाइन', 'online', 1.0, 'hi'), ('mode', 'অনলাইন', 'online', 1.0, 'bn'),
    ('mode', 'ஆன்லைன்', 'online', 1.0, 'ta'), ('mode', 'ఆన్‌లైన్', 'online', 1.0, 'te'), ('mode', 'آن لائن', 'online', 1.0, 'ur'),
    ('mode', 'offline', 'offline', 1.0, 'en'), ('mode', 'in person', 'offline', 1.0, 'en'), ('mode', 'classroom', 'offline', 1.0, 'en'),
    ('mode', 'ऑफलाइन', 'offline', 1.0, 'hi'),
    -- level, and what negates one
    ('level', 'beginner', 'beginner', 1.0, 'en'), ('level', 'beginners', 'beginner', 1.0, 'en'), ('level', 'basic', 'beginner', 1.0, 'en'),
    ('level', 'basics', 'beginner', 1.0, 'en'), ('level', 'from scratch', 'beginner', 1.0, 'en'), ('level', 'zero level', 'beginner', 1.0, 'en'),
    ('level', 'foundation', 'beginner', 1.0, 'en'), ('level', 'newbie', 'beginner', 1.0, 'en'), ('level', 'शुरुआती', 'beginner', 1.0, 'hi'),
    ('level', 'बेसिक', 'beginner', 1.0, 'hi'), ('level', 'शुरू से', 'beginner', 1.0, 'hi'),
    ('level', 'intermediate', 'intermediate', 1.0, 'en'),
    ('level', 'advanced', 'advanced', 1.0, 'en'), ('level', 'advance', 'advanced', 1.0, 'en'), ('level', 'expert', 'advanced', 1.0, 'en'),
    ('level', 'in depth', 'advanced', 1.0, 'en'), ('level', 'deep dive', 'advanced', 1.0, 'en'), ('level', 'एडवांस', 'advanced', 1.0, 'hi'),
    ('level', 'एडवांस्ड', 'advanced', 1.0, 'hi'), ('level', 'उन्नत', 'advanced', 1.0, 'hi'),
    ('negation', 'not', null, 1.0, 'en'), ('negation', 'no', null, 1.0, 'en'), ('negation', 'non', null, 1.0, 'en'),
    ('negation', 'without', null, 1.0, 'en'), ('negation', 'nahi', null, 1.0, 'hi-Latn'), ('negation', 'mat', null, 1.0, 'hi-Latn'),
    ('negation', 'नहीं', null, 1.0, 'hi'), ('negation', 'मत', null, 1.0, 'hi'), ('negation', 'না', null, 1.0, 'bn'),
    ('negation', 'இல்லை', null, 1.0, 'ta'), ('negation', 'కాదు', null, 1.0, 'te'), ('negation', 'نہیں', null, 1.0, 'ur'),
    -- language names, and the words that make one a rule or a wish
    ('language_name', 'hindi', 'hi', 1.0, 'en'), ('language_name', 'हिंदी', 'hi', 1.0, 'hi'), ('language_name', 'हिन्दी', 'hi', 1.0, 'hi'),
    ('language_name', 'হিন্দি', 'hi', 1.0, 'bn'), ('language_name', 'இந்தி', 'hi', 1.0, 'ta'), ('language_name', 'హిందీ', 'hi', 1.0, 'te'),
    ('language_name', 'ہندی', 'hi', 1.0, 'ur'),
    ('language_name', 'english', 'en', 1.0, 'en'), ('language_name', 'अंग्रेजी', 'en', 1.0, 'hi'), ('language_name', 'इंग्लिश', 'en', 1.0, 'hi'),
    ('language_name', 'इंग्रजी', 'en', 1.0, 'mr'), ('language_name', 'ইংরেজি', 'en', 1.0, 'bn'), ('language_name', 'ইংলিশ', 'en', 1.0, 'bn'),
    ('language_name', 'ஆங்கிலம்', 'en', 1.0, 'ta'), ('language_name', 'ఇంగ్లీష్', 'en', 1.0, 'te'), ('language_name', 'انگریزی', 'en', 1.0, 'ur'),
    ('language_name', 'bengali', 'bn', 1.0, 'en'), ('language_name', 'bangla', 'bn', 1.0, 'en'), ('language_name', 'बांग्ला', 'bn', 1.0, 'hi'),
    ('language_name', 'বাংলা', 'bn', 1.0, 'bn'), ('language_name', 'tamil', 'ta', 1.0, 'en'), ('language_name', 'தமிழ்', 'ta', 1.0, 'ta'),
    ('language_name', 'telugu', 'te', 1.0, 'en'), ('language_name', 'తెలుగు', 'te', 1.0, 'te'), ('language_name', 'marathi', 'mr', 1.0, 'en'),
    ('language_name', 'मराठी', 'mr', 1.0, 'hi'), ('language_name', 'urdu', 'ur', 1.0, 'en'), ('language_name', 'उर्दू', 'ur', 1.0, 'hi'),
    ('language_name', 'اردو', 'ur', 1.0, 'ur'), ('language_name', 'gujarati', 'gu', 1.0, 'en'), ('language_name', 'punjabi', 'pa', 1.0, 'en'),
    ('language_name', 'kannada', 'kn', 1.0, 'en'), ('language_name', 'malayalam', 'ml', 1.0, 'en'), ('language_name', 'odia', 'or', 1.0, 'en'),
    ('lang_only', 'only', 'before', 1.0, 'en'), ('lang_only', 'sirf', 'before', 1.0, 'hi-Latn'), ('lang_only', 'keval', 'before', 1.0, 'hi-Latn'),
    ('lang_only', 'केवल', 'before', 1.0, 'hi'), ('lang_only', 'सिर्फ', 'before', 1.0, 'hi'), ('lang_only', 'শুধু', 'before', 1.0, 'bn'),
    ('lang_only', 'only', 'after', 1.0, 'en'), ('lang_only', 'மட்டும்', 'after', 1.0, 'ta'), ('lang_only', 'మాత్రమే', 'after', 1.0, 'te'),
    ('lang_preferred', 'in', 'before', 1.0, 'en'), ('lang_preferred', 'prefer', 'before', 1.0, 'en'),
    ('lang_preferred', 'preferably', 'before', 1.0, 'en'), ('lang_preferred', 'preferred', 'after', 1.0, 'en'),
    ('lang_preferred', 'preferably', 'after', 1.0, 'en'), ('lang_preferred', 'medium', 'after', 1.0, 'en'),
    ('lang_preferred', 'me', 'after', 1.0, 'hi-Latn'), ('lang_preferred', 'mein', 'after', 1.0, 'hi-Latn'),
    ('lang_preferred', 'mai', 'after', 1.0, 'hi-Latn'), ('lang_preferred', 'में', 'after', 1.0, 'hi'),
    ('lang_preferred', 'माध्यम', 'after', 1.0, 'hi'), ('lang_preferred', 'मध्ये', 'after', 1.0, 'mr'), ('lang_preferred', 'میں', 'after', 1.0, 'ur'),
    ('lang_locative', 'বাংলায়', 'bn', 1.0, 'bn'), ('lang_locative', 'ইংরেজিতে', 'en', 1.0, 'bn'), ('lang_locative', 'হিন্দিতে', 'hi', 1.0, 'bn'),
    ('lang_locative', 'தமிழில்', 'ta', 1.0, 'ta'), ('lang_locative', 'ஆங்கிலத்தில்', 'en', 1.0, 'ta'), ('lang_locative', 'இந்தியில்', 'hi', 1.0, 'ta'),
    ('lang_locative', 'తెలుగులో', 'te', 1.0, 'te'), ('lang_locative', 'ఇంగ్లీషులో', 'en', 1.0, 'te'), ('lang_locative', 'హిందీలో', 'hi', 1.0, 'te'),
    ('lang_locative', 'मराठीत', 'mr', 1.0, 'mr'), ('lang_locative', 'इंग्रजीत', 'en', 1.0, 'mr'), ('lang_locative', 'हिंदीत', 'hi', 1.0, 'mr'),
    -- money, people, contact
    ('currency', '₹', null, 1.0, 'any'), ('currency', '/-', null, 1.0, 'any'), ('currency', 'rs', null, 1.0, 'en'),
    ('currency', 'inr', null, 1.0, 'en'), ('currency', 'rupees', null, 1.0, 'en'), ('currency', 'rupee', null, 1.0, 'en'),
    ('currency', 'रुपये', null, 1.0, 'hi'), ('currency', 'रुपए', null, 1.0, 'hi'), ('currency', 'টাকা', null, 1.0, 'bn'),
    ('currency', 'ரூபாய்', null, 1.0, 'ta'), ('currency', 'రూపాయలు', null, 1.0, 'te'), ('currency', 'روپے', null, 1.0, 'ur'),
    ('name_intro', 'my name is', null, 1.0, 'en'), ('name_intro', 'myself', 'capitalised', 1.0, 'en'),
    ('name_intro', 'this is', 'capitalised', 1.0, 'en'), ('name_intro', 'i am', 'capitalised', 1.0, 'en'),
    ('name_intro', 'i''m', 'capitalised', 1.0, 'en'), ('name_intro', 'mera naam', null, 1.0, 'hi-Latn'),
    ('name_intro', 'मेरा नाम', null, 1.0, 'hi'), ('name_intro', 'আমার নাম', null, 1.0, 'bn'), ('name_intro', 'என் பெயர்', null, 1.0, 'ta'),
    ('name_intro', 'నా పేరు', null, 1.0, 'te'), ('name_intro', 'میرا نام', null, 1.0, 'ur'),
    ('contact_cue', 'call', null, 1.0, 'en'), ('contact_cue', 'whatsapp', null, 1.0, 'en'), ('contact_cue', 'contact', null, 1.0, 'en'),
    ('contact_cue', 'number', null, 1.0, 'en'), ('contact_cue', 'mobile', null, 1.0, 'en'), ('contact_cue', 'phone', null, 1.0, 'en'),
    ('contact_cue', 'ph', null, 1.0, 'en'), ('contact_cue', 'mob', null, 1.0, 'en'), ('contact_cue', 'dm', null, 1.0, 'en'),
    ('contact_cue', 'text', null, 1.0, 'en'), ('contact_cue', 'msg', null, 1.0, 'en'), ('contact_cue', 'नंबर', null, 1.0, 'hi'),
    ('contact_cue', 'फोन', null, 1.0, 'hi'), ('contact_cue', 'मोबाइल', null, 1.0, 'hi'), ('contact_cue', 'संपर्क', null, 1.0, 'hi'),
    -- words with two meanings, settled by context — never guessed
    ('ambiguous', 'spring', 'spring_boot', 1.0, 'en'), ('ambiguous', 'java', 'java', 1.0, 'en'), ('ambiguous', 'gate', 'gate', 1.0, 'en'),
    ('ambiguous_acronym', 'gate', 'gate', 1.0, 'en'),
    ('ambiguous_needs', 'java', 'spring_boot', 1.0, 'en'), ('ambiguous_needs', 'boot', 'spring_boot', 1.0, 'en'),
    ('ambiguous_needs', 'framework', 'spring_boot', 1.0, 'en'), ('ambiguous_needs', 'backend', 'spring_boot', 1.0, 'en'),
    ('ambiguous_needs', 'microservices', 'spring_boot', 1.0, 'en'), ('ambiguous_needs', 'api', 'spring_boot', 1.0, 'en'),
    ('ambiguous_needs', 'hibernate', 'spring_boot', 1.0, 'en'), ('ambiguous_needs', 'developer', 'spring_boot', 1.0, 'en'),
    ('ambiguous_needs', 'coding', 'spring_boot', 1.0, 'en'), ('ambiguous_needs', 'programming', 'spring_boot', 1.0, 'en'),
    ('ambiguous_needs', 'software', 'spring_boot', 1.0, 'en'),
    ('ambiguous_needs', 'programming', 'java', 1.0, 'en'), ('ambiguous_needs', 'developer', 'java', 1.0, 'en'),
    ('ambiguous_needs', 'coding', 'java', 1.0, 'en'), ('ambiguous_needs', 'code', 'java', 1.0, 'en'), ('ambiguous_needs', 'oops', 'java', 1.0, 'en'),
    ('ambiguous_needs', 'spring', 'java', 1.0, 'en'), ('ambiguous_needs', 'dsa', 'java', 1.0, 'en'), ('ambiguous_needs', 'backend', 'java', 1.0, 'en'),
    ('ambiguous_needs', 'jvm', 'java', 1.0, 'en'), ('ambiguous_needs', 'selenium', 'java', 1.0, 'en'), ('ambiguous_needs', 'interview', 'java', 1.0, 'en'),
    ('ambiguous_needs', 'software', 'java', 1.0, 'en'),
    ('ambiguous_needs', 'exam', 'gate', 1.0, 'en'), ('ambiguous_needs', 'cse', 'gate', 1.0, 'en'), ('ambiguous_needs', 'ece', 'gate', 1.0, 'en'),
    ('ambiguous_needs', 'mechanical', 'gate', 1.0, 'en'), ('ambiguous_needs', 'iisc', 'gate', 1.0, 'en'), ('ambiguous_needs', 'psu', 'gate', 1.0, 'en'),
    ('ambiguous_needs', 'mtech', 'gate', 1.0, 'en'), ('ambiguous_needs', 'rank', 'gate', 1.0, 'en'), ('ambiguous_needs', 'aptitude', 'gate', 1.0, 'en'),
    ('ambiguous_needs', 'preparation', 'gate', 1.0, 'en'),
    ('ambiguous_against', 'season', 'spring_boot', 1.0, 'en'), ('ambiguous_against', 'flowers', 'spring_boot', 1.0, 'en'),
    ('ambiguous_against', 'festival', 'spring_boot', 1.0, 'en'), ('ambiguous_against', 'holiday', 'spring_boot', 1.0, 'en'),
    ('ambiguous_against', 'semester', 'spring_boot', 1.0, 'en'), ('ambiguous_against', 'break', 'spring_boot', 1.0, 'en'),
    ('ambiguous_against', 'island', 'java', 1.0, 'en'), ('ambiguous_against', 'indonesia', 'java', 1.0, 'en'),
    ('ambiguous_against', 'jakarta', 'java', 1.0, 'en'), ('ambiguous_against', 'bali', 'java', 1.0, 'en'),
    ('ambiguous_against', 'travel', 'java', 1.0, 'en'), ('ambiguous_against', 'trip', 'java', 1.0, 'en'),
    ('ambiguous_against', 'tour', 'java', 1.0, 'en'), ('ambiguous_against', 'tourism', 'java', 1.0, 'en'),
    ('ambiguous_against', 'coffee', 'java', 1.0, 'en'), ('ambiguous_against', 'beach', 'java', 1.0, 'en'),
    ('ambiguous_against', 'door', 'gate', 1.0, 'en'), ('ambiguous_against', 'lock', 'gate', 1.0, 'en'),
    ('ambiguous_against', 'boarding', 'gate', 1.0, 'en'), ('ambiguous_against', 'airport', 'gate', 1.0, 'en')
  ) as v(k, t, v, w, l)
on conflict do nothing;

-- ═══════════════════════════════════════════════════════════════════════
--  ASSERTED IN THE CHAIN: shape, grants, RLS — before the PGlite harness's
--  blanket re-grant, so this is where a revoke is checked locally.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_sig  text;
  v_cols text;
  v_tbl  text;
begin
  -- No column anywhere in this feature can hold the poster's identity or a secret.
  select string_agg(c.table_name || '.' || c.column_name, ', ') into v_cols
    from information_schema.columns c
   where c.table_schema = 'public'
     and (c.table_name like 'campaign\_demand\_%' or c.table_name like 'demand\_%')
     and c.column_name ~ '(name|handle|phone|email|author|poster|username|profile|contact|password|secret|token|credential|api_key|cookie|ip_addr|user_agent)';
  if v_cols is not null then
    raise exception '235: a demand-signal table carries a column it must not: %', v_cols;
  end if;

  foreach v_tbl in array array['demand_topic_concepts', 'demand_topic_terms', 'demand_lexicon_terms',
                               'campaign_demand_imports', 'campaign_demand_signals'] loop
    if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relname = v_tbl and c.relrowsecurity) then
      raise exception '235: RLS is not on for %', v_tbl;
    end if;
    if has_table_privilege('anon', 'public.' || v_tbl, 'select')
       or has_table_privilege('anon', 'public.' || v_tbl, 'insert')
       or has_table_privilege('authenticated', 'public.' || v_tbl, 'insert')
       or has_table_privilege('authenticated', 'public.' || v_tbl, 'update')
       or has_table_privilege('authenticated', 'public.' || v_tbl, 'delete') then
      raise exception '235: % is writable or readable beyond what this migration grants', v_tbl;
    end if;
  end loop;

  foreach v_sig in array array[
    'public.demand_signals_board(uuid)',
    'public.demand_signal_add(uuid,jsonb)',
    'public.demand_signal_import(uuid,text,text,jsonb,jsonb)',
    'public.demand_signal_set_status(uuid,text,text)',
    'public.demand_signal_set_source_status(uuid,text)',
    'public.demand_signals_admin_list(uuid,text,text,text)',
    'public.demand_signals_purge_expired()',
    'public.demand_vocab_snapshot()',
    'public.demand_vocab_admin_list()',
    'public.demand_vocab_save_concept(text,text,text,text[],text[],text[],boolean,text)',
    'public.demand_vocab_save_term(uuid,text,text,text,boolean,text)',
    'public.demand_vocab_save_lexicon(uuid,text,text,text,numeric,text,boolean,text)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute') then
      raise exception '235: % is executable signed out', v_sig;
    end if;
    if not has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '235: % is not executable by a signed-in user', v_sig;
    end if;
  end loop;

  foreach v_sig in array array[
    'public.demand_signal_row_json(uuid)',
    'public.demand_signal_actor_role(uuid)',
    'public.demand_signals_purge_campaign(uuid)',
    'public.demand_signal_insert(uuid,jsonb,text,text,uuid,uuid)'
  ] loop
    if has_function_privilege('anon', v_sig, 'execute') or has_function_privilege('authenticated', v_sig, 'execute') then
      raise exception '235: internal helper % is callable by a session', v_sig;
    end if;
  end loop;

  if not has_function_privilege('authenticated', 'public.demand_signal_is_organizer(uuid)', 'execute') then
    raise exception '235: the policy helper lost its grant - every read of signals would raise';
  end if;

  -- The validators refuse what they exist to refuse.
  if public.demand_signal_url_ok('https://x.com/somebody/status/123') then raise exception '235: a handle-bearing X link passed'; end if;
  if public.demand_signal_url_ok('https://wa.me/919876543210') then raise exception '235: a phone-number link passed'; end if;
  if public.demand_signal_url_ok('https://www.reddit.com/user/somebody/') then raise exception '235: a profile link passed'; end if;
  if public.demand_signal_url_ok('http://www.reddit.com/r/x/comments/abc123/') then raise exception '235: an http link passed'; end if;
  if not public.demand_signal_url_ok('https://x.com/i/status/1790000000000000000') then raise exception '235: a canonical X link failed'; end if;
  if not public.demand_signal_url_ok('https://www.reddit.com/r/BPSC/comments/abc123/') then raise exception '235: a Reddit post failed'; end if;
  if public.demand_signal_text_clean('call 9876543210 for notes') then raise exception '235: a phone number passed the excerpt check'; end if;
  if public.demand_signal_text_clean('mail ravi.k@gmail.com') then raise exception '235: an email passed the excerpt check'; end if;
  if public.demand_signal_text_clean('dm @ravi_k') then raise exception '235: a handle passed the excerpt check'; end if;
  if not public.demand_signal_text_clean('बीपीएससी मुख्य परीक्षा के लिए मेंटर चाहिए, cutoffs 95 92 88 85 80') then
    raise exception '235: an ordinary post failed the excerpt check';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING. One block, one rollback.
--
--  Builds an organiser, a stranger and a pool, switches the flag on, drives
--  every organiser function end to end and every staff function as far as a
--  non-admin reaches (with the in-statement scope check that is every
--  statement), checks the refusals and the audit rows, purges an expired
--  row as the service role — then rolls the lot back.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_org      uuid := gen_random_uuid();
  v_other    uuid := gen_random_uuid();
  v_vertical text;
  v_campaign uuid;
  v_signal   uuid;
  v_quiet    uuid;
  v_res      json;
  v_stage    text := 'arrange';
  v_sig      jsonb;
begin
  begin
    select v.key into v_vertical from public.verticals v where v.enabled order by (v.key = 'bpsc') desc, v.key limit 1;
    if v_vertical is null then
      raise exception 'demand-probe-skip: no enabled track to hang a pool from';
    end if;

    insert into auth.users (id) values (v_org), (v_other);
    insert into public.profiles (id, full_name) values
      (v_org, 'Demand probe organiser'), (v_other, 'Demand probe stranger')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values
      (v_org, 'learner', 'active'), (v_other, 'learner', 'active')
      on conflict (user_id, role) do nothing;
    insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values (v_org, 'Demand signals migration probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_campaign;

    update public.feature_flags
       set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = false
     where key = 'enableCampaignDemandSignals';

    v_sig := jsonb_build_object(
      'platform', 'reddit', 'source_url', 'https://www.reddit.com/r/probe/comments/abc123/',
      'source_external_id', 't3_abc123',
      'excerpt', 'बीपीएससी मुख्य परीक्षा के उत्तर लेखन के लिए मेंटर चाहिए, weekend batch',
      'language', 'hi', 'language_confidence', 'high', 'script', 'Deva', 'requested_language', null,
      'intent', 'seeking', 'score', 75, 'opt_out', false, 'posted_at', (now() - interval '2 days'),
      'matched_terms', jsonb_build_array(jsonb_build_object('term', 'बीपीएससी', 'concept', 'bpsc', 'label', 'BPSC', 'relation', 'same')),
      'score_parts', jsonb_build_object('relevance', 50, 'reasons', jsonb_build_array('BPSC ✓')));

    -- ── as the organiser ─────────────────────────────────────────────
    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);

    v_res := public.demand_vocab_snapshot();
    if json_array_length(v_res->'concepts') < 10 or json_array_length(v_res->'terms') < 50
       or json_array_length(v_res->'lexicon') < 50 then
      raise exception '235: the vocabulary snapshot is missing its seed';
    end if;

    v_res := public.demand_signals_board(v_campaign);
    if (v_res->>'can_manage')::boolean is not true or json_array_length(v_res->'signals') <> 0 then
      raise exception '235: the organiser must manage an empty board, got %', v_res;
    end if;

    v_res := public.demand_signal_add(v_campaign, v_sig);
    if (v_res->>'created')::boolean is not true then raise exception '235: the first add must create a signal'; end if;
    v_signal := (v_res->'signal'->>'id')::uuid;
    v_res := public.demand_signal_add(v_campaign, v_sig);
    if (v_res->>'created')::boolean or (v_res->'signal'->>'seen_count')::int <> 2 then
      raise exception '235: the same link twice must be one signal seen twice, got %', v_res;
    end if;

    v_res := public.demand_signal_add(v_campaign, v_sig - 'source_url' - 'source_external_id'
                                                 || jsonb_build_object('platform', 'whatsapp', 'opt_out', true));
    if (v_res->>'created')::boolean is not true or v_res->'signal'->>'source_url' is not null then
      raise exception '235: a WhatsApp message must be stored without a link';
    end if;
    v_quiet := (v_res->'signal'->>'id')::uuid;

    begin
      perform public.demand_signal_add(v_campaign, v_sig || jsonb_build_object(
        'source_url', 'https://www.reddit.com/r/probe/comments/def456/', 'excerpt', 'BPSC mentor chahiye, mail ravi.k@gmail.com'));
      raise exception '235: an email in the excerpt must be refused';
    exception when others then
      if sqlerrm not like 'CONTACT_DETAILS_NOT_ALLOWED%' then raise; end if;
    end;
    begin
      perform public.demand_signal_add(v_campaign, v_sig || jsonb_build_object(
        'platform', 'x', 'source_url', 'https://x.com/somebody/status/123'));
      raise exception '235: a handle-bearing link must be refused';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;

    v_res := public.demand_signal_import(v_campaign, 'connector', 'fake',
      jsonb_build_array(
        v_sig,
        v_sig || jsonb_build_object('source_url', 'https://www.reddit.com/r/probe/comments/ghi789/', 'score', 50)),
      jsonb_build_object('received', 3, 'not_relevant', 1, 'refused', 0,
        'source_results', jsonb_build_array(
          jsonb_build_object('source', 'fake', 'ok', true, 'fetched', 3),
          jsonb_build_object('source', 'fake_b', 'ok', false, 'error', 'rate limited'))));
    if v_res->>'status' <> 'partial' or (v_res->>'added')::int <> 1 or (v_res->>'duplicates')::int <> 1 then
      raise exception '235: a run with one failed source must be partial with 1 added and 1 duplicate, got %', v_res;
    end if;
    begin
      perform public.demand_signal_import(v_campaign, 'import', null, jsonb_build_array(v_sig), jsonb_build_object('received', 1));
      raise exception '235: an organiser must not make a staff import';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    v_res := public.demand_signal_set_status(v_signal, 'contacted');
    if v_res->>'status' <> 'contacted' then raise exception '235: status did not change'; end if;
    begin
      perform public.demand_signal_set_status(v_quiet, 'contacted');
      raise exception '235: a poster who asked not to be contacted must not be marked contacted';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;
    v_res := public.demand_signal_set_source_status(v_signal, 'removed');
    if v_res->>'source_status' <> 'removed' then raise exception '235: the original must be reportable as removed'; end if;

    if (select count(*) from public.audit_log a
         where a.entity_id = v_signal::text
           and a.action in ('demand_signal.added', 'demand_signal.seen_again', 'demand_signal.status_changed',
                            'demand_signal.source_status_changed')) < 4 then
      raise exception '235: every change to a signal must be audited';
    end if;

    -- Staff functions as a non-admin: every statement runs, nothing is written.
    begin
      perform public.demand_signals_admin_list(null, null, null, null);
      raise exception '235: admin_list must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.demand_vocab_admin_list();
      raise exception '235: vocab_admin_list must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.demand_vocab_save_term(null, 'bpsc', 'probe-term', 'en', true, 'probe');
      raise exception '235: vocab_save_term must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.demand_vocab_save_lexicon(null, 'seeking', 'probe-word', null, 1, 'en', true, 'probe');
      raise exception '235: vocab_save_lexicon must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    begin
      perform public.demand_vocab_save_concept('probe_concept', 'Probe', 'exam', '{}', '{}', '{}', true, 'probe');
      raise exception '235: vocab_save_concept must refuse a non-admin';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    if exists (select 1 from public.demand_topic_terms t where t.term = 'probe-term')
       or exists (select 1 from public.demand_topic_concepts c where c.key = 'probe_concept') then
      raise exception '235: a refused staff call changed the vocabulary';
    end if;
    begin
      perform public.demand_signals_purge_expired();
      raise exception '235: an organiser must not run the retention sweep';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    -- ── a stranger ───────────────────────────────────────────────────
    perform set_config('request.jwt.claim.sub', v_other::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_other::text, 'role', 'authenticated')::text, true);
    begin
      perform public.demand_signals_board(v_campaign);
      raise exception '235: a stranger must not read the board';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.demand_signal_add(v_campaign, v_sig);
      raise exception '235: a stranger must not add to another pool';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.demand_signal_set_status(v_signal, 'dismissed', 'not mine');
      raise exception '235: a stranger must not change a signal';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    -- ── retention, as the platform ───────────────────────────────────
    insert into public.campaign_demand_signals
      (campaign_id, platform, source_url, source_host, text_key, excerpt, language, language_confidence, script,
       intent, matched_terms, score, entry_method, created_at, expires_at)
    values
      (v_campaign, 'reddit', 'https://www.reddit.com/r/probe/comments/old999/', 'www.reddit.com',
       md5('an old bpsc post'), 'An old BPSC post, past retention', 'en', 'high', 'Latn', 'seeking',
       jsonb_build_array(jsonb_build_object('term', 'bpsc', 'concept', 'bpsc', 'label', 'BPSC')), 40, 'manual',
       now() - interval '100 days', now() - interval '10 days');
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_res := public.demand_signals_purge_expired();
    if (v_res->>'purged')::int < 1 then raise exception '235: the expired signal was not purged, got %', v_res; end if;

    -- ── signed out, and the flag off ─────────────────────────────────
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    begin
      perform public.demand_signals_board(v_campaign);
      raise exception '235: a signed-out caller must not read the board';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' and sqlerrm not like 'UNAUTHENTICATED%' then raise; end if;
    end;

    update public.feature_flags set rollout = 'none', learner_enabled = false, mentor_enabled = false
     where key = 'enableCampaignDemandSignals';
    perform set_config('request.jwt.claim.sub', v_org::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_org::text, 'role', 'authenticated')::text, true);
    begin
      perform public.demand_signals_board(v_campaign);
      raise exception '235: the board must be closed with the flag off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;
    begin
      perform public.demand_signal_add(v_campaign, v_sig);
      raise exception '235: adding must be closed with the flag off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;

    raise exception 'demand-probe-rollback';
  exception when others then
    if sqlerrm like 'demand-probe-rollback%' then
      raise notice '235: the demand-signal write path ran end to end and was rolled back';
    elsif v_stage = 'arrange' then
      raise notice '235: demand-signal probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '235:%' then
      raise;
    else
      raise exception '235: the demand-signal write path is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- And the rollback really happened: the flag is off and no signal was left.
do $$
declare
  v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enableCampaignDemandSignals';
  if not found then raise exception '235: enableCampaignDemandSignals was not created'; end if;
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '235: enableCampaignDemandSignals must ship off (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not false or v_flag.mentor_enabled is not false or v_flag.anonymous_enabled is not false then
    raise exception '235: every audience must be explicitly off, not inherited';
  end if;
  if v_flag.is_connected is not true then
    raise exception '235: the flag must be marked connected - it has a runtime reader';
  end if;
  if exists (select 1 from public.campaign_demand_signals) or exists (select 1 from public.campaign_demand_imports) then
    raise exception '235: the probe left rows behind - the rollback did not take';
  end if;
  if (select count(*) from public.demand_topic_concepts) < 50 or (select count(*) from public.demand_lexicon_terms) < 200 then
    raise exception '235: the vocabulary seed did not land';
  end if;
end $$;
