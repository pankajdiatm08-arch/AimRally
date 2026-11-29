-- ═══════════════════════════════════════════════════════════════════════
--  215 — LEADOPS: CONSENTED LEAD INTELLIGENCE, MULTI-PLATFORM RUNS, AND A
--        `growth` SCOPE THAT CANNOT REACH MONEY, SAFETY OR IDENTITY
-- ═══════════════════════════════════════════════════════════════════════
--
--  Growth staff need to see who asked a question about BPSC on YouTube
--  last week. They do not need to see a refund, a payout, a safety case,
--  a rank card or a feature flag. 023 drew its four scopes by CONSEQUENCE
--  rather than by screen; this adds the fifth on the same principle and
--  gives it nothing else.
--
--  ⚠️  `growth` IS NOT ADDED TO THE `admin_profiles.scopes` DEFAULT, AND
--      THAT IS WHAT MAKES THIS SHIP OFF.
--
--      023 set the default to the four scopes every staff admin holds.
--      Widening it here would hand every future admin a lead database as
--      a side effect of being made an admin. Instead it is granted
--      explicitly through `admin_set_scopes`, so on the day this deploys
--      the module is reachable by NOBODY — there is no separate feature
--      flag because there is nothing a second switch would add. A scope
--      nobody holds is already closed, and `admin_set_scopes` already
--      revokes at runtime, with an audit row, without a deploy.
--
--      The runtime kill switch that DOES matter is per source, not
--      global: `lead_sources.enabled`, which defaults FALSE. A scope
--      controls who may look; it does nothing about a misconfigured
--      connector hammering someone else's API at 3am. That switch has to
--      be where the damage is, and `leadops_ingest_signal` refuses a
--      disabled source outright.
--
-- ─── WHAT THIS DELIBERATELY REFUSES TO BUILD ──────────────────────────
--
--  An earlier design for this module proposed Python scrapers for
--  authenticated LinkedIn and Naukri profile pages, and a parser for
--  exported WhatsApp group transcripts that harvests member phone
--  numbers. NEITHER IS BUILT AND NEITHER GETS A CONNECTOR. Two reasons,
--  and both are structural rather than squeamish:
--
--  1. Scraping a page behind somebody else's login breaches their terms,
--     and this product already spends effort keeping off-platform
--     harvesting OUT — `src/lib/sessions/contentScan.ts` refuses a phone
--     number or a messaging handle typed into a question, a note or a
--     profile link. A module that harvests contact details at scale
--     while the question box refuses one of them is not a policy, it is
--     a leak with a nicer UI.
--
--  2. India's DPDP rules are built around notice, purpose and consent,
--     and `docs/compliance.md` already files provenance and consent as
--     first-class. Bulk collection of personal contact details with
--     neither is the specific thing those rules regulate, and this
--     product is India-first.
--
--  So `platform` and `connector` are CHECK-constrained allowlists, not
--  free text. A source that cannot be reached through an authorised API,
--  an approved export or a signed webhook cannot be stored, let alone
--  run — RLS and a CHECK say so, not a code comment the next contributor
--  is free to disagree with. Adding a source means adding a migration,
--  which means somebody reviews it.
--
-- ─── ONE HUMAN, MANY ACCOUNTS ─────────────────────────────────────────
--
--  A run searches SEVERAL platforms at once and targets a persona, so
--  the same person can arrive three times in one run. `crm_leads` is
--  therefore the HUMAN and `lead_identities` is the per-platform
--  account — the same shape the product already uses for people, where
--  roles are memberships rather than a column.
--
--  ⚠️  TWO ACCOUNTS ARE COLLAPSED ONLY ON A SHARED STRONG IDENTIFIER —
--      a normalised email address, or the last ten digits of a phone
--      number. `dedupe_key` holds it and is UNIQUE.
--
--      NOT on a matching handle. "rahul_sharma" on Reddit and
--      "rahul_sharma" on YouTube are very often two different people,
--      and under DPDP, merging two humans' records is a worse failure
--      than holding two records for one human. So where there is no
--      strong identifier the rows stay separate, the console SAYS they
--      may be the same person, and nobody is quietly conflated.
--
--      The consequence is stated rather than hidden: an opt-out on one
--      row cannot reach a duplicate we could not detect. What it CAN
--      reach, it does — `leadops_suppress_lead` fans out across every
--      lead sharing a contact route with the one being suppressed.
--
-- ─── PROVENANCE IS COLUMNS, NOT CULTURE ───────────────────────────────
--
--  Every lead row can answer, in SQL, without asking anybody:
--    where did this come from        lead_activities.source_id/platform/source_url
--    which account was it            lead_identities.platform/handle/profile_url
--    when was it observed            lead_activities.observed_at
--    why are we still holding it     crm_leads.retention_basis/retention_until
--    was the contact route public    lead_contacts.consent_basis (+ CHECK)
--    when did we last use it         crm_leads.last_contacted_at
--    did they ask us to stop         crm_leads.suppressed/suppressed_at
--
-- ─── SUPPRESSION IS ENFORCED, NOT DISPLAYED ───────────────────────────
--
--  "Do not contact me again" has to survive a stale browser tab, a
--  half-written admin screen and a connector that re-ingests the same
--  person tomorrow. So it is four database rules, not a filter in a
--  query: a CHECK pinning the stage, a trigger forcing every score to
--  zero, a trigger refusing the outbound outreach row outright, and a
--  fan-out across shared contact routes.
--
-- ─── WHY THE PROBE AT THE BOTTOM WRITES ROWS ──────────────────────────
--
--  `create function` never resolves identifiers, and seven functions in
--  this repository have applied cleanly and been incapable of running.
--  211's lesson is that a probe must not touch real data; 125's lesson is
--  that a probe stopped by a scope check resolves nothing after it.
--
--  Both are satisfied here. `leadops_require_growth` returns for a caller
--  with no JWT (this migration, a scheduled sweep, `serviceStore()`) and
--  EXECUTE is revoked from `anon` and `public`, so the null branch is not
--  reachable from the unauthenticated API surface — the same load-bearing
--  null check 209 documents and `caller_may_touch_order` uses. That lets
--  the probe run every function to completion. The rows it writes go into
--  tables THIS FILE JUST CREATED and nothing else, and the whole block
--  ends in a `raise` caught by its own handler, so the implicit savepoint
--  undoes every one of them. Nothing is deleted: a savepoint rollback
--  fires no referential action and no trigger, which is exactly why 211
--  should have used one.
-- ═══════════════════════════════════════════════════════════════════════

-- ─── 1. The scope ──────────────────────────────────────────────────────
insert into public.admin_scopes (scope, label, description, sort_order)
values (
  'growth', 'Growth',
  'Lead sources, lead assignment, outreach and conversion. Sees no money, no safety case and no identity document.',
  50
)
on conflict (scope) do update set
  label = excluded.label,
  description = excluded.description,
  sort_order = excluded.sort_order;

comment on table public.admin_scopes is
  'Admin scopes. A row here is the only valid value for admin_profiles.scopes - enforced by trigger, because Postgres cannot foreign-key the elements of an array. 023 created four; 215 added growth. This comment no longer names a count, because the last one went stale the moment a fifth arrived.';

-- ─── 2. Where a lead may come from ────────────────────────────────────
create table public.lead_sources (
  id              uuid primary key default gen_random_uuid(),

  -- Allowlists, not free text. See the header: a source we cannot reach
  -- through an authorised API, an approved export or a signed webhook
  -- cannot be stored at all.
  platform        text not null check (platform in
                    ('youtube','reddit','telegram','whatsapp','import','webhook')),
  connector       text not null check (connector in
                    ('youtube_comments','reddit_search','telegram_bot',
                     'whatsapp_inbound','authorized_export','signed_webhook')),
  auth_mode       text not null check (auth_mode in
                    ('public_api','oauth','webhook','authorized_export')),

  label           text not null check (length(btrim(label)) between 3 and 120),

  -- A DEFAULT, not a property. A run names the persona it is looking
  -- for; this is only what to assume when the run does not say. The same
  -- Reddit source is used to look for partners on Monday and learners on
  -- Tuesday, which is why persona cannot live here alone.
  persona_hint    text not null default 'unknown' check (persona_hint in
                    ('recruiter','learner','mentor','institution','publisher','unknown')),

  -- ⚠️  THE RUNTIME KILL SWITCH, AND IT DEFAULTS OFF. A scope decides
  --     who may look at leads. It does nothing about a misconfigured
  --     connector calling somebody else's API in a loop, so the switch
  --     that stops THAT has to be per source.
  enabled         boolean not null default false,
  config          jsonb not null default '{}'::jsonb,

  -- A KEY NAME IN A SECRET MANAGER. Never a token, never a cookie, never
  -- a password. Rule 9 applies to more than bank details.
  secret_ref      text,

  -- Why we are allowed to read this source at all, in the operator's own
  -- words. Required, because "we had an API key" is not a lawful basis.
  authorisation_note text not null check (length(btrim(authorisation_note)) >= 20),

  -- How long a signal from this source may be retained before the sweep
  -- should drop it. Bounded so nobody can configure "forever".
  retention_days  int not null default 180 check (retention_days between 7 and 730),

  -- `cursor_token`, not `cursor`: CURSOR is a plpgsql keyword and a column
  -- of that name is a trap waiting for the first function that touches it.
  cursor_token    text,
  last_run_at     timestamptz,
  last_success_at timestamptz,
  last_error      text,
  created_by      uuid references public.profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (platform, connector, label)
);

