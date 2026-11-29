-- ═══════════════════════════════════════════════════════════════════════
--  026 — Multiple credentials, and any topic at all
--        (Sprint 7 G1, plus "anyone can teach or learn anything")
--
--  Two related problems:
--
--    1. A mentor could only ever be verified in ONE domain.
--       `mentor_profiles` carries a single `domain` and a single immutable
--       `verified_title`. A BPSC qualifier who also cleared CUET has no
--       path, and neither does a mentor moving from exam prep into a
--       professional tier.
--
--    2. Neither side could express a topic that is not an exam track.
--       Learners already hold several INTERESTS, but only from the curated
--       vertical list. Mentors held one domain. "I want help with Python
--       list comprehensions" was unsayable.
--
--  ⚠️  THE DESIGN TENSION, STATED, BECAUSE IT IS THE INTERESTING PART.
--
--      CLAUDE.md rule: "Dormant verticals are absent from the payload, not
--      hidden. Gym, dietician, GATE etc. cannot be selected even by
--      crafting a request; RLS enforces the same rule."
--
--      "Anyone can teach any topic" appears to contradict that outright.
--      It does not, once VERTICAL and TOPIC are separated:
--
--        · A VERTICAL is a curated track we have decided to operate.
--          Flag-gated, RLS-enforced, admin-controlled. GATE stays dormant
--          because we are not ready to run GATE, and that guarantee is
--          worth keeping.
--
--        · A TOPIC is free text somebody typed. "Answer writing",
--          "pointers in C", "IELTS speaking". Anyone can create one.
--          Topics carry no operational promise, so they need no gate.
--
--      A session still declares a vertical — that is the gate — and may
--      carry any number of topics. To make "any topic at all" genuinely
--      true, this migration adds an ENABLED `general` vertical for
--      anything with no exam track. Nothing dormant is opened.
--
--      Net effect: the taxonomy stays honest, and the product stops
--      refusing to let a person say what they actually want.
-- ═══════════════════════════════════════════════════════════════════════

-- ── A home for anything that is not an exam track ─────────────────────
insert into public.verticals (key, label, category, enabled, sort_order)
values ('general', 'Anything else', 'research', true, 900)
on conflict (key) do nothing;

comment on table public.verticals is
  'Curated tracks we have decided to operate. Dormant ones are absent from the payload entirely. `general` exists so a topic with no exam track still has a home - see migration 026.';

-- ═══════════════════════════════════════════════════════════════════════
--  PART 1 — MENTOR CREDENTIALS, PLURAL  (Sprint 7 G1)
-- ═══════════════════════════════════════════════════════════════════════
create table public.mentor_credentials (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id) on delete cascade,

  domain         text not null,

  -- ⚠️  IMMUTABLE, PER CREDENTIAL. The rule from migration 011 was right
  --     and is unchanged; it now applies once per domain instead of once
  --     per person. Re-approving a CUET credential must not rewrite a
  --     BPSC one.
  verified_title text not null check (length(trim(verified_title)) >= 3),

  -- What was actually seen. `document` and `digilocker` are evidence a
  -- reviewer held; `legacy` marks a row migrated from the single-domain
  -- model, where the evidence class was never recorded.
  evidence_class text not null default 'document'
                 check (evidence_class in ('document','digilocker','legacy')),

  submission_id  uuid references public.verification_submissions(id) on delete set null,
  approved_by    uuid references public.profiles(id),
  approved_at    timestamptz not null default now(),
  created_at     timestamptz not null default now(),

  -- One credential per domain per person.
  unique (user_id, domain)
);

comment on table public.mentor_credentials is
  'One row per verified domain. A mentor may hold several. Publishing is gated per domain, so a BPSC credential does not let somebody publish CUET.';

create index idx_credentials_user on public.mentor_credentials (user_id);
create index idx_credentials_domain on public.mentor_credentials (domain);

-- Carry the existing single-domain mentors across. Their evidence class
-- was never recorded, hence `legacy`.
insert into public.mentor_credentials
  (user_id, domain, verified_title, evidence_class, approved_at)
