-- ═══════════════════════════════════════════════════════════════════════
--  010 — Demand campaigns and peer invites (Features 16–17)
--
--  THE INVERSION THAT IS THE MOAT: a learner gathers a paying peer group by
--  invitation FIRST, then recruits a mentor. No mentor will speculatively
--  create a session for a niche topic — but a mentor will accept a group of
--  seven learners already committed at a visible pooled value.
--
--  Two rules are structural, not cosmetic:
--
--    · The per-learner price is FIXED for everyone and locks when a mentor
--      accepts. The pot grows as people join; the price never moves. That
--      is what keeps late joiners from feeling penalised or advantaged.
--    · Prospective joiners and mentors see the COUNT and the POOLED VALUE,
--      never individual identities.
--
--  Money is integer paise everywhere (rule 1). No money moves at this
--  stage at all — a campaign is a commitment to pay, not a payment.
-- ═══════════════════════════════════════════════════════════════════════

create table public.campaigns (
  id                uuid primary key default gen_random_uuid(),
  originator_id     uuid not null references public.profiles(id) on delete cascade,
  title             text not null check (length(trim(title)) between 3 and 160),
  vertical_key      text not null references public.verticals(key),
  description       text,

  -- Integer paise. Never a float, never a rupee value.
  per_learner_paise integer not null check (per_learner_paise >= 0),
  viability_paise   integer not null check (viability_paise > 0),
  floor_learners    integer not null default 3 check (floor_learners >= 1),

  status            text not null default 'gathering_learners'
                    check (status in ('gathering_learners','open_to_mentors',
                                      'mentor_accepted','expired','cancelled')),

  -- Set only once a verified mentor claims the pot.
  mentor_id         uuid references public.profiles(id),
  mentor_outline    text,

  expires_at        timestamptz not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.campaigns is
  'Learner-originated demand. Gathers committed peers before any mentor is asked to commit.';
comment on column public.campaigns.per_learner_paise is
  'Integer paise, identical for every member. Locked at mentor acceptance; the pot grows, the price does not.';
comment on column public.campaigns.viability_paise is
  'Pooled value at which the campaign becomes worth a mentor''s time and opens to mentors.';

create index idx_campaigns_status on public.campaigns (status, created_at desc);
create index idx_campaigns_vertical on public.campaigns (vertical_key, status);
create index idx_campaigns_expiry on public.campaigns (expires_at)
  where status = 'gathering_learners';

create trigger trg_touch_campaigns before update on public.campaigns
  for each row execute function public.touch_updated_at();

-- ── Committed learners ────────────────────────────────────────────────
create table public.campaign_members (
  campaign_id  uuid not null references public.campaigns(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  invited_by   uuid references public.profiles(id),
  -- Feature 16: the invite chain is recorded up to 3 levels deep.
  invite_depth integer not null default 0 check (invite_depth between 0 and 3),
  joined_at    timestamptz not null default now(),
  primary key (campaign_id, user_id)
);

comment on table public.campaign_members is
  'One row per committed learner. The composite primary key is what makes joining idempotent - a double-click cannot double the pot.';

create index idx_campaign_members_user on public.campaign_members (user_id);

-- ── Invites ───────────────────────────────────────────────────────────
create table public.campaign_invites (
  id              uuid primary key default gen_random_uuid(),
  campaign_id     uuid not null references public.campaigns(id) on delete cascade,
  -- Opaque, unguessable, and the only thing the recipient needs.
  token           text not null unique,
  inviter_id      uuid not null references public.profiles(id) on delete cascade,
  -- Known platform user, when the invite was addressed to one.
  invitee_id      uuid references public.profiles(id),
  -- Phone or email for someone not on the platform yet. Not an account.
  invitee_contact text,
  status          text not null default 'sent'
                  check (status in ('sent','accepted','declined','expired')),
  depth           integer not null default 1 check (depth between 1 and 3),
  expires_at      timestamptz not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.campaign_invites is
  'Peer invites. An unused link expires after 14 days (Feature 16). Depth caps the invite chain at 3 levels.';

create index idx_campaign_invites_campaign on public.campaign_invites (campaign_id, status);
-- Backs the abuse guard: 50 invites per inviter per 24 hours.
create index idx_campaign_invites_inviter on public.campaign_invites (inviter_id, created_at desc);

create trigger trg_touch_campaign_invites before update on public.campaign_invites
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  Dormant verticals cannot be reached, even by a crafted request.
--  The FK above accepts any vertical row; this refuses a disabled one.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_campaign_vertical_enabled()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare v_enabled boolean;
begin
  select enabled into v_enabled from public.verticals where key = new.vertical_key;
  if not coalesce(v_enabled, false) then
    raise exception 'VERTICAL_DORMANT: % is not currently available', new.vertical_key;
  end if;
  return new;
end;
$$;

create trigger trg_campaign_vertical_enabled
  before insert on public.campaigns
  for each row execute function public.enforce_campaign_vertical_enabled();

-- ═══════════════════════════════════════════════════════════════════════
--  The price locks at mentor acceptance. Enforced here so no route, job or
--  future admin tool can move it afterwards.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_campaign_price_lock()
returns trigger
language plpgsql
as $$
begin
  if old.status in ('mentor_accepted','expired','cancelled')
     and new.per_learner_paise is distinct from old.per_learner_paise then
    raise exception 'CONFLICT: per_learner_paise is locked once a mentor accepts';
  end if;
  return new;
end;
$$;

create trigger trg_campaign_price_lock
  before update on public.campaigns
  for each row execute function public.enforce_campaign_price_lock();

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny, then grant explicitly.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.campaigns         enable row level security;
alter table public.campaign_members  enable row level security;
alter table public.campaign_invites  enable row level security;

-- Campaigns are public reading material: discovery shows student-created
-- demand next to mentor-created sessions (Feature 17). Only the aggregate
-- is public — member identities live in campaign_members, below.
create policy campaigns_public_read on public.campaigns
  for select using (
    status in ('gathering_learners','open_to_mentors','mentor_accepted')
    or originator_id = auth.uid()
    or mentor_id = auth.uid()
    or public.is_admin()
  );

create policy campaigns_originator_insert on public.campaigns
  for insert with check (originator_id = auth.uid());

-- The originator manages their own campaign; the accepting mentor updates
-- theirs. Everything a learner must not control (price after lock) is held
-- by the triggers above, not by this policy.
create policy campaigns_owner_update on public.campaigns
  for update using (
    originator_id = auth.uid() or mentor_id = auth.uid() or public.is_admin()
  )
  with check (
    originator_id = auth.uid() or mentor_id = auth.uid() or public.is_admin()
  );

-- Membership is private. You can see your own row and the rows of
-- campaigns you are in; nobody browses the member list of a pool they have
-- not joined. Counts and pooled value are derived server-side instead.
--
--  ⚠️  This MUST go through a security-definer helper. A policy on
--      campaign_members that itself selects from campaign_members recurses
--      infinitely; security definer breaks the cycle by running the lookup
--      outside RLS.
create or replace function public.is_campaign_party(p_campaign_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.campaign_members m
    where m.campaign_id = p_campaign_id and m.user_id = auth.uid()
  ) or exists (
    select 1 from public.campaigns c
    where c.id = p_campaign_id
      and (c.originator_id = auth.uid() or c.mentor_id = auth.uid())
  );
$$;

create policy campaign_members_visible on public.campaign_members
  for select using (
    user_id = auth.uid()
    or public.is_admin()
    or public.is_campaign_party(campaign_id)
  );

create policy campaign_members_self_join on public.campaign_members
  for insert with check (user_id = auth.uid());

create policy campaign_members_self_leave on public.campaign_members
  for delete using (user_id = auth.uid() or public.is_admin());

-- An invite is readable by the person who sent it and the person it names.
-- Redeeming by token goes through the RPC below, so an unauthenticated or
-- unnamed recipient never needs a select policy to accept.
create policy campaign_invites_party_read on public.campaign_invites
  for select using (
    inviter_id = auth.uid() or invitee_id = auth.uid() or public.is_admin()
  );

create policy campaign_invites_inviter_write on public.campaign_invites
  for insert with check (inviter_id = auth.uid());

create policy campaign_invites_inviter_update on public.campaign_invites
  for update using (inviter_id = auth.uid() or invitee_id = auth.uid())
  with check (inviter_id = auth.uid() or invitee_id = auth.uid());

-- ═══════════════════════════════════════════════════════════════════════
--  Redeeming an invite. Security-definer because the acceptor may not be
--  allowed to read the invite row yet — the token IS their authorisation.
--
--  Returns the campaign id and the new learner count so the caller can
--  decide which notifications to fire. Idempotent: accepting twice adds
--  one member, not two.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.accept_campaign_invite(p_token text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_invite   public.campaign_invites%rowtype;
  v_campaign public.campaigns%rowtype;
  v_count    integer;
  v_inserted integer := 0;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_invite from public.campaign_invites where token = p_token;
  if not found then
    raise exception 'NOT_FOUND: no such invite';
  end if;

  if v_invite.status = 'declined' then
    raise exception 'CONFLICT: this invite was declined';
  end if;

  if v_invite.expires_at <= now() then
    update public.campaign_invites set status = 'expired' where id = v_invite.id;
    raise exception 'INVITE_EXPIRED';
  end if;

  select * into v_campaign from public.campaigns where id = v_invite.campaign_id;
  if v_campaign.status not in ('gathering_learners','open_to_mentors') then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  insert into public.campaign_members (campaign_id, user_id, invited_by, invite_depth)
  values (v_invite.campaign_id, v_uid, v_invite.inviter_id, least(v_invite.depth, 3))
  on conflict (campaign_id, user_id) do nothing;

  get diagnostics v_inserted = row_count;

  update public.campaign_invites
     set status = 'accepted', invitee_id = coalesce(invitee_id, v_uid)
   where id = v_invite.id;

  select count(*) into v_count
  from public.campaign_members where campaign_id = v_invite.campaign_id;

  return json_build_object(
    'campaign_id',   v_invite.campaign_id,
    'inviter_id',    v_invite.inviter_id,
    'invite_depth',  least(v_invite.depth, 3),
    'joined',        v_inserted > 0,
    'learner_count', v_count
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  A verified mentor claims the pot. Verification is checked HERE, not in
--  the route: an unverified mentor accepting a campaign would be the exact
--  trust failure the whole verification epic exists to prevent.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.mentor_accept_campaign(
  p_campaign_id uuid,
  p_outline     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_title    text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  if not public.has_role('mentor') then
    raise exception 'ROLE_NOT_HELD';
  end if;

  select verified_title into v_title from public.mentor_profiles where user_id = v_uid;
  if v_title is null then
    raise exception 'VERIFICATION_PENDING';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;

  if v_campaign.status <> 'open_to_mentors' then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  update public.campaigns
     set status = 'mentor_accepted', mentor_id = v_uid, mentor_outline = p_outline
   where id = p_campaign_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'campaign.accepted', 'campaign', p_campaign_id::text,
     json_build_object('per_learner_paise', v_campaign.per_learner_paise)::jsonb);

  return json_build_object(
    'campaign_id',       p_campaign_id,
    'mentor_id',         v_uid,
    'per_learner_paise', v_campaign.per_learner_paise
  );
end;
$$;
