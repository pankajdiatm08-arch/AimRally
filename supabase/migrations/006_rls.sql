-- ═══════════════════════════════════════════════════════════════════════
--  006 — Row Level Security. Default deny, then grant explicitly.
--  Enabling RLS with no policy denies everything, which is the correct
--  starting posture. Each policy below is a deliberate exception.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.profiles            enable row level security;
alter table public.role_memberships    enable row level security;
alter table public.learner_profiles    enable row level security;
alter table public.learner_interests   enable row level security;
alter table public.mentor_profiles     enable row level security;
alter table public.admin_profiles      enable row level security;
alter table public.verticals           enable row level security;
alter table public.feature_flags       enable row level security;
alter table public.flag_audit          enable row level security;
alter table public.audit_log           enable row level security;
alter table public.admin_email_domains enable row level security;

-- ── profiles ──────────────────────────────────────────────────────────
create policy profiles_self_read on public.profiles
  for select using (id = auth.uid() or public.is_admin());

create policy profiles_self_update on public.profiles
  for update using (id = auth.uid())
  with check (id = auth.uid());

-- ── role_memberships ──────────────────────────────────────────────────
--  Read-only from clients. ALL writes go through security-definer RPCs,
--  so no client can ever insert a membership row directly.
create policy roles_self_read on public.role_memberships
  for select using (user_id = auth.uid() or public.is_admin());

-- ── learner data ──────────────────────────────────────────────────────
create policy learner_profile_self on public.learner_profiles
  for all using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid());

create policy learner_interests_self on public.learner_interests
  for all using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid());

-- ── mentor profiles ───────────────────────────────────────────────────
--  Publicly readable ONLY once approved (verified_title is set).
--  A pending mentor's profile is visible to themselves and admins only.
create policy mentor_public_read on public.mentor_profiles
  for select using (
    verified_title is not null
    or user_id = auth.uid()
    or public.is_admin()
  );

create policy mentor_self_update on public.mentor_profiles
  for update using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- ── admin profiles ────────────────────────────────────────────────────
create policy admin_profiles_read on public.admin_profiles
  for select using (public.is_admin());

-- ── configuration ─────────────────────────────────────────────────────
--  Dormant verticals are invisible to everyone except admins. They are
--  ABSENT from query results, not present-and-hidden.
create policy verticals_enabled_read on public.verticals
  for select using (enabled = true or public.is_admin());

create policy verticals_admin_update on public.verticals
  for update using (public.is_admin());

create policy flags_read on public.feature_flags
  for select using (true);

create policy flags_admin_update on public.feature_flags
  for update using (public.is_admin());

-- ── audit ─────────────────────────────────────────────────────────────
create policy audit_admin_read on public.audit_log
  for select using (public.is_admin());

create policy flag_audit_admin_read on public.flag_audit
  for select using (public.is_admin());

-- ── admin email allowlist: admin read only ────────────────────────────
create policy admin_domains_read on public.admin_email_domains
  for select using (public.is_admin());