select user_id,
       coalesce(domain, 'general'),
       verified_title,
       'legacy',
       coalesce(updated_at, now())
from public.mentor_profiles
where verified_title is not null and length(trim(verified_title)) >= 3
on conflict (user_id, domain) do nothing;

create or replace function public.prevent_credential_title_change()
returns trigger
language plpgsql
as $$
begin
  if new.verified_title is distinct from old.verified_title then
    raise exception 'TITLE_IMMUTABLE: a verified title cannot be changed once approved';
  end if;
  if new.domain is distinct from old.domain then
    raise exception 'TITLE_IMMUTABLE: a credential cannot be moved to another domain';
  end if;
  return new;
end;
$$;

create trigger trg_credential_title_immutable
  before update on public.mentor_credentials
  for each row execute function public.prevent_credential_title_change();

-- ═══════════════════════════════════════════════════════════════════════
--  APPROVAL WRITES A CREDENTIAL.
--
--  A TRIGGER rather than a rewrite of `admin_review_verification`. That
--  function is long and carries the serving-government acknowledgement,
--  the role grant and the audit row; redefining it wholesale to add one
--  insert is how a subtle regression gets introduced into the most
--  security-sensitive path in the product.
--
--  Idempotent via ON CONFLICT: re-approving a domain keeps the ORIGINAL
--  title, which is the immutability rule expressed as an upsert.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.credential_on_approval()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'approved' and old.status is distinct from 'approved' then
    insert into public.mentor_credentials
      (user_id, domain, verified_title, evidence_class, submission_id,
       approved_by, approved_at)
    values
      (new.user_id,
       coalesce(new.vertical_key, 'general'),
       new.claimed_title,
       'document',
       new.id,
       new.reviewer_id,
       coalesce(new.reviewed_at, now()))
    on conflict (user_id, domain) do nothing;
  end if;
  return new;
end;
$$;

create trigger trg_credential_on_approval
  after update on public.verification_submissions
  for each row execute function public.credential_on_approval();

-- ── Is this person allowed to publish in this domain? ─────────────────
create or replace function public.is_verified_in_domain(p_user_id uuid, p_domain text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.mentor_credentials c
    join public.role_memberships r
      on r.user_id = c.user_id and r.role = 'mentor' and r.status = 'active'
    where c.user_id = p_user_id and c.domain = p_domain
  );
$$;

comment on function public.is_verified_in_domain is
  'The per-domain gate. `is_verified_mentor` still answers "can this person publish at all"; this answers "in this track".';

-- Every credential a mentor holds, for their own profile and the public one.
create or replace function public.credentials_of(p_user_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'domain', c.domain,
           'verified_title', c.verified_title,
           'approved_at', c.approved_at
         ) order by c.approved_at), '[]'::json)
  from public.mentor_credentials c
  where c.user_id = p_user_id;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PART 2 — TOPICS. Free text, anyone can create one.
-- ═══════════════════════════════════════════════════════════════════════

-- Normalise to a slug so "Answer Writing", "answer writing" and
-- " Answer  Writing " are one topic rather than three.
create or replace function public.topic_slug(p_label text)
returns text
language sql immutable
as $$
  select nullif(
    trim(both '-' from
      regexp_replace(
        regexp_replace(lower(trim(coalesce(p_label, ''))), '[^a-z0-9]+', '-', 'g'),
        '-{2,}', '-', 'g')),
    '');
$$;

create table public.topics (
  slug        text primary key,
  -- The first spelling anybody used, shown back to people.
  label       text not null check (length(trim(label)) between 2 and 60),

  created_by  uuid references public.profiles(id) on delete set null,

  -- Denormalised because a typeahead ordering by popularity should not
  -- count three joins on every keystroke. Maintained by trigger.
  usage_count int not null default 0 check (usage_count >= 0),

  -- `merged` points at the survivor when an admin tidies duplicates;
  -- `blocked` hides a topic without deleting the rows that reference it.
  status      text not null default 'active'
              check (status in ('active','merged','blocked')),
  merged_into text references public.topics(slug),

  created_at  timestamptz not null default now(),

  constraint merged_needs_target
    check (status <> 'merged' or merged_into is not null),
  constraint no_self_merge check (merged_into is distinct from slug)
);