comment on column public.lead_sources.secret_ref is
  'Name of a key in the deployment secret manager. NEVER a token, a session cookie or a password.';
comment on column public.lead_sources.enabled is
  'Defaults FALSE. A source that was merely configured has not been approved to run. This is the per-source kill switch and the only global-ish off switch this module has.';

-- ─── 3. The person ────────────────────────────────────────────────────
create table public.crm_leads (
  id                uuid primary key default gen_random_uuid(),

  display_name      text,

  -- Every platform this human has been seen on, in one place, so the
  -- merged board does not have to join to find out.
  platforms         text[] not null default '{}',

  -- ⚠️  THE ONLY THING THAT COLLAPSES TWO PLATFORM ACCOUNTS INTO ONE
  --     HUMAN. `email:<lowercased>` or `phone:<last 10 digits>`, built by
  --     `leadops_dedupe_key`. NULL when we hold no strong identifier,
  --     which is the common case and is why it is nullable rather than
  --     backfilled with a guess.
  dedupe_key        text unique,

  persona           text not null default 'unknown' check (persona in
                      ('recruiter','learner','mentor','institution','publisher','unknown')),
  stage             text not null default 'new' check (stage in
                      ('new','researching','contactable','contacted','qualified',
                       'nurture','converted','lost','suppressed')),
  owner_user_id     uuid references public.profiles(id),

  -- ── Provenance and retention ─────────────────────────────────────
  retention_basis   text not null default 'public_business_signal' check (retention_basis in
                      ('public_business_signal','inbound_enquiry','authorised_export','partner_referral')),
  retention_until   timestamptz,
  last_contacted_at timestamptz,

  -- ── The opt-out ──────────────────────────────────────────────────
  suppressed        boolean not null default false,
  suppressed_at     timestamptz,
  suppression_reason text,
  suppression_source text check (suppression_source in
                      ('said_so_on_a_call','replied_stop','wrote_to_us','staff_judgement',
                       'shares_a_contact_route','unknown')),

  positive_engagement numeric(4,3) not null default 0
                      check (positive_engagement between 0 and 1),
  first_seen_at     timestamptz not null default now(),
  last_seen_at      timestamptz not null default now(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  -- ⚠️  A SUPPRESSED LEAD CANNOT SIT IN A WORKABLE STAGE. Without this a
  --     stale tab could reopen somebody who asked to be left alone, and
  --     every queue that filters by stage would happily hand them back.
  constraint crm_leads_suppressed_stage
    check (suppressed = false or stage = 'suppressed'),
  constraint crm_leads_suppressed_is_dated
    check (suppressed = false or suppressed_at is not null)
);

create index idx_crm_leads_stage      on public.crm_leads (stage, last_seen_at desc);
create index idx_crm_leads_owner      on public.crm_leads (owner_user_id);
create index idx_crm_leads_suppressed on public.crm_leads (suppressed) where suppressed;
create index idx_crm_leads_platforms  on public.crm_leads using gin (platforms);

comment on column public.crm_leads.suppressed is
  'The opt-out. Pinned to stage=suppressed by CHECK, forces every score to zero by trigger, refuses outbound outreach by trigger, and fans out to every lead sharing a contact route. Four rules, because one is a preference.';
comment on column public.crm_leads.dedupe_key is
  'Shared strong identifier. NEVER derived from a matching handle: two people with the same handle on two platforms are usually two people, and merging them is worse than duplicating one.';

-- ─── 3b. The per-platform accounts ────────────────────────────────────
create table public.lead_identities (
  id           uuid primary key default gen_random_uuid(),
  lead_id      uuid not null references public.crm_leads(id) on delete cascade,
  platform     text not null,

  -- sha256 of platform plus a stable public handle. UNIQUE across the
  -- table, so re-ingesting the same account never forks a second human.
  identity_key text not null unique check (length(identity_key) between 16 and 128),

  handle       text,
  profile_url  text,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  unique (lead_id, platform, identity_key)
);

create index idx_lead_identities_lead on public.lead_identities (lead_id);

-- ─── 4. How to reach them, and why we may ─────────────────────────────
create table public.lead_contacts (
  id            uuid primary key default gen_random_uuid(),
  lead_id       uuid not null references public.crm_leads(id) on delete cascade,
  kind          text not null check (kind in
                  ('email','phone','whatsapp','telegram','profile','website')),
  value         text not null check (length(btrim(value)) between 3 and 320),

  -- ⚠️  THERE IS NO ROW FOR A CONTACT ROUTE WE WERE NOT GIVEN. The
  --     reference implementation filtered these in TypeScript, which
  --     means one forgotten `.filter()` stores a harvested phone number.
  --     A CHECK cannot be forgotten.
  consent_basis text not null check (consent_basis in
                  ('public_profile','they_messaged_us','authorised_export','they_told_us')),
  public_or_consented boolean not null default true
                  check (public_or_consented = true),

  -- Normalised form of the strong identifiers, so a suppression can fan
  -- out across every lead holding the same route. Null for a profile or
  -- website URL, which identify an account rather than a human.
  dedupe_key    text,

  source_url    text,
  verified_at   timestamptz,
  last_used_at  timestamptz,
  created_at    timestamptz not null default now(),
  unique (lead_id, kind, value)
);

create index idx_lead_contacts_dedupe on public.lead_contacts (dedupe_key)
  where dedupe_key is not null;

-- ─── 5. What they actually did ────────────────────────────────────────
create table public.lead_activities (
  id           uuid primary key default gen_random_uuid(),
  signal_key   text not null unique,
  lead_id      uuid not null references public.crm_leads(id) on delete cascade,
  source_id    uuid references public.lead_sources(id) on delete set null,
  run_id       uuid,
  platform     text not null,
  observed_at  timestamptz not null,
  text_excerpt text not null check (length(text_excerpt) between 1 and 8000),
  source_url   text,
  metadata     jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

create index idx_lead_activities_recent on public.lead_activities (lead_id, observed_at desc);
create index idx_lead_activities_run    on public.lead_activities (run_id);

comment on column public.lead_activities.signal_key is
  'sha256 of platform plus the external id. UNIQUE, so re-running a connector is idempotent without the caller having to remember.';

-- ─── 6. What they seem to want ────────────────────────────────────────
create table public.lead_interests (
  lead_id           uuid not null references public.crm_leads(id) on delete cascade,
  domain            text not null,
  confidence        numeric(4,3) not null check (confidence between 0 and 1),
  evidence          jsonb not null default '[]'::jsonb,
  first_observed_at timestamptz not null default now(),
  last_observed_at  timestamptz not null default now(),
  primary key (lead_id, domain)
);

-- ─── 7. The score, which must explain itself ──────────────────────────
create table public.lead_scores (
  lead_id       uuid primary key references public.crm_leads(id) on delete cascade,
  score         smallint not null check (score between 0 and 100),
  band          text not null check (band in ('low','medium','high')),
  model_version text not null,

  -- ⚠️  A BARE NUMBER IS NOT A SCORE, IT IS A RUMOUR. There is no
  --     historical outcome data behind this and there cannot be until
  --     leads have converted, so the number is a WORK ORDER, not a
  --     probability. The CHECK makes an unexplained score unstorable.
  reasons       jsonb not null default '[]'::jsonb
                check (jsonb_typeof(reasons) = 'array' and jsonb_array_length(reasons) >= 1),

  scored_at     timestamptz not null default now()
);

comment on table public.lead_scores is
  'Priority score, 0-100. NOT a probability of purchase: nothing here is calibrated against a conversion outcome, because there are no conversions yet. Every row carries its own component breakdown in `reasons`.';

-- ─── 8. What we did about it ──────────────────────────────────────────
create table public.lead_outreach (
  id            uuid primary key default gen_random_uuid(),
  lead_id       uuid not null references public.crm_leads(id) on delete cascade,

  -- Nullable: an automated inbound acknowledgement has no human actor.
  -- A human action always sets it, because the RPC writes auth.uid().
  actor_user_id uuid references public.profiles(id),

  channel       text not null check (channel in
                  ('call','email','sms','whatsapp','telegram','in_app','other')),
  direction     text not null default 'outbound' check (direction in ('inbound','outbound')),
  outcome       text not null check (outcome in
                  ('attempted','no_answer','connected','interested','callback',
                   'not_interested','converted','wrong_contact','do_not_contact')),
  started_at    timestamptz not null default now(),
  ended_at      timestamptz,
  notes         text check (notes is null or length(notes) <= 4000),
  next_action_at timestamptz,

  recording_url       text,
  recording_consent_at timestamptz,
  created_at    timestamptz not null default now(),

  -- ⚠️  THE RECORDING RULE, AS A CONSTRAINT RATHER THAN A PROMISE. A
  --     recording with no captured consent cannot exist as a row. The
  --     RPC refuses it too, with a nameable code, but the RPC is not the
  --     only thing that could ever write here.
  constraint lead_outreach_recording_needs_consent
    check (recording_url is null or recording_consent_at is not null)
);

create index idx_lead_outreach_recent on public.lead_outreach (lead_id, started_at desc);

-- ─── 9. A run spans SEVERAL sources and targets ONE persona ───────────
create table public.lead_ingestion_runs (
  id             uuid primary key default gen_random_uuid(),

  -- ⚠️  PLURAL. The console picks YouTube, Reddit and Telegram together
  --     and gets one merged, deduplicated, scored list back. A run keyed
  --     to a single source could not express that, and stitching three
  --     single-source runs together in the UI would put the dedupe in
  --     the wrong place — in a React component instead of next to the
  --     unique index that actually enforces it.
  source_ids     uuid[] not null check (array_length(source_ids, 1) between 1 and 12),
  platforms      text[] not null default '{}',

  -- The persona this run was looking for. Overrides every source's
  -- `persona_hint` for the signals it ingests.
  target_persona text not null default 'unknown' check (target_persona in
                   ('recruiter','learner','mentor','institution','publisher','unknown')),

  started_at     timestamptz not null default now(),
  finished_at    timestamptz,
  status         text not null default 'running'
                 check (status in ('running','success','failed')),
  inserted_count int not null default 0 check (inserted_count >= 0),
  skipped_count  int not null default 0 check (skipped_count >= 0),
  merged_count   int not null default 0 check (merged_count >= 0),
  error          text,
  started_by     uuid references public.profiles(id)
);

create index idx_lead_runs_recent on public.lead_ingestion_runs (started_at desc);

comment on column public.lead_ingestion_runs.merged_count is
  'How many signals in this run landed on a human we already had, via lead_identities or a shared strong identifier. The honest measure of what multi-platform dedupe actually did.';

-- ─── 10. updated_at ───────────────────────────────────────────────────
create trigger trg_touch_lead_sources before update on public.lead_sources
  for each row execute function public.touch_updated_at();
create trigger trg_touch_crm_leads before update on public.crm_leads
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  RLS. DEFAULT DENY, THEN ONE EXPLICIT GRANT.
-- ═══════════════════════════════════════════════════════════════════════
--  SELECT for `growth` only. Not `growth or platform`: the reference
--  implementation offered both, and `platform` is the flags-and-roles
--  scope. Letting it read a lead database as well would undo the whole
--  point of adding a fifth scope.
--
--  There is NO insert, update or delete policy on any of these tables,
--  deliberately. 184's header says why that has teeth: a `.update()`
--  against a table with no UPDATE policy does not error, it matches zero
--  rows and returns success. So every write here goes through a
--  security-definer RPC, and a future contributor who adds a broad write
--  policy "to simplify the repository" is removing a guard.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.lead_sources        enable row level security;
alter table public.crm_leads           enable row level security;
alter table public.lead_identities     enable row level security;
alter table public.lead_contacts       enable row level security;
alter table public.lead_activities     enable row level security;
alter table public.lead_interests      enable row level security;
alter table public.lead_scores         enable row level security;
alter table public.lead_outreach       enable row level security;
alter table public.lead_ingestion_runs enable row level security;

create policy lead_sources_growth_read on public.lead_sources
  for select using (public.has_scope('growth'));
create policy crm_leads_growth_read on public.crm_leads
  for select using (public.has_scope('growth'));
create policy lead_identities_growth_read on public.lead_identities
  for select using (public.has_scope('growth'));
create policy lead_contacts_growth_read on public.lead_contacts
  for select using (public.has_scope('growth'));
create policy lead_activities_growth_read on public.lead_activities
  for select using (public.has_scope('growth'));
create policy lead_interests_growth_read on public.lead_interests
  for select using (public.has_scope('growth'));
create policy lead_scores_growth_read on public.lead_scores
  for select using (public.has_scope('growth'));
create policy lead_outreach_growth_read on public.lead_outreach
  for select using (public.has_scope('growth'));
create policy lead_ingestion_runs_growth_read on public.lead_ingestion_runs
  for select using (public.has_scope('growth'));

-- ═══════════════════════════════════════════════════════════════════════
--  SUPPRESSION, ENFORCED FOUR WAYS
-- ═══════════════════════════════════════════════════════════════════════

-- A score written for a suppressed person is forced to zero rather than
-- refused: refusing it would make a re-ingest fail noisily and tempt
-- somebody to skip the write, which is how a stale high score survives.
create or replace function public.leadops_score_respects_suppression()
returns trigger
language plpgsql
as $$
declare v_suppressed boolean;
begin
  select l.suppressed into v_suppressed
  from public.crm_leads l where l.id = new.lead_id;

  if coalesce(v_suppressed, false) then
    new.score := 0;
    new.band := 'low';
    new.reasons := jsonb_build_array(jsonb_build_object(
      'key', 'suppressed',
      'label', 'Asked not to be contacted',
      'weight', 0,
      'contribution', 0,
      'detail', 'Every other component is ignored while this is true.'));
  end if;
  return new;
end;
$$;

create trigger trg_lead_scores_suppression
  before insert or update on public.lead_scores
  for each row execute function public.leadops_score_respects_suppression();

-- And when somebody opts out AFTER a score was written, the existing row
-- is zeroed in the same statement. A trigger on the score table alone
-- would leave yesterday's 84 sitting in the queue.
create or replace function public.leadops_suppression_zeroes_score()
returns trigger
language plpgsql
as $$
begin
  if new.suppressed and not coalesce(old.suppressed, false) then
    update public.lead_scores s
       set score = 0, band = 'low', scored_at = now()
     where s.lead_id = new.id;
  end if;
  return new;
end;
$$;

create trigger trg_crm_leads_suppression_zeroes_score
  after update on public.crm_leads
  for each row execute function public.leadops_suppression_zeroes_score();

-- The one that actually protects the person: no outbound row, at all.
create or replace function public.leadops_no_outreach_to_suppressed()
returns trigger
language plpgsql
as $$
declare v_suppressed boolean;
begin
  if new.direction <> 'outbound' then
    return new;
  end if;

  select l.suppressed into v_suppressed
  from public.crm_leads l where l.id = new.lead_id;

  if coalesce(v_suppressed, false) then
    raise exception 'LEAD_SUPPRESSED: this person asked not to be contacted again';
  end if;
  return new;
end;
$$;

create trigger trg_lead_outreach_respects_suppression
  before insert or update on public.lead_outreach
  for each row execute function public.leadops_no_outreach_to_suppressed();

-- ═══════════════════════════════════════════════════════════════════════
--  THE GUARD
-- ═══════════════════════════════════════════════════════════════════════
--  ⚠️  READ THE NULL BRANCH BEFORE CHANGING IT.
--
--      auth.uid() is NULL for `service_role`, for a scheduled sweep, for
--      a webhook handler and for this migration's own probe. It is also
--      NULL for `anon` — which is why EXECUTE is revoked from `anon` and
--      `public` on every function below. Remove that revoke and this
--      guard opens a lead database to the internet.
--
--      Same shape as `caller_may_touch_order` (212) and the null check
--      209 documents. Written once so there is one place to audit.
create or replace function public.leadops_require_growth()
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if not public.has_scope('growth') then
    raise exception 'SCOPE_REQUIRED: this action needs the growth scope';
  end if;
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  THE ONLY THING ALLOWED TO DECIDE TWO ACCOUNTS ARE ONE PERSON
-- ═══════════════════════════════════════════════════════════════════════
--  Last ten digits for a phone, matching the convention 034's identifier
--  resolution already uses. Anything shorter is not an Indian mobile and
--  is more likely to be a typo than a match.
--
--  A profile URL and a website are NOT strong identifiers: two people
--  can share a company website, and a profile URL identifies an account
--  which is what `lead_identities` is already for.
create or replace function public.leadops_dedupe_key(p_kind text, p_value text)
returns text
language sql immutable
as $$
  select case
    when p_value is null or btrim(p_value) = '' then null
    when p_kind = 'email' then 'email:' || lower(btrim(p_value))
    when p_kind in ('phone','whatsapp') then
      case
        when length(regexp_replace(p_value, '[^0-9]', '', 'g')) >= 10
        then 'phone:' || right(regexp_replace(p_value, '[^0-9]', '', 'g'), 10)
        else null
      end
    else null
  end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  WRITES
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.leadops_upsert_source(
  p_source_id uuid,
  p_platform text,
  p_connector text,
  p_auth_mode text,
  p_label text,
  p_persona_hint text,
  p_authorisation_note text,
  p_config jsonb,
  p_secret_ref text,
  p_retention_days int,
  p_enabled boolean,
  p_reason text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_before jsonb;
  v_after  jsonb;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform public.leadops_require_growth();

  if v_reason is null then
    raise exception 'REASON_REQUIRED: say why this source is being configured';
  end if;
  if nullif(btrim(coalesce(p_authorisation_note, '')), '') is null then
    raise exception 'VALIDATION_FAILED: a source needs a written note saying what authorises us to read it';
  end if;

  if p_source_id is null then
    insert into public.lead_sources (
      platform, connector, auth_mode, label, persona_hint,
      authorisation_note, config, secret_ref, retention_days, enabled, created_by
    ) values (
      p_platform, p_connector, p_auth_mode, btrim(p_label),
      coalesce(p_persona_hint, 'unknown'), btrim(p_authorisation_note),
      coalesce(p_config, '{}'::jsonb), nullif(btrim(coalesce(p_secret_ref, '')), ''),
      coalesce(p_retention_days, 180), coalesce(p_enabled, false), v_uid
    )
    returning id into v_id;
  else
    select to_jsonb(s) into v_before from public.lead_sources s where s.id = p_source_id;
    if v_before is null then
      raise exception 'NOT_FOUND: no such lead source';
    end if;

    update public.lead_sources s
       set label              = coalesce(btrim(p_label), s.label),
           persona_hint       = coalesce(p_persona_hint, s.persona_hint),
           authorisation_note = btrim(p_authorisation_note),
           config             = coalesce(p_config, s.config),
           secret_ref         = coalesce(nullif(btrim(coalesce(p_secret_ref, '')), ''), s.secret_ref),
           retention_days     = coalesce(p_retention_days, s.retention_days),
           enabled            = coalesce(p_enabled, s.enabled)
     where s.id = p_source_id;
    v_id := p_source_id;
  end if;

  select to_jsonb(s) into v_after from public.lead_sources s where s.id = v_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin',
     case when p_source_id is null then 'leadops.source_created' else 'leadops.source_updated' end,
     'lead_source', v_id::text, v_reason,
     jsonb_build_object('before', v_before, 'after', v_after));

  return jsonb_build_object('sourceId', v_id, 'enabled', (v_after ->> 'enabled')::boolean);
end;
$$;

-- ── A run: several sources, one persona ───────────────────────────────
--  Refuses a disabled source at the door rather than per signal, so a
--  half-approved selection fails loudly instead of quietly returning
--  fewer results than the operator asked for.
create or replace function public.leadops_start_run(
  p_source_ids uuid[],
  p_target_persona text,
  p_reason text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_id        uuid;
  v_ids       uuid[];
  v_platforms text[] := '{}'::text[];
  v_n         int;
  v_disabled  text;
  v_persona   text := coalesce(nullif(p_target_persona, ''), 'unknown');
begin
  perform public.leadops_require_growth();

  if p_source_ids is null or array_length(p_source_ids, 1) is null then
    raise exception 'VALIDATION_FAILED: choose at least one source to search';
  end if;

  -- Deduplicated first: the same source twice in one selection is a
  -- client mistake, not a reason to refuse, and leaving it would make
  -- the count check below fire on a perfectly valid request.
  v_ids := array(select distinct unnest(p_source_ids));

  select count(*), coalesce(array_agg(distinct s.platform), '{}'::text[])
    into v_n, v_platforms
  from public.lead_sources s where s.id = any (v_ids);

  if v_n <> cardinality(v_ids) then
    raise exception 'NOT_FOUND: one of those sources does not exist';
  end if;

  select s.label into v_disabled
  from public.lead_sources s
  where s.id = any (v_ids) and not s.enabled
  limit 1;

  if v_disabled is not null then
    raise exception 'SOURCE_DISABLED: % is configured but not approved to run', v_disabled;
  end if;

  insert into public.lead_ingestion_runs
    (source_ids, platforms, target_persona, started_by)
  values
    (v_ids, v_platforms, v_persona, v_uid)
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'leadops.run_started', 'lead_run', v_id::text,
     nullif(btrim(coalesce(p_reason, '')), ''),
     jsonb_build_object('platforms', to_jsonb(v_platforms),
                        'targetPersona', v_persona,
                        'sourceCount', v_n));

  return jsonb_build_object(
    'runId', v_id,
    'platforms', to_jsonb(v_platforms),
    'targetPersona', v_persona);
end;
$$;

-- ── Ingestion ─────────────────────────────────────────────────────────
--  Idempotent on `signal_key`, so a connector re-reading the same page
--  inserts nothing and says so. The caller does not have to be careful.
--
--  ⚠️  RESOLUTION ORDER IS THE DEDUPE, AND IT IS DELIBERATE:
--        1. a strong identifier we already hold  -> the same human
--        2. this exact platform account          -> the same human
--        3. neither                              -> a new human
--      Step 1 before step 2 is what collapses the same person found on
--      YouTube and on Reddit inside one run.
--
--  ⚠️  NO AUDIT ROW PER SIGNAL. Rule 6 is about privileged MUTATIONS by a
--      person; a connector reading a public comment thread is neither.
--      The RUN is audited, at start and at finish, which is the thing a
--      human actually authorised.
create or replace function public.leadops_ingest_signal(
  p_run_id       uuid,
  p_source_id    uuid,
  p_signal_key   text,
  p_identity_key text,
  p_observed_at  timestamptz,
  p_text         text,
  p_display_name text,
  p_handle       text,
  p_profile_url  text,
  p_source_url   text,
  p_persona      text,
  p_contacts     jsonb,
  p_interests    jsonb,
  p_metadata     jsonb
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_source     public.lead_sources%rowtype;
  v_run        public.lead_ingestion_runs%rowtype;
  v_lead_id    uuid;
  v_suppressed boolean := false;
  v_merged     boolean := false;
  v_rows       int := 0;
  v_contact    jsonb;
  v_interest   jsonb;
  v_basis      text;
  v_key        text;
  v_strong     text;
  v_persona    text;
  v_basis_ret  text;
begin
  perform public.leadops_require_growth();

  if nullif(btrim(coalesce(p_signal_key, '')), '') is null
     or nullif(btrim(coalesce(p_identity_key, '')), '') is null then
    raise exception 'VALIDATION_FAILED: a signal needs both a signal key and an identity key';
  end if;
  if nullif(btrim(coalesce(p_text, '')), '') is null then
    raise exception 'VALIDATION_FAILED: a signal with no text is not evidence of anything';
  end if;
  if p_observed_at is null or p_observed_at > now() + interval '1 day' then
    raise exception 'VALIDATION_FAILED: observed_at must be a real, past observation';
  end if;

  select * into v_source from public.lead_sources s where s.id = p_source_id;
  if not found then
    raise exception 'NOT_FOUND: no such lead source';
  end if;
  if not v_source.enabled then
    raise exception 'SOURCE_DISABLED: this source is configured but not approved to run';
  end if;

  if p_run_id is not null then
    select * into v_run from public.lead_ingestion_runs r where r.id = p_run_id;
    if not found then
      raise exception 'NOT_FOUND: no such run';
    end if;
  end if;

  -- The run's target persona wins, then the signal's own hint, then the
  -- source default. A run is the thing the operator just chose.
  v_persona := coalesce(
    nullif(v_run.target_persona, 'unknown'),
    nullif(p_persona, ''),
    v_source.persona_hint,
    'unknown');

  v_basis_ret := case v_source.auth_mode
    when 'authorized_export' then 'authorised_export'
    when 'webhook'           then 'inbound_enquiry'
    else 'public_business_signal'
  end;

  -- ── 1. A strong identifier we already hold? ──────────────────────
  for v_contact in select * from jsonb_array_elements(coalesce(p_contacts, '[]'::jsonb))
  loop
    v_key := public.leadops_dedupe_key(v_contact ->> 'kind', v_contact ->> 'value');
    continue when v_key is null;
    continue when nullif(btrim(coalesce(v_contact ->> 'consentBasis', '')), '') is null;
    v_strong := coalesce(v_strong, v_key);
    select l.id into v_lead_id from public.crm_leads l where l.dedupe_key = v_key;
    exit when v_lead_id is not null;
  end loop;

  -- ── 2. This exact platform account? ──────────────────────────────
  if v_lead_id is null then
    select i.lead_id into v_lead_id
    from public.lead_identities i where i.identity_key = p_identity_key;
  else
    v_merged := true;
  end if;

  -- ── 3. Neither. A person we have not met. ────────────────────────
  if v_lead_id is null then
    insert into public.crm_leads (
      display_name, platforms, dedupe_key, persona,
      retention_basis, retention_until, first_seen_at, last_seen_at
    ) values (
      nullif(btrim(coalesce(p_display_name, '')), ''),
      array[v_source.platform],
      v_strong,
      v_persona,
      v_basis_ret,
      p_observed_at + make_interval(days => v_source.retention_days),
      p_observed_at,
      p_observed_at
    )
    returning id, suppressed into v_lead_id, v_suppressed;
  else
    update public.crm_leads l
       set display_name    = coalesce(l.display_name, nullif(btrim(coalesce(p_display_name, '')), '')),
           platforms       = (select array_agg(distinct x)
                                from unnest(l.platforms || v_source.platform) x),
           dedupe_key      = coalesce(l.dedupe_key, v_strong),
           retention_until = greatest(l.retention_until,
                               p_observed_at + make_interval(days => v_source.retention_days)),
           last_seen_at    = greatest(l.last_seen_at, p_observed_at)
     where l.id = v_lead_id
    returning l.suppressed into v_suppressed;
  end if;

  -- The platform account, recorded once, never forked.
  insert into public.lead_identities
    (lead_id, platform, identity_key, handle, profile_url)
  values
    (v_lead_id, v_source.platform, p_identity_key,
     nullif(btrim(coalesce(p_handle, '')), ''),
     nullif(btrim(coalesce(p_profile_url, '')), ''))
  on conflict (identity_key) do update set last_seen_at = now();

  insert into public.lead_activities
    (signal_key, lead_id, source_id, run_id, platform, observed_at,
     text_excerpt, source_url, metadata)
  values
    (p_signal_key, v_lead_id, v_source.id, p_run_id, v_source.platform, p_observed_at,
     left(p_text, 8000), nullif(btrim(coalesce(p_source_url, '')), ''),
     coalesce(p_metadata, '{}'::jsonb))
  on conflict (signal_key) do nothing;

  -- `row_count` after an ON CONFLICT DO NOTHING is 0 when the signal was
  -- already known. That is the whole idempotency story: the caller does
  -- not have to remember what it read last time.
  get diagnostics v_rows = row_count;

  -- ⚠️  A CONTACT ROUTE WITH NO STATED BASIS IS DROPPED, NOT DEFAULTED.
  --     Defaulting it to 'public_profile' would launder a harvested value
  --     into a consented one, and the CHECK on the table would happily
  --     accept it because the string is legal.
  for v_contact in select * from jsonb_array_elements(coalesce(p_contacts, '[]'::jsonb))
  loop
    v_basis := v_contact ->> 'consentBasis';
    continue when v_basis is null;
    continue when v_basis not in ('public_profile','they_messaged_us','authorised_export','they_told_us');
    continue when nullif(btrim(coalesce(v_contact ->> 'value', '')), '') is null;

    insert into public.lead_contacts
      (lead_id, kind, value, consent_basis, dedupe_key, source_url)
    values
      (v_lead_id, v_contact ->> 'kind', btrim(v_contact ->> 'value'), v_basis,
       public.leadops_dedupe_key(v_contact ->> 'kind', v_contact ->> 'value'),
       nullif(btrim(coalesce(v_contact ->> 'sourceUrl', '')), ''))
    on conflict (lead_id, kind, value) do nothing;
  end loop;

  for v_interest in select * from jsonb_array_elements(coalesce(p_interests, '[]'::jsonb))
  loop
    continue when nullif(btrim(coalesce(v_interest ->> 'domain', '')), '') is null;
    insert into public.lead_interests (lead_id, domain, confidence, evidence)
    values (v_lead_id, v_interest ->> 'domain',
            least(1, greatest(0, coalesce((v_interest ->> 'confidence')::numeric, 0))),
            coalesce(v_interest -> 'evidence', '[]'::jsonb))
    on conflict (lead_id, domain) do update set
      confidence       = greatest(lead_interests.confidence, excluded.confidence),
      evidence         = excluded.evidence,
      last_observed_at = now();
  end loop;

  return jsonb_build_object(
    'leadId', v_lead_id,
    'inserted', v_rows > 0,
    'mergedAcrossPlatforms', v_merged,
    'suppressed', coalesce(v_suppressed, false));
end;
$$;

-- ── Finishing a run ───────────────────────────────────────────────────
--  `p_cursors` is `{"<sourceId>": "<cursor>"}`, because a multi-source
--  run advances several cursors and one scalar could only carry one.
create or replace function public.leadops_finish_run(
  p_run_id   uuid,
  p_status   text,
  p_inserted int,
  p_skipped  int,
  p_merged   int,
  p_error    text,
  p_cursors  jsonb
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_run public.lead_ingestion_runs%rowtype;
  v_key text;
begin
  perform public.leadops_require_growth();

  if p_status is null or p_status not in ('running','success','failed') then
    raise exception 'VALIDATION_FAILED: a run is running, success or failed';
  end if;

  select * into v_run from public.lead_ingestion_runs r where r.id = p_run_id;
  if not found then
    raise exception 'NOT_FOUND: no such run';
  end if;

  update public.lead_ingestion_runs r
     set status         = p_status,
         inserted_count = greatest(0, coalesce(p_inserted, 0)),
         skipped_count  = greatest(0, coalesce(p_skipped, 0)),
         merged_count   = greatest(0, coalesce(p_merged, 0)),
         error          = nullif(btrim(coalesce(p_error, '')), ''),
         finished_at    = case when p_status = 'running' then null else now() end
   where r.id = p_run_id;

  update public.lead_sources s
     set last_run_at     = now(),
         last_success_at = case when p_status = 'success' then now() else s.last_success_at end,
         last_error      = case when p_status = 'failed'
                                then nullif(btrim(coalesce(p_error, '')), '')
                                else null end
   where s.id = any (v_run.source_ids);

  for v_key in select jsonb_object_keys(coalesce(p_cursors, '{}'::jsonb))
  loop
    update public.lead_sources s
       set cursor_token = nullif(btrim(coalesce(p_cursors ->> v_key, '')), '')
     where s.id::text = v_key and s.id = any (v_run.source_ids);
  end loop;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'leadops.run_finished', 'lead_run', p_run_id::text, null,
     jsonb_build_object('status', p_status,
                        'inserted', coalesce(p_inserted, 0),
                        'skipped', coalesce(p_skipped, 0),
                        'merged', coalesce(p_merged, 0)));

  return jsonb_build_object('runId', p_run_id, 'status', p_status);
end;
$$;

-- ── The score ─────────────────────────────────────────────────────────
--  The arithmetic lives in TypeScript (`src/lib/leadops/scoring.ts`) so it
--  is unit-testable without a database; this is the only thing allowed to
--  WRITE it, and it refuses a score that does not explain itself.
create or replace function public.leadops_apply_score(
  p_lead_id       uuid,
  p_score         int,
  p_band          text,
  p_model_version text,
  p_reasons       jsonb
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.lead_scores%rowtype;
begin
  perform public.leadops_require_growth();

  if p_score is null or p_score < 0 or p_score > 100 then
    raise exception 'VALIDATION_FAILED: a priority score is an integer from 0 to 100';
  end if;
  if p_band is null or p_band not in ('low','medium','high') then
    raise exception 'VALIDATION_FAILED: band must be low, medium or high';
  end if;
  if p_reasons is null or jsonb_typeof(p_reasons) <> 'array' or jsonb_array_length(p_reasons) = 0 then
    raise exception 'VALIDATION_FAILED: a score with no component breakdown is not storable';
  end if;

  perform 1 from public.crm_leads l where l.id = p_lead_id;
  if not found then
    raise exception 'NOT_FOUND: no such lead';
  end if;

  insert into public.lead_scores (lead_id, score, band, model_version, reasons, scored_at)
  values (p_lead_id, p_score::smallint, p_band,
          coalesce(nullif(btrim(coalesce(p_model_version, '')), ''), 'unversioned'),
          p_reasons, now())
  on conflict (lead_id) do update set
    score         = excluded.score,
    band          = excluded.band,
    model_version = excluded.model_version,
    reasons       = excluded.reasons,
    scored_at     = now()
  returning * into v_row;

  return jsonb_build_object('leadId', p_lead_id, 'score', v_row.score, 'band', v_row.band);
end;
$$;

-- ── Assignment ────────────────────────────────────────────────────────
create or replace function public.leadops_assign(
  p_lead_id uuid,
  p_owner_user_id uuid,
  p_reason text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_before jsonb;
  v_after  jsonb;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform public.leadops_require_growth();

  if v_reason is null then
    raise exception 'REASON_REQUIRED: say why this lead is being assigned';
  end if;

  select to_jsonb(l) into v_before from public.crm_leads l where l.id = p_lead_id;
  if v_before is null then
    raise exception 'NOT_FOUND: no such lead';
  end if;
  if (v_before ->> 'suppressed')::boolean then
    raise exception 'LEAD_SUPPRESSED: this person asked not to be contacted again';
  end if;

  update public.crm_leads l set owner_user_id = p_owner_user_id where l.id = p_lead_id;
  select to_jsonb(l) into v_after from public.crm_leads l where l.id = p_lead_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'leadops.lead_assigned', 'crm_lead', p_lead_id::text, v_reason,
     jsonb_build_object('from', v_before ->> 'owner_user_id', 'to', p_owner_user_id));

  return jsonb_build_object('leadId', p_lead_id, 'ownerUserId', v_after ->> 'owner_user_id');
end;
$$;

-- ── Outreach ──────────────────────────────────────────────────────────
create or replace function public.leadops_log_outreach(
  p_lead_id   uuid,
  p_channel   text,
  p_direction text,
  p_outcome   text,
  p_started_at timestamptz,
  p_ended_at  timestamptz,
  p_notes     text,
  p_next_action_at timestamptz,
  p_recording_url  text,
  p_recording_consent_at timestamptz
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_id   uuid;
  v_lead public.crm_leads%rowtype;
  v_dir  text := coalesce(nullif(p_direction, ''), 'outbound');
begin
  perform public.leadops_require_growth();

  select * into v_lead from public.crm_leads l where l.id = p_lead_id;
  if not found then
    raise exception 'NOT_FOUND: no such lead';
  end if;

  -- Said here as well as in the CHECK, because a constraint violation
  -- surfaces as a 500 with a constraint name in it, and this is a
  -- refusal the person on the screen needs to understand.
  if p_recording_url is not null and p_recording_consent_at is null then
    raise exception 'RECORDING_CONSENT_REQUIRED: a recording cannot be attached without the moment consent was captured';
  end if;

  insert into public.lead_outreach (
    lead_id, actor_user_id, channel, direction, outcome, started_at, ended_at,
    notes, next_action_at, recording_url, recording_consent_at
  ) values (
    p_lead_id, v_uid, p_channel, v_dir, p_outcome,
    coalesce(p_started_at, now()), p_ended_at,
    nullif(btrim(coalesce(p_notes, '')), ''), p_next_action_at,
    nullif(btrim(coalesce(p_recording_url, '')), ''), p_recording_consent_at
  )
  returning id into v_id;

  if p_outcome = 'do_not_contact' then
    perform public.leadops_suppress_lead(
      p_lead_id, 'They asked not to be contacted again.', 'said_so_on_a_call');
  elsif p_outcome = 'converted' then
    update public.crm_leads l
       set stage = 'converted', positive_engagement = 1, last_contacted_at = now()
     where l.id = p_lead_id;
  elsif p_outcome in ('interested','callback') then
    update public.crm_leads l
       set stage = 'qualified',
           positive_engagement = greatest(l.positive_engagement, 0.8),
           last_contacted_at = now()
     where l.id = p_lead_id;
  elsif p_outcome = 'connected' then
    update public.crm_leads l
       set stage = 'contacted',
           positive_engagement = greatest(l.positive_engagement, 0.5),
           last_contacted_at = now()
     where l.id = p_lead_id;
  else
    update public.crm_leads l set last_contacted_at = now() where l.id = p_lead_id;
  end if;

  update public.lead_contacts c set last_used_at = now()
   where c.lead_id = p_lead_id
     and c.kind = case p_channel
                    when 'call' then 'phone'
                    when 'sms'  then 'phone'
                    else p_channel
                  end;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'leadops.outreach_logged', 'crm_lead', p_lead_id::text, null,
     jsonb_build_object('outreachId', v_id, 'channel', p_channel,
                        'direction', v_dir, 'outcome', p_outcome,
                        'recorded', p_recording_url is not null));

  return jsonb_build_object('outreachId', v_id, 'outcome', p_outcome);
end;
$$;

-- ── The opt-out, as its own deliberate action ─────────────────────────
--  ⚠️  IT FANS OUT. Multi-platform search means one human can hold two
--      lead rows, and "stop calling me" said once must not have to be
--      said again on the other row. Every lead sharing a strong contact
--      route with this one is suppressed in the same statement, marked
--      `shares_a_contact_route` so the reason is not misattributed.
--
--      What it CANNOT reach is a duplicate we never detected — two
--      accounts with no shared email or phone. Said plainly here and in
--      the console, because a suppression that quietly covers less than
--      it appears to is worse than one that states its edge.
create or replace function public.leadops_suppress_lead(
  p_lead_id uuid,
  p_reason  text,
  p_source  text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_src    text := coalesce(nullif(p_source, ''), 'unknown');
  v_also   int  := 0;
begin
  perform public.leadops_require_growth();

  if v_reason is null then
    raise exception 'REASON_REQUIRED: record what they actually said';
  end if;

  perform 1 from public.crm_leads l where l.id = p_lead_id;
  if not found then
    raise exception 'NOT_FOUND: no such lead';
  end if;

  update public.crm_leads l
     set suppressed = true,
         suppressed_at = coalesce(l.suppressed_at, now()),
         suppression_reason = v_reason,
         suppression_source = v_src,
         stage = 'suppressed',
         owner_user_id = null
   where l.id = p_lead_id;

  with routes as (
    select c.dedupe_key from public.lead_contacts c
     where c.lead_id = p_lead_id and c.dedupe_key is not null
  ), siblings as (
    select distinct c.lead_id from public.lead_contacts c
      join routes r on r.dedupe_key = c.dedupe_key
     where c.lead_id <> p_lead_id
  )
  update public.crm_leads l
     set suppressed = true,
         suppressed_at = coalesce(l.suppressed_at, now()),
         suppression_reason = v_reason,
         suppression_source = 'shares_a_contact_route',
         stage = 'suppressed',
         owner_user_id = null
   where l.id in (select s.lead_id from siblings s)
     and not l.suppressed;

  get diagnostics v_also = row_count;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'leadops.lead_suppressed', 'crm_lead', p_lead_id::text, v_reason,
     jsonb_build_object('source', v_src, 'alsoSuppressed', v_also));

  return jsonb_build_object(
    'leadId', p_lead_id, 'suppressed', true, 'alsoSuppressed', v_also);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  READS
-- ═══════════════════════════════════════════════════════════════════════
--  All return `jsonb`, not `returns table (...)`.
--
--  ⚠️  THAT IS NOT A STYLE CHOICE. `returns table (id uuid, ...)` makes
--      every column name an OUTPUT PARAMETER as well, and an unqualified
--      reference to one inside the body is ambiguous (42702). 065 took
--      down every class page that way, 117 took down search, and 060
--      made institution webhooks unclaimable. A jsonb return has no
--      output names, so the whole family is unreachable here.

create or replace function public.leadops_lead_board(
  p_stage     text,
  p_persona   text,
  p_platforms text[],
  p_query     text,
  p_limit     int
)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_limit int := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_q     text := nullif(btrim(lower(coalesce(p_query, ''))), '');
  v_plat  text[] := case when p_platforms is null or array_length(p_platforms, 1) is null
                         then null else p_platforms end;
  v_rows  jsonb;
begin
  perform public.leadops_require_growth();

  select coalesce(jsonb_agg(to_jsonb(t) order by t.score desc, t.last_seen_at desc), '[]'::jsonb)
    into v_rows
  from (
    select
      l.id,
      l.display_name,
      l.platforms,
      l.persona,
      l.stage,
      l.owner_user_id,
      ow.full_name                      as owner_name,
      l.suppressed,
      l.suppression_reason,
      l.dedupe_key is not null          as has_strong_identifier,
      l.retention_basis,
      l.retention_until,
      l.last_contacted_at,
      l.first_seen_at,
      l.last_seen_at,
      coalesce(sc.score, 0)             as score,
      coalesce(sc.band, 'low')          as band,
      coalesce(sc.reasons, '[]'::jsonb) as reasons,
      sc.model_version,
      sc.scored_at,
      (select count(*) from public.lead_activities a where a.lead_id = l.id)   as activity_count,
      (select count(*) from public.lead_outreach o where o.lead_id = l.id)     as outreach_count,
      (select max(a.observed_at) from public.lead_activities a where a.lead_id = l.id) as last_activity_at,
      coalesce((
        select jsonb_agg(jsonb_build_object(
                 'platform', idn.platform, 'handle', idn.handle, 'profileUrl', idn.profile_url)
                 order by idn.platform)
          from public.lead_identities idn where idn.lead_id = l.id), '[]'::jsonb)  as identities,
      coalesce((
        select jsonb_agg(jsonb_build_object('domain', i.domain, 'confidence', i.confidence)
                         order by i.confidence desc)
          from public.lead_interests i where i.lead_id = l.id), '[]'::jsonb)   as interests,
      coalesce((
        select jsonb_agg(jsonb_build_object('kind', c.kind, 'consentBasis', c.consent_basis)
                         order by c.created_at)
          from public.lead_contacts c where c.lead_id = l.id), '[]'::jsonb)    as contact_routes
    from public.crm_leads l
    left join public.lead_scores sc on sc.lead_id = l.id
    left join public.profiles ow    on ow.id = l.owner_user_id
    where (p_stage is null   or l.stage = p_stage)
      and (p_persona is null or l.persona = p_persona)
      and (v_plat is null    or l.platforms && v_plat)
      and (v_q is null
           or lower(coalesce(l.display_name, '')) like '%' || v_q || '%'
           or exists (select 1 from public.lead_identities idn
                       where idn.lead_id = l.id
                         and lower(coalesce(idn.handle, '')) like '%' || v_q || '%'))
    limit v_limit
  ) t;

  return jsonb_build_object(
    'leads', v_rows,
    'counts', (
      select coalesce(jsonb_object_agg(g.stage, g.n), '{}'::jsonb)
      from (select l2.stage, count(*) as n from public.crm_leads l2 group by l2.stage) g
    ));
end;
$$;

create or replace function public.leadops_lead_detail(p_lead_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_lead jsonb;
begin
  perform public.leadops_require_growth();

  select to_jsonb(l) into v_lead from public.crm_leads l where l.id = p_lead_id;
  if v_lead is null then
    raise exception 'NOT_FOUND: no such lead';
  end if;

  return jsonb_build_object(
    'lead', v_lead,
    'score', (select to_jsonb(s) from public.lead_scores s where s.lead_id = p_lead_id),
    'identities', coalesce((
      select jsonb_agg(to_jsonb(idn) order by idn.platform)
        from public.lead_identities idn where idn.lead_id = p_lead_id), '[]'::jsonb),
    'interests', coalesce((
      select jsonb_agg(to_jsonb(i) order by i.confidence desc)
        from public.lead_interests i where i.lead_id = p_lead_id), '[]'::jsonb),
    'contacts', coalesce((
      select jsonb_agg(to_jsonb(c) order by c.created_at)
        from public.lead_contacts c where c.lead_id = p_lead_id), '[]'::jsonb),
    'activities', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.observed_at desc)
        from (select * from public.lead_activities a2
               where a2.lead_id = p_lead_id
               order by a2.observed_at desc limit 50) a), '[]'::jsonb),
    'outreach', coalesce((
      select jsonb_agg(to_jsonb(o) order by o.started_at desc)
        from public.lead_outreach o where o.lead_id = p_lead_id), '[]'::jsonb));
end;
$$;

create or replace function public.leadops_source_board()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.leadops_require_growth();

  return jsonb_build_object(
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'platform', s.platform,
               'connector', s.connector,
               'authMode', s.auth_mode,
               'label', s.label,
               'personaHint', s.persona_hint,
               'enabled', s.enabled,
               'authorisationNote', s.authorisation_note,
               'retentionDays', s.retention_days,
               -- `config` and `cursorToken` are here because a run needs
               -- them and the run route may not read the table directly.
               -- `secret_ref` is NOT: it names a key in the secret
               -- manager and a console has no use for even the name.
               'config', s.config,
               'cursorToken', s.cursor_token,
               'lastRunAt', s.last_run_at,
               'lastSuccessAt', s.last_success_at,
               'lastError', s.last_error,
               'signalCount', (select count(*) from public.lead_activities a where a.source_id = s.id))
             order by s.platform, s.label)
      from public.lead_sources s), '[]'::jsonb),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.started_at desc)
        from (select * from public.lead_ingestion_runs r2
               order by r2.started_at desc limit 20) r), '[]'::jsonb));
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS. 205/206's tiering: signed-in yes, anonymous never.
-- ═══════════════════════════════════════════════════════════════════════
--  ⚠️  THE REVOKE FROM `anon` IS PART OF THE GUARD, NOT HOUSEKEEPING.
--      `leadops_require_growth` returns for a caller with no JWT, and an
--      `anon` caller has no JWT. Without these lines every function here
--      is a public API over a lead database.
revoke all on function public.leadops_require_growth() from public, anon;
grant execute on function public.leadops_require_growth() to authenticated, service_role;

