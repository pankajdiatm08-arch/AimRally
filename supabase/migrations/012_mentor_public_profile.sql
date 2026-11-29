-- ═══════════════════════════════════════════════════════════════════════
--  012 — Public mentor profile and profile links (S12.1, S12.2)
--
--  Purpose: let a learner decide whether to trust a mentor BEFORE paying.
--
--  Two things here need stating up front.
--
--  1. A public visitor cannot read public.profiles — `profiles_self_read`
--     restricts it to the owner and admins, which is correct and should
--     stay that way. So the public profile is served by a SECURITY DEFINER
--     function returning an explicit, narrow projection. Widening the RLS
--     policy instead would have exposed email and phone too, because RLS is
--     row-level and cannot restrict columns.
--
--  2. Profile links are user-generated content pointing off-platform. The
--     guardrails are the feature. A mentor who links their own payment page
--     or WhatsApp number moves the transaction off-platform: we lose the
--     revenue and the learner loses escrow, refunds and dispute
--     protection. The URL ruleset lives in src/lib/mentors/links.ts and is
--     unit-tested; what lives HERE is everything that must hold even if a
--     future caller forgets to run it.
-- ═══════════════════════════════════════════════════════════════════════

-- Learners taught is a distinct number from sessions delivered: one session
-- teaches several people, and it is the figure a learner actually cares
-- about. Zero until sessions exist.
alter table public.mentor_profiles
  add column learners_taught int not null default 0
    check (learners_taught >= 0);

comment on column public.mentor_profiles.learners_taught is
  'Distinct learners taught across completed sessions. Not the same as sessions_completed.';

-- ── Profile links ─────────────────────────────────────────────────────
create table public.mentor_profile_links (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,

  platform      text not null check (platform in ('linkedin','youtube','github','x')),
  -- Normalised at the boundary: https, no query, no fragment, no port.
  url           text not null check (url like 'https://%'),
  -- Stored separately so the public profile can show the destination
  -- hostname without re-parsing, and so an audit row is readable.
  hostname      text not null,

  status        text not null default 'pending_review'
                check (status in ('pending_review','approved','rejected')),
  reviewer_id   uuid references public.profiles(id),
  reviewer_note text,
  reviewed_at   timestamptz,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  -- The same destination twice is never useful.
  unique (user_id, url)
);

comment on table public.mentor_profile_links is
  'Off-platform profile links. Allowlisted hostnames only, admin-reviewed, and never publicly visible until approved.';
comment on column public.mentor_profile_links.status is
  'pending_review until an admin approves. Editing an approved link returns it here - see trg_profile_link_reset_on_edit.';

create index idx_profile_links_user on public.mentor_profile_links (user_id, status);
create index idx_profile_links_queue on public.mentor_profile_links (status, created_at)
  where status = 'pending_review';

create trigger trg_touch_profile_links before update on public.mentor_profile_links
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  A maximum of four links. Rejected links do not consume a slot — a
--  mentor who got one wrong should not be permanently down a link.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_profile_link_limit()
returns trigger
language plpgsql
as $$
declare v_count int;
begin
  select count(*) into v_count
  from public.mentor_profile_links
  where user_id = new.user_id
    and status in ('pending_review','approved')
    and id <> new.id;

  if v_count >= 4 then
    raise exception 'LINK_LIMIT_REACHED: a mentor may have at most 4 profile links';
  end if;

  return new;
end;
$$;

create trigger trg_profile_link_limit
  before insert or update on public.mentor_profile_links
  for each row execute function public.enforce_profile_link_limit();

-- ═══════════════════════════════════════════════════════════════════════
--  Editing an approved link returns it to review, and a mentor can never
--  approve their own link.
--
--  Without the second rule the whole allowlist is theatre: a mentor could
--  submit a clean LinkedIn URL, wait for approval, then repoint it at a
--  payment page. This is the trigger that closes that.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_profile_link_review()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- Changing the destination invalidates any prior decision, whoever does it.
  if new.url is distinct from old.url then
    new.status        := 'pending_review';
    new.reviewer_id   := null;
    new.reviewer_note := null;
    new.reviewed_at   := null;
    return new;
  end if;

  -- The owner acting on their own row may never move it to approved.
  if auth.uid() = old.user_id and not public.is_admin() then
    if new.status is distinct from old.status and new.status = 'approved' then
      raise exception 'FORBIDDEN: a mentor cannot approve their own profile link';
    end if;
    -- Nor rewrite the reviewer's decision record.
    new.reviewer_id   := old.reviewer_id;
    new.reviewer_note := old.reviewer_note;
    new.reviewed_at   := old.reviewed_at;
  end if;

  return new;
end;
$$;

create trigger trg_profile_link_reset_on_edit
  before update on public.mentor_profile_links
  for each row execute function public.enforce_profile_link_review();

-- ── RLS: default deny, then grant explicitly ──────────────────────────
alter table public.mentor_profile_links enable row level security;