comment on table public.topics is
  'Free text somebody typed. Deliberately NOT gated the way verticals are: a vertical is a track we promise to operate, a topic is a word. Confusing the two is what made "I want help with pointers in C" unsayable.';

create index idx_topics_popular on public.topics (usage_count desc)
  where status = 'active';

-- ── Who is interested in what ─────────────────────────────────────────
create table public.mentor_topics (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  topic_slug text not null references public.topics(slug) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, topic_slug)
);

create table public.learner_topics (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  topic_slug text not null references public.topics(slug) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, topic_slug)
);

create table public.session_topics (
  session_id uuid not null references public.sessions(id) on delete cascade,
  topic_slug text not null references public.topics(slug) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (session_id, topic_slug)
);

create index idx_mentor_topics_slug on public.mentor_topics (topic_slug);
create index idx_learner_topics_slug on public.learner_topics (topic_slug);
create index idx_session_topics_slug on public.session_topics (topic_slug);

-- ── Keep usage_count honest ───────────────────────────────────────────
create or replace function public.bump_topic_usage()
returns trigger
language plpgsql
as $$
begin
  if TG_OP = 'INSERT' then
    update public.topics set usage_count = usage_count + 1
     where slug = new.topic_slug;
  elsif TG_OP = 'DELETE' then
    update public.topics set usage_count = greatest(usage_count - 1, 0)
     where slug = old.topic_slug;
  end if;
  return null;
end;
$$;

create trigger trg_bump_mentor_topic
  after insert or delete on public.mentor_topics
  for each row execute function public.bump_topic_usage();
create trigger trg_bump_learner_topic
  after insert or delete on public.learner_topics
  for each row execute function public.bump_topic_usage();
create trigger trg_bump_session_topic
  after insert or delete on public.session_topics
  for each row execute function public.bump_topic_usage();

-- ═══════════════════════════════════════════════════════════════════════
--  RLS
-- ═══════════════════════════════════════════════════════════════════════
alter table public.mentor_credentials enable row level security;
alter table public.topics             enable row level security;
alter table public.mentor_topics      enable row level security;
alter table public.learner_topics     enable row level security;
alter table public.session_topics     enable row level security;

-- A verified credential is a public claim; that is the whole point of it.
create policy credentials_read on public.mentor_credentials
  for select using (true);

-- Topics are a shared vocabulary. Blocked ones are absent, the same way
-- dormant verticals are.
create policy topics_read on public.topics
  for select using (status <> 'blocked');

create policy mentor_topics_read on public.mentor_topics
  for select using (true);
create policy session_topics_read on public.session_topics
  for select using (true);

-- ⚠️  A LEARNER'S topics are NOT public. What a mentor teaches is a
--     shopfront; what a learner is struggling with is not. "wants help
--     with anxiety before exams" is nobody else's business.
create policy learner_topics_own on public.learner_topics
  for select using (user_id = auth.uid() or public.is_admin());