revoke all on function public.leadops_dedupe_key(text,text) from public, anon;
grant execute on function public.leadops_dedupe_key(text,text) to authenticated, service_role;

revoke all on function public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text) from public, anon;
grant execute on function public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text) to authenticated, service_role;

revoke all on function public.leadops_start_run(uuid[],text,text) from public, anon;
grant execute on function public.leadops_start_run(uuid[],text,text) to authenticated, service_role;

revoke all on function public.leadops_ingest_signal(uuid,uuid,text,text,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.leadops_ingest_signal(uuid,uuid,text,text,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb) to authenticated, service_role;

revoke all on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb) from public, anon;
grant execute on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb) to authenticated, service_role;

revoke all on function public.leadops_apply_score(uuid,integer,text,text,jsonb) from public, anon;
grant execute on function public.leadops_apply_score(uuid,integer,text,text,jsonb) to authenticated, service_role;

revoke all on function public.leadops_assign(uuid,uuid,text) from public, anon;
grant execute on function public.leadops_assign(uuid,uuid,text) to authenticated, service_role;

revoke all on function public.leadops_log_outreach(uuid,text,text,text,timestamptz,timestamptz,text,timestamptz,text,timestamptz) from public, anon;
grant execute on function public.leadops_log_outreach(uuid,text,text,text,timestamptz,timestamptz,text,timestamptz,text,timestamptz) to authenticated, service_role;

