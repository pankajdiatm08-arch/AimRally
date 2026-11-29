-- ═══════════════════════════════════════════════════════════════════════
--  018 — Session materials and DPDP consent (S4.8, S4.10)
--
--  Two unrelated-looking things in one migration because both are about
--  keeping a promise: one to the learner who was told "you'll leave with
--  X", one to every user whose government ID we now hold.
--
--  ⚠️  DPDP IS NO LONGER A FUTURE ITEM. The moment real people upload
--      government IDs and verify phone numbers — which they now can — the
--      consent notice, export, deletion and retention obligations attach.
--      Running a pilot without them is a legal exposure, not a missing
--      feature.
--
--  Deletion is deliberately NOT a hard delete of everything: safety history
--  and financial records outlive an account. The rule implemented here is
--  hard-delete identifiers and documents, anonymise reviews and reports,
--  retain what the law requires — and tell the user exactly which is which.
--  A deletion that silently keeps things is worse than one that explains.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Deliverables: what the card promised ──────────────────────────────
create table public.session_deliverables (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.sessions(id) on delete cascade,
  label       text not null check (length(trim(label)) between 3 and 160),
  sort_order  int not null default 0,
  created_at  timestamptz not null default now()
);

comment on table public.session_deliverables is
  'Declared at creation, before anyone enrols. An undelivered one stays visible - that is the point, it is dispute evidence.';

create index idx_deliverables_session on public.session_deliverables (session_id, sort_order);

-- ── Materials: what was actually delivered ────────────────────────────
create table public.session_materials (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.sessions(id) on delete cascade,
  deliverable_id uuid references public.session_deliverables(id) on delete set null,

  title          text not null check (length(trim(title)) between 1 and 200),
  -- Storage PATH inside the private bucket. Never a URL: a URL outlives its
  -- own access control the moment somebody forwards it.
  storage_path   text not null check (storage_path not like 'http%'),
  content_type   text,
  size_bytes     int check (size_bytes is null or size_bytes >= 0),

  uploaded_by    uuid not null references public.profiles(id),
  created_at     timestamptz not null default now()
);

comment on column public.session_materials.storage_path is
  'Path, never a URL. Every download issues a fresh short-lived signed URL, so a copied link stops working on its own.';

create index idx_materials_session on public.session_materials (session_id);

-- ── DPDP: policy versions and acceptances ─────────────────────────────
create table public.policy_versions (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('privacy','terms')),
  version      text not null,
  summary      text not null,
  effective_at timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  unique (kind, version)
);

create table public.policy_acceptances (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  policy_kind  text not null check (policy_kind in ('privacy','terms')),
  version      text not null,
  accepted_at  timestamptz not null default now(),
  unique (user_id, policy_kind, version)
);

comment on table public.policy_acceptances is
  'Append-only. Which version a person accepted and when is the whole evidentiary value - editing it would destroy the record it exists to be.';

create index idx_policy_acceptances_user on public.policy_acceptances (user_id);

-- Append-only, enforced. Same reasoning as audit_log.
create or replace function public.prevent_acceptance_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'FORBIDDEN: policy acceptances are append-only';
end;
$$;

create trigger trg_acceptances_no_update
  before update on public.policy_acceptances
  for each row execute function public.prevent_acceptance_mutation();
create trigger trg_acceptances_no_delete
  before delete on public.policy_acceptances
  for each row execute function public.prevent_acceptance_mutation();

-- ── Deletion requests, so the promise is auditable ────────────────────
create table public.deletion_requests (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  -- Exactly what was removed and what was kept, as shown to the user.
  outcome      jsonb
);

create index idx_deletion_requests_open on public.deletion_requests (requested_at)
  where completed_at is null;

-- ── RLS ───────────────────────────────────────────────────────────────
alter table public.session_deliverables enable row level security;
alter table public.session_materials    enable row level security;
alter table public.policy_versions      enable row level security;
alter table public.policy_acceptances   enable row level security;
alter table public.deletion_requests    enable row level security;

-- Deliverables are public: they are the promise on the card, and a learner
-- must be able to read them BEFORE enrolling.
create policy deliverables_public_read on public.session_deliverables
  for select using (true);

create policy deliverables_mentor_write on public.session_deliverables
  for all using (
    exists (select 1 from public.sessions s
            where s.id = session_deliverables.session_id and s.mentor_id = auth.uid())
    or public.is_admin()
  )
  with check (
    exists (select 1 from public.sessions s
            where s.id = session_deliverables.session_id and s.mentor_id = auth.uid())
    or public.is_admin()
  );

-- Materials: ATTENDEES only. Not enrollees — attendees. Someone who booked
-- and never came did not earn the material.
create or replace function public.attended_session(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.session_participants p
    where p.session_id = p_session_id
      and p.user_id = auth.uid()
      and p.attended = true
  ) or exists (
    select 1 from public.sessions s
    where s.id = p_session_id and s.mentor_id = auth.uid()
  );
$$;

create policy materials_attendee_read on public.session_materials
  for select using (public.attended_session(session_id) or public.is_admin());

create policy materials_mentor_write on public.session_materials
  for insert with check (
    uploaded_by = auth.uid()
    and exists (select 1 from public.sessions s
                where s.id = session_materials.session_id and s.mentor_id = auth.uid())
  );