-- ═══════════════════════════════════════════════════════════════════════
--  CREATE OR FIND A TOPIC.
--
--  Idempotent on the slug: two people typing "Answer Writing" and
--  "answer-writing" get the same row, and the first spelling wins as the
--  label.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.upsert_topic(p_label text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_slug   text := public.topic_slug(p_label);
  v_status text;
  v_merged text;
begin
  if v_slug is null or length(v_slug) < 2 then
    raise exception 'VALIDATION_FAILED: a topic needs at least two letters or digits';
  end if;
  if length(v_slug) > 60 then
    raise exception 'VALIDATION_FAILED: that topic is too long';
  end if;

  select status, merged_into into v_status, v_merged from public.topics where slug = v_slug;

  if v_status = 'blocked' then
    raise exception 'TOPIC_NOT_ALLOWED: that topic has been withdrawn';
  end if;
  -- Follow a merge so an old spelling keeps working.
  if v_status = 'merged' then
    return v_merged;
  end if;
  if v_status is not null then
    return v_slug;
  end if;

  insert into public.topics (slug, label, created_by)
  values (v_slug, trim(p_label), auth.uid())
  on conflict (slug) do nothing;

  return v_slug;
end;
$$;

/**
 * Typeahead. Prefix matches first, then anything containing the term,
 * then by popularity — so typing "ans" surfaces "answer writing" above
 * "exam answer structure", which is what a person expects.
 */
create or replace function public.search_topics(p_query text, p_limit int default 10)
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'slug', t.slug, 'label', t.label, 'usage_count', t.usage_count
         ) order by t.rank, t.usage_count desc, t.label), '[]'::json)
  from (
    select slug, label, usage_count,
           case when slug like public.topic_slug(p_query) || '%' then 0 else 1 end as rank
    from public.topics
    where status = 'active'
      and (p_query is null or trim(p_query) = ''
           or slug like '%' || coalesce(public.topic_slug(p_query), '') || '%')
    limit p_limit
  ) t;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  SET SOMEBODY'S TOPICS.