revoke all on function public.leadops_suppress_lead(uuid,text,text) from public, anon;
grant execute on function public.leadops_suppress_lead(uuid,text,text) to authenticated, service_role;

revoke all on function public.leadops_lead_board(text,text,text[],text,integer) from public, anon;
grant execute on function public.leadops_lead_board(text,text,text[],text,integer) to authenticated, service_role;

revoke all on function public.leadops_lead_detail(uuid) from public, anon;
grant execute on function public.leadops_lead_detail(uuid) to authenticated, service_role;

revoke all on function public.leadops_source_board() from public, anon;
grant execute on function public.leadops_source_board() to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  THE PROBE. EVERY FUNCTION THIS FILE DEFINES IS CALLED, FOR REAL,
--  AND THEN UNDONE.
-- ═══════════════════════════════════════════════════════════════════════
--  Read the header note before editing. In short: the outer block writes
--  only into the nine tables created above, asserts behaviour on what it
--  wrote, and then raises so its own handler rolls the savepoint back.
--  Nothing is deleted, so no referential action and no trigger fires on
--  the way out, which is the mistake 211 made.
do $$
declare
  v_youtube uuid;
  v_reddit  uuid;
  v_run     uuid;
  v_lead    uuid;
  v_other   uuid;
  v_sibling uuid;
  v_result  jsonb;
  v_board   jsonb;
  v_score   int;
  v_raised  text;