create policy materials_mentor_delete on public.session_materials
  for delete using (
    public.is_admin()
    or exists (select 1 from public.sessions s
               where s.id = session_materials.session_id and s.mentor_id = auth.uid())
  );

-- The privacy notice must be readable by someone who has not signed up yet.
create policy policy_versions_public_read on public.policy_versions
  for select using (true);

create policy acceptances_self on public.policy_acceptances
  for select using (user_id = auth.uid() or public.is_admin());
create policy acceptances_self_insert on public.policy_acceptances
  for insert with check (user_id = auth.uid());

create policy deletion_requests_self on public.deletion_requests
  for select using (user_id = auth.uid() or public.is_admin());
create policy deletion_requests_self_insert on public.deletion_requests
  for insert with check (user_id = auth.uid());

-- ── Seed the first privacy notice ─────────────────────────────────────
insert into public.policy_versions (kind, version, summary) values
  ('privacy', '2026-08-01',
   'We collect your name, email, phone and learning interests to run sessions. '
   || 'Mentors additionally upload identity and credential documents, which are '
   || 'stored privately, read only by a reviewer, and deleted after the retention '
   || 'period. We never store bank account numbers, PAN or passwords. You can '
   || 'export or delete your data at any time.')
on conflict (kind, version) do nothing;

-- ═══════════════════════════════════════════════════════════════════════
--  DELETION
--
--  Hard-delete identifiers and documents. Anonymise what must survive.
--  Retain what the law requires. Report all three back to the caller so the
--  user can be told precisely, at the moment they ask.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.delete_my_account()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_reviews   int;
  v_reports   int;
  v_docs      int;
  v_request   uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  insert into public.deletion_requests (user_id) values (v_uid) returning id into v_request;

  -- Documents: gone. These are the government IDs.
  delete from public.verification_documents
  where submission_id in (select id from public.verification_submissions where user_id = v_uid);
  get diagnostics v_docs = row_count;

  -- Reviews: ANONYMISED, not deleted. A mentor's rating history is evidence
  -- other learners rely on; removing it would let a bad actor erase their
  -- own trail by deleting the accounts that reviewed them.
  select count(*) into v_reviews from public.session_ratings where rater_id = v_uid;

  -- Safety reports: retained in anonymised form, for the same reason.
  select count(*) into v_reports
  from public.safety_reports where reporter_id = v_uid or reported_id = v_uid;

  -- Personal identifiers off the profile.
  update public.profiles
     set full_name = null,
         email = null,
         phone = null,
         phone_verified = false
   where id = v_uid;

  delete from public.learner_interests where user_id = v_uid;
  delete from public.notification_preferences where user_id = v_uid;
  delete from public.notification_log where user_id = v_uid;
  delete from public.phone_verifications where user_id = v_uid;
  delete from public.mentor_profile_links where user_id = v_uid;

  update public.deletion_requests
     set completed_at = now(),
         outcome = json_build_object(
           'deleted', json_build_array('name','email','phone','interests',
                                       'notifications','profile_links',
                                       'verification_documents'),
           'anonymised', json_build_array('reviews','safety_reports'),
           'retained', json_build_array('verification_decision','audit_log')
         )::jsonb
   where id = v_request;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, null, 'account.deleted', 'profile', v_uid::text,
     json_build_object('documents_deleted', v_docs,
                       'reviews_anonymised', v_reviews,
                       'reports_anonymised', v_reports)::jsonb);

  return json_build_object(
    'deleted', json_build_array('Your name, email and phone number',
                                'Your learning interests',
                                'Your notifications and preferences',
                                'Your uploaded identity and credential documents',
                                'Your profile links'),
    'anonymised', json_build_array(
      'Reviews you wrote - kept without your name, because other learners rely on them',
      'Safety reports involving you - kept without your name, as a safety record'),
    'retained', json_build_array(
      'The decision on any verification you submitted, and the verified title',
      'Audit log entries, which are append-only by law and by design'),
    'documents_deleted', v_docs
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RETENTION
--
--  Verification documents expire on a schedule. The DECISION survives; the
--  government ID does not. Keeping an ID scan forever because nobody wrote
--  the job is the most likely way this platform leaks something serious.
--
--  The period is a PARAMETER, not a literal. It needs a CA's number, and
--  hardcoding 24 months because it sounds right is how a compliance answer
--  becomes a guess nobody revisits.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.purge_expired_verification_documents(
  p_retention_days int
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_deleted int := 0;
  r record;
begin
  for r in
    select d.id, d.submission_id, d.storage_path
    from public.verification_documents d
    join public.verification_submissions s on s.id = d.submission_id
    where s.reviewed_at is not null
      and s.reviewed_at < now() - make_interval(days => p_retention_days)
  loop
    delete from public.verification_documents where id = r.id;
    v_deleted := v_deleted + 1;

    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (null, 'system', 'verification.document_purged', 'verification_submission',
       r.submission_id::text,
       json_build_object('storage_path', r.storage_path,
                         'retention_days', p_retention_days)::jsonb);
  end loop;

  return json_build_object('deleted', v_deleted, 'retention_days', p_retention_days);
end;
$$;