--
--  Replace-in-full rather than add-one-at-a-time: the UI is a chip list
--  and "what it looks like now" is the only state the user has in mind.
--  A partial update would need the caller to diff, and a caller that
--  diffs wrongly silently loses a topic.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.set_my_topics(
  p_role   text,              -- 'mentor' | 'learner'
  p_labels text[]
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_label text;
  v_slug  text;
  v_slugs text[] := '{}';
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if p_role not in ('mentor','learner') then
    raise exception 'VALIDATION_FAILED: role must be mentor or learner';
  end if;
  if coalesce(array_length(p_labels, 1), 0) > 20 then
    raise exception 'VALIDATION_FAILED: at most 20 topics';
  end if;

  foreach v_label in array coalesce(p_labels, '{}'::text[]) loop
    -- Skip blanks silently: a chip list with a stray empty entry should
    -- save the rest rather than refuse the lot.
    if v_label is not null and public.topic_slug(v_label) is not null then
      v_slug := public.upsert_topic(v_label);
      if not (v_slug = any (v_slugs)) then
        v_slugs := array_append(v_slugs, v_slug);
      end if;
    end if;
  end loop;

  if p_role = 'mentor' then
    delete from public.mentor_topics
     where user_id = v_uid and not (topic_slug = any (v_slugs));
    insert into public.mentor_topics (user_id, topic_slug)
    select v_uid, unnest(v_slugs)
    on conflict do nothing;
  else
    delete from public.learner_topics
     where user_id = v_uid and not (topic_slug = any (v_slugs));
    insert into public.learner_topics (user_id, topic_slug)
    select v_uid, unnest(v_slugs)
    on conflict do nothing;
  end if;

  return json_build_object('role', p_role, 'topics', v_slugs);
end;
$$;

create or replace function public.set_session_topics(
  p_session_id uuid,
  p_labels     text[]
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_label   text;
  v_slug    text;
  v_slugs   text[] := '{}';
begin
  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;
  if v_session.mentor_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN: only the mentor tags their own session';
  end if;
  if coalesce(array_length(p_labels, 1), 0) > 20 then
    raise exception 'VALIDATION_FAILED: at most 20 topics';
  end if;

  foreach v_label in array coalesce(p_labels, '{}'::text[]) loop
    if v_label is not null and public.topic_slug(v_label) is not null then
      v_slug := public.upsert_topic(v_label);
      if not (v_slug = any (v_slugs)) then
        v_slugs := array_append(v_slugs, v_slug);
      end if;
    end if;
  end loop;

  delete from public.session_topics
   where session_id = p_session_id and not (topic_slug = any (v_slugs));
  insert into public.session_topics (session_id, topic_slug)
  select p_session_id, unnest(v_slugs)
  on conflict do nothing;

  return json_build_object('session_id', p_session_id, 'topics', v_slugs);
end;
$$;

-- ── Admin tidying: merge a duplicate, block an abusive one ────────────
create or replace function public.admin_merge_topic(
  p_from text,
  p_into text,
  p_reason text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  perform public.require_scope('platform');

  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'REASON_REQUIRED';
  end if;
  if p_from = p_into then
    raise exception 'VALIDATION_FAILED: a topic cannot merge into itself';
  end if;
  if not exists (select 1 from public.topics where slug = p_into and status = 'active') then
    raise exception 'NOT_FOUND: no such destination topic';
  end if;

  -- Repoint every reference, then mark the old slug merged rather than
  -- deleting it: an old link or a cached page should still resolve.
  insert into public.mentor_topics (user_id, topic_slug)
  select user_id, p_into from public.mentor_topics where topic_slug = p_from
  on conflict do nothing;
  delete from public.mentor_topics where topic_slug = p_from;

  insert into public.learner_topics (user_id, topic_slug)
  select user_id, p_into from public.learner_topics where topic_slug = p_from
  on conflict do nothing;
  delete from public.learner_topics where topic_slug = p_from;

  insert into public.session_topics (session_id, topic_slug)
  select session_id, p_into from public.session_topics where topic_slug = p_from
  on conflict do nothing;
  delete from public.session_topics where topic_slug = p_from;

  update public.topics
     set status = 'merged', merged_into = p_into
   where slug = p_from;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'topic.merged', 'topic', p_from, p_reason,
     json_build_object('into', p_into)::jsonb);

  return json_build_object('from', p_from, 'into', p_into);
end;
$$;

create or replace function public.admin_block_topic(p_slug text, p_reason text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  perform public.require_scope('platform');
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'REASON_REQUIRED';
  end if;

  update public.topics set status = 'blocked' where slug = p_slug;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason)
  values
    (v_uid, 'admin', 'topic.blocked', 'topic', p_slug, p_reason);

  return json_build_object('slug', p_slug, 'status', 'blocked');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PUBLISHING IS GATED PER DOMAIN.
--
--  `confirm_campaign_session` and the session-creation path check that a
--  mentor is verified AT ALL. With credentials they must be verified in
--  the domain they are publishing into — otherwise a BPSC qualifier could
--  run a CUET session on the strength of an unrelated credential, which
--  is the exact trust claim the verification gate exists to protect.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.assert_can_publish_in(p_domain text)
returns void
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- `general` is the open track. It carries no credential claim, so
  -- anyone with an active mentor role may publish there — that is what
  -- makes "anyone can teach any topic" true rather than decorative.
  if p_domain = 'general' then
    if not exists (
      select 1 from public.role_memberships
      where user_id = v_uid and role = 'mentor' and status = 'active'
    ) then
      raise exception 'VERIFICATION_REQUIRED';
    end if;
    return;
  end if;

  if not public.is_verified_in_domain(v_uid, p_domain) then
    raise exception 'NOT_VERIFIED_IN_DOMAIN: you are not verified in %', p_domain;
  end if;
end;
$$;

-- ── One open application per DOMAIN, not per person ───────────────────
--  Migration 011 created `idx_verification_one_pending` on (user_id)
--  alone, so a mentor could hold exactly one open application ever. With
--  credentials that is the wrong bound: it stops a verified BPSC mentor
--  from applying for CUET at all, which is the whole point of G1.
--
--  ⚠️  The index name matters. Dropping a guessed name would silently
--      succeed via IF EXISTS and leave the real per-person constraint in
--      place — the migration would look applied and change nothing.
drop index if exists public.idx_verification_one_pending;

create unique index idx_verification_one_pending_per_domain
  on public.verification_submissions (user_id, vertical_key)
  where status = 'pending';

comment on index public.idx_verification_one_pending_per_domain is
  'Per DOMAIN. A mentor verified in bpsc may apply for cuet while continuing to publish bpsc. Replaces the (user_id)-only index from migration 011.';

-- ── Flag ──────────────────────────────────────────────────────────────
insert into public.feature_flags (key, enabled, description) values
  ('enableTopics', true,
   'Free-text topics on mentors, learners and sessions. On by default: it only widens what a person can say.')
on conflict (key) do nothing;