begin
  begin
    -- 1. The guard must PASS with no JWT, or every sweep, webhook and
    --    service-side ingestion in the product starts failing.
    perform public.leadops_require_growth();

    -- 2. The dedupe key is the only thing allowed to merge two humans,
    --    so its edges are asserted before anything depends on it.
    if public.leadops_dedupe_key('email', '  Anand@Example.ORG ') <> 'email:anand@example.org' then
      raise exception '215: the email dedupe key is not normalised';
    end if;
    if public.leadops_dedupe_key('phone', '+91 90000 00001') <> 'phone:9000000001' then
      raise exception '215: the phone dedupe key is not the last ten digits';
    end if;
    if public.leadops_dedupe_key('profile', 'https://example.org/x') is not null then
      raise exception '215: a profile URL must never be treated as a strong identifier';
    end if;
    if public.leadops_dedupe_key('phone', '12345') is not null then
      raise exception '215: a short number must not produce a dedupe key';
    end if;

    -- 3. Two sources on two platforms. Exercises both branches of the
    --    source upsert, including the disabled default.
    v_result := public.leadops_upsert_source(
      null::uuid, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 215 youtube', 'learner',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, false, 'probe');
    v_youtube := (v_result ->> 'sourceId')::uuid;
    if v_youtube is null then
      raise exception '215: leadops_upsert_source returned no id';
    end if;
    if (v_result ->> 'enabled')::boolean is not false then
      raise exception '215: a new source must default to disabled';
    end if;

    -- A disabled source cannot be run. The per-source kill switch is the
    -- only off switch this module has, so it is asserted, not assumed.
    v_raised := null;
    begin
      perform public.leadops_start_run(array[v_youtube], 'learner', 'probe');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'SOURCE_DISABLED%' then
      raise exception '215: a disabled source was allowed to run';
    end if;

    v_result := public.leadops_upsert_source(
      v_youtube, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 215 youtube', 'learner',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, true, 'probe');
    if (v_result ->> 'enabled')::boolean is not true then
      raise exception '215: the update branch of leadops_upsert_source did not enable the source';
    end if;

    v_result := public.leadops_upsert_source(
      null::uuid, 'reddit', 'reddit_search', 'oauth',
      'Probe source 215 reddit', 'mentor',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, true, 'probe');
    v_reddit := (v_result ->> 'sourceId')::uuid;

    -- 4. ONE RUN, TWO PLATFORMS, ONE TARGET PERSONA.
    v_result := public.leadops_start_run(array[v_youtube, v_reddit], 'recruiter', 'probe');
    v_run := (v_result ->> 'runId')::uuid;
    if v_run is null then
      raise exception '215: leadops_start_run returned no id';
    end if;
    if jsonb_array_length(v_result -> 'platforms') <> 2 then
      raise exception '215: a two-platform run did not record two platforms';
    end if;

    -- 5. Ingest from YouTube, with an email and a contact route that
    --    states no basis. The second must be dropped, not defaulted.
    v_result := public.leadops_ingest_signal(
      v_run, v_youtube, 'probe-signal-215-a', 'probe-identity-215-youtube-001',
      now() - interval '1 hour',
      'Hiring for a BPSC coaching role. Looking for a mentor to run a batch.',
      'Probe Person', 'probeperson', 'https://example.org/probeperson',
      'https://example.org/probeperson/1', null::text,
      jsonb_build_array(
        jsonb_build_object('kind','email','value','Anand@Example.ORG',
                           'consentBasis','they_told_us'),
        jsonb_build_object('kind','phone','value','+919000000001')),
      jsonb_build_array(jsonb_build_object('domain','government-exams','confidence',0.8,
                                           'evidence', jsonb_build_array('bpsc'))),
      '{}'::jsonb);
    v_lead := (v_result ->> 'leadId')::uuid;
    if v_lead is null then
      raise exception '215: leadops_ingest_signal returned no lead';
    end if;
    if exists (select 1 from public.lead_contacts c
                where c.lead_id = v_lead and c.kind = 'phone') then
      raise exception '215: a contact route with no stated consent basis was stored';
    end if;

    -- The run's target persona must beat the source hint.
    if (select l.persona from public.crm_leads l where l.id = v_lead) <> 'recruiter' then
      raise exception '215: the run target persona did not override the source hint';
    end if;

    -- 6. THE SAME HUMAN, ON REDDIT, IN THE SAME RUN. Different platform,
    --    different handle, same email. One lead, two identities.
    v_result := public.leadops_ingest_signal(
      v_run, v_reddit, 'probe-signal-215-b', 'probe-identity-215-reddit-002',
      now() - interval '30 minutes',
      'Same person posting on another platform about the same role.',
      'Probe Person', 'a_different_handle', 'https://example.org/reddit',
      null::text, null::text,
      jsonb_build_array(jsonb_build_object('kind','email','value','anand@example.org',
                                           'consentBasis','they_told_us')),
      '[]'::jsonb, '{}'::jsonb);
    if (v_result ->> 'leadId')::uuid <> v_lead then
      raise exception '215: a shared email did not collapse two platform accounts';
    end if;
    if (v_result ->> 'mergedAcrossPlatforms')::boolean is not true then
      raise exception '215: the cross-platform merge was not reported';
    end if;
    if (select cardinality(l.platforms) from public.crm_leads l where l.id = v_lead) <> 2 then
      raise exception '215: the merged lead does not list both platforms';
    end if;
    if (select count(*) from public.lead_identities i where i.lead_id = v_lead) <> 2 then
      raise exception '215: the merged lead does not hold both platform accounts';
    end if;

    -- 7. A DIFFERENT HUMAN WITH THE SAME HANDLE MUST NOT BE MERGED.
    v_result := public.leadops_ingest_signal(
      v_run, v_reddit, 'probe-signal-215-c', 'probe-identity-215-reddit-003',
      now() - interval '20 minutes',
      'A different person who happens to use the same handle.',
      'Probe Person', 'probeperson', null::text, null::text, null::text,
      '[]'::jsonb, '[]'::jsonb, '{}'::jsonb);
    v_other := (v_result ->> 'leadId')::uuid;
    if v_other = v_lead then
      raise exception '215: a matching handle merged two different people';
    end if;

    -- 8. Re-ingesting a known signal must add nothing.
    v_result := public.leadops_ingest_signal(
      v_run, v_youtube, 'probe-signal-215-a', 'probe-identity-215-youtube-001',
      now() - interval '1 hour', 'Looking for a mentor for BPSC.',
      null::text, null::text, null::text, null::text, null::text,
      '[]'::jsonb, '[]'::jsonb, '{}'::jsonb);
    if (v_result ->> 'inserted')::boolean is not false then
      raise exception '215: signal_key did not deduplicate a repeated signal';
    end if;

    -- 9. Score it, with a breakdown; refuse one without.
    perform public.leadops_apply_score(
      v_lead, 74, 'high', 'probe',
      jsonb_build_array(jsonb_build_object('label','Recent activity','contribution',22)));
    begin
      perform public.leadops_apply_score(v_lead, 90, 'high', 'probe', '[]'::jsonb);
      raise exception '215: a score with no breakdown was accepted';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;

    -- 10. Assign and log an ordinary call.
    perform public.leadops_assign(v_lead, null::uuid, 'probe');
    perform public.leadops_log_outreach(
      v_lead, 'call', 'outbound', 'connected', now(), now(), 'probe',
      null::timestamptz, null::text, null::timestamptz);

    -- 11. A recording with no consent timestamp must be refused.
    begin
      perform public.leadops_log_outreach(
        v_lead, 'call', 'outbound', 'connected', now(), now(), null::text,
        null::timestamptz, 'https://example.org/recording.mp3', null::timestamptz);
      raise exception '215: a recording was accepted without captured consent';
    exception when others then
      if sqlerrm not like 'RECORDING_CONSENT_REQUIRED%' then raise; end if;
    end;

    -- 12. The reads, including the platform filter.
    v_board := public.leadops_lead_board(null::text, null::text, null::text[], 'probe', 10);
    if jsonb_array_length(v_board -> 'leads') < 1 then
      raise exception '215: leadops_lead_board did not return the probe lead';
    end if;
    v_board := public.leadops_lead_board(
      null::text, null::text, array['reddit'], null::text, 10);
    if jsonb_array_length(v_board -> 'leads') < 1 then
      raise exception '215: the platform filter excluded a reddit lead';
    end if;
    v_board := public.leadops_lead_board(
      null::text, null::text, array['telegram'], null::text, 10);
    if jsonb_array_length(v_board -> 'leads') <> 0 then
      raise exception '215: the platform filter matched a platform nobody was found on';
    end if;
    perform public.leadops_lead_detail(v_lead);
    perform public.leadops_source_board();
    perform public.leadops_finish_run(
      v_run, 'success', 3, 1, 1, null::text,
      jsonb_build_object(v_youtube::text, 'cursor-1'));

    if (select s.cursor_token from public.lead_sources s where s.id = v_youtube) <> 'cursor-1' then
      raise exception '215: leadops_finish_run did not advance the source cursor';
    end if;

    -- 12b. `do_not_contact` IS ITS OWN BRANCH AND IT CALLS A FUNCTION
    --      DECLARED LOWER IN THIS FILE. plpgsql resolves a call only when
    --      the statement executes, so a branch nothing exercises is a
    --      branch nobody has compiled — that is the whole 125 lesson.
    --      Run on `v_other`, which is about to be suppressed anyway.
    perform public.leadops_log_outreach(
      v_other, 'call', 'outbound', 'do_not_contact', now(), now(),
      'Asked us to stop.', null::timestamptz, null::text, null::timestamptz);
    if not (select l.suppressed from public.crm_leads l where l.id = v_other) then
      raise exception '215: a do_not_contact outcome did not suppress the lead';
    end if;

    -- 13. SUPPRESSION. The score is forced to zero, the stage is pinned,
    --     no further outbound row may be written, and it FANS OUT to a
    --     lead sharing a contact route. This is the whole point of the
    --     feature, so it is asserted rather than assumed.
    --
    --     The sibling is a separate human record that later turns out to
    --     share a phone number — the ordinary case, where a route is
    --     learned after the two rows already exist and so was never
    --     available to collapse them at ingest.
    v_result := public.leadops_ingest_signal(
      v_run, v_reddit, 'probe-signal-215-d', 'probe-identity-215-reddit-004',
      now() - interval '10 minutes', 'A second record for a person we already hold.',
      'Probe Sibling', 'sibling', null::text, null::text, null::text,
      jsonb_build_array(jsonb_build_object('kind','email','value','sibling@example.org',
                                           'consentBasis','they_told_us')),
      '[]'::jsonb, '{}'::jsonb);
    v_sibling := (v_result ->> 'leadId')::uuid;

    insert into public.lead_contacts (lead_id, kind, value, consent_basis, dedupe_key)
    values (v_sibling, 'phone', '+91 90000 00099', 'they_told_us',
            public.leadops_dedupe_key('phone', '+91 90000 00099'));
    insert into public.lead_contacts (lead_id, kind, value, consent_basis, dedupe_key)
    values (v_lead, 'phone', '09000000099', 'they_told_us',
            public.leadops_dedupe_key('phone', '09000000099'));

    v_result := public.leadops_suppress_lead(v_lead, 'Asked us to stop.', 'said_so_on_a_call');
    if (v_result ->> 'alsoSuppressed')::int < 1 then
      raise exception '215: suppression did not reach a lead sharing a contact route';
    end if;
    if not (select l.suppressed from public.crm_leads l where l.id = v_sibling) then
      raise exception '215: the sibling sharing a phone number was left contactable';
    end if;
    if (select l.suppression_source from public.crm_leads l where l.id = v_sibling)
       <> 'shares_a_contact_route' then
      raise exception '215: a fanned-out suppression was attributed to the wrong source';
    end if;

    select s.score into v_score from public.lead_scores s where s.lead_id = v_lead;
    if coalesce(v_score, -1) <> 0 then
      raise exception '215: suppression left a stale score of %', v_score;
    end if;
    if (select l.stage from public.crm_leads l where l.id = v_lead) <> 'suppressed' then
      raise exception '215: suppression did not pin the stage';
    end if;

    v_raised := null;
    begin
      perform public.leadops_log_outreach(
        v_lead, 'call', 'outbound', 'attempted', now(), null::timestamptz,
        null::text, null::timestamptz, null::text, null::timestamptz);
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'LEAD_SUPPRESSED%' then
      raise exception '215: an outbound call was logged against a suppressed lead';
    end if;

    -- An INBOUND record still gets through: they may write to us again,
    -- and refusing to record that would lose the only thing that could
    -- lift the suppression.
    perform public.leadops_log_outreach(
      v_lead, 'email', 'inbound', 'attempted', now(), null::timestamptz,
      null::text, null::timestamptz, null::text, null::timestamptz);

    -- 14. Undo everything. The handler below swallows this, and the
    --     implicit savepoint takes the rows with it.
    raise exception 'probe complete, rolling back';
  exception when others then
    if sqlerrm <> 'probe complete, rolling back' then
      raise exception '215: leadops probe failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  -- Belt and braces: if the savepoint had not undone the writes, these
  -- would be non-zero, and a migration that leaves fixtures in a
  -- production table is a defect whatever else it proved.
  if (select count(*) from public.crm_leads) <> 0
     or (select count(*) from public.lead_sources) <> 0
     or (select count(*) from public.lead_ingestion_runs) <> 0 then
    raise exception '215: the probe left rows behind';
  end if;
end $$;