-- Security definer, because a policy on mentor_profile_links that reads
-- mentor_profiles is fine, but callers also need this from the RPC below
-- where auth.uid() is not the subject.
create or replace function public.is_verified_mentor(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.mentor_profiles m
    where m.user_id = p_user_id and m.verified_title is not null
  ) and exists (
    select 1 from public.role_memberships r
    where r.user_id = p_user_id and r.role = 'mentor' and r.status = 'active'
  );
$$;

-- Public sees APPROVED links belonging to VERIFIED mentors, and nothing
-- else. A pending link is invisible to everyone but its owner and admins.
create policy profile_links_public_read on public.mentor_profile_links
  for select using (
    (status = 'approved' and public.is_verified_mentor(user_id))
    or user_id = auth.uid()
    or public.is_admin()
  );

create policy profile_links_self_insert on public.mentor_profile_links
  for insert with check (user_id = auth.uid() and status = 'pending_review');

create policy profile_links_self_update on public.mentor_profile_links
  for update using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

create policy profile_links_self_delete on public.mentor_profile_links
  for delete using (user_id = auth.uid() or public.is_admin());

-- ═══════════════════════════════════════════════════════════════════════
--  THE PUBLIC PROFILE PROJECTION
--
--  Returns null for anyone who is not a verified mentor — so a pending
--  mentor's claimed title is not disclosed anywhere, which is the point of
--  Feature 2 and of S12.1 scenario 2.
--
--  The rating is withheld below a meaningful sample, and withheld HERE
--  rather than in the UI: a number that never leaves Postgres cannot be
--  leaked by a caller that forgets to check the flag.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.get_public_mentor(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_min_ratings constant int := 5;
  v_profile     record;
  v_links       json;
begin
  select p.id, p.full_name, m.verified_title, m.domain, m.bio,
         m.sessions_completed, m.learners_taught,
         m.rating_avg, m.rating_count, m.abandonment_flags
    into v_profile
  from public.mentor_profiles m
  join public.profiles p on p.id = m.user_id
  where m.user_id = p_user_id
    and m.verified_title is not null;

  if not found then
    return null;
  end if;

  -- Belt and braces: verified_title alone is not enough, the mentor role
  -- must also be active. A suspended mentor has no public profile.
  if not public.is_verified_mentor(p_user_id) then
    return null;
  end if;

  select coalesce(json_agg(json_build_object(
           'platform', l.platform,
           'url',      l.url,
           'hostname', l.hostname
         ) order by l.platform), '[]'::json)
    into v_links
  from public.mentor_profile_links l
  where l.user_id = p_user_id and l.status = 'approved';

  return json_build_object(
    'user_id',            v_profile.id,
    'full_name',          v_profile.full_name,
    'verified_title',     v_profile.verified_title,
    'domain',             v_profile.domain,
    'bio',                v_profile.bio,
    'sessions_completed', v_profile.sessions_completed,
    'learners_taught',    v_profile.learners_taught,
    'rating_count',       v_profile.rating_count,
    -- Withheld below the threshold, not rounded or estimated.
    'rating_avg',         case when v_profile.rating_count >= v_min_ratings
                               then v_profile.rating_avg else null end,
    'rating_visible',     v_profile.rating_count >= v_min_ratings,
    'min_ratings',        v_min_ratings,
    -- Shown, never hidden. A learner is entitled to know.
    'abandonment_flags',  v_profile.abandonment_flags,
    'links',              v_links
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Admin decision on a link. Security definer so the audit row is written
--  in the same transaction as the decision and cannot be skipped.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.admin_review_profile_link(
  p_link_id  uuid,
  p_decision text,
  p_note     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_link public.mentor_profile_links%rowtype;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if p_decision not in ('approve','reject') then
    raise exception 'VALIDATION_FAILED: decision must be approve or reject';
  end if;

  select * into v_link
  from public.mentor_profile_links where id = p_link_id for update;

  if not found then
    raise exception 'NOT_FOUND: no such profile link';
  end if;

  if p_decision = 'reject' and (p_note is null or length(trim(p_note)) = 0) then
    raise exception 'REASON_REQUIRED';
  end if;

  update public.mentor_profile_links
     set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
         reviewer_id = v_uid,
         reviewer_note = p_note,
         reviewed_at = now()
   where id = p_link_id;

  -- The URL and the reason are both recorded: reviewing a link is a
  -- judgement about a specific destination, and the destination can change.
  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin',
     case when p_decision = 'approve' then 'profile_link.approved'
          else 'profile_link.rejected' end,
     'mentor_profile_link', p_link_id::text, p_note,
     json_build_object(
       'mentor_id', v_link.user_id,
       'platform',  v_link.platform,
       'url',       v_link.url,
       'hostname',  v_link.hostname
     )::jsonb);

  return json_build_object(
    'id', p_link_id,
    'status', case when p_decision = 'approve' then 'approved' else 'rejected' end
  );
end;
$$;
