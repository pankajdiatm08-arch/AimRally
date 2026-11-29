-- ═══════════════════════════════════════════════════════════════════════
--  148 — WHO CAN SEE A CLASS
-- ═══════════════════════════════════════════════════════════════════════
--  A coaching centre running a private batch, or a teacher with their own
--  students, could not stop their classes appearing in public discovery.
--  Every scheduled session was readable by anyone:
--
--      -- 014_sessions.sql
--      create policy sessions_public_read on public.sessions
--        for select using (status in ('scheduled','live','completed')
--                          or mentor_id = auth.uid());
--
--  Cohorts looked like the answer and are not: 037 says in as many words
--  that attaching a session to a cohort "changes visibility only" — it ADDS
--  an audience, it never removes one. So a college could put a class in
--  front of its roster and the whole internet saw it too.
--
--  Three values, and the difference between the last two is the whole point:
--
--    public    listed everywhere, as today. The default, so nothing that
--              exists changes behaviour.
--    unlisted  reachable by anyone holding the link, absent from every
--              browse, search, feed and sitemap.
--    roster    readable ONLY by the partner, their co-partners, people who
--              already hold a seat, members of a cohort it is attached to,
--              and admins.
--
--  ⚠️  `unlisted` IS OBSCURITY, NOT SECURITY, AND MUST BE SOLD AS SUCH.
--
--      Row-level security cannot tell "fetched by id from a shared link"
--      apart from "enumerated by a crawler" — a select is a select. So an
--      unlisted row stays readable and it is the LISTING queries that must
--      exclude it. Anyone who obtains the link, or guesses a uuid, can read
--      it. That is the same guarantee an unlisted video has, and it is the
--      right trade for "share the batch link on WhatsApp".
--
--      `roster` is the one with a real boundary, enforced here, in the
--      policy, where forgetting to filter in application code cannot
--      reopen it. Anybody who needs an actual guarantee needs `roster`, and
--      the UI says so rather than letting somebody infer it.
--
--  ⚠️  THE CAPABILITY IS FLAG-GATED, THE COLUMN IS NOT.
--
--      `enableSessionVisibility` controls whether a partner may CHOOSE
--      anything other than public. It deliberately does not gate the
--      policy: if it did, switching the flag off would republish every
--      private batch already created — an operator toggling a flag must
--      never be able to leak somebody's class. So the read rule always
--      honours the stored value, and the flag only governs who may set it.
--
--  Forward-only. Nothing is dropped except the read policy being replaced,
--  and that replacement is strictly narrower.
-- ═══════════════════════════════════════════════════════════════════════

-- ── The column, on all three things that can be listed ─────────────────

alter table public.sessions
  add column if not exists visibility text not null default 'public'
    check (visibility in ('public','unlisted','roster'));

alter table public.session_series
  add column if not exists visibility text not null default 'public'
    check (visibility in ('public','unlisted','roster'));

-- Campaigns get it so an admin can act on a complaint about a pool, which
-- is the case that prompted it. A learner still cannot set it: pools are
-- discoverable ON PURPOSE — that visibility is what attracts a partner, and
-- hiding your own pool mostly means nobody teaches it.
alter table public.campaigns
  add column if not exists visibility text not null default 'public'
    check (visibility in ('public','unlisted','roster'));

-- Partial indexes: every listing query filters on 'public', so that is the
-- only value worth indexing for.
create index if not exists idx_sessions_public_listing
  on public.sessions(scheduled_at) where visibility = 'public';
create index if not exists idx_campaigns_public_listing
  on public.campaigns(status) where visibility = 'public';

-- ── Helpers ────────────────────────────────────────────────────────────

/**
 * Is the caller entitled to see a roster-restricted session?
 *
 * Security definer to break RLS recursion: reading `session_participants`
 * or `cohort_sessions` from inside a policy on `sessions` would re-enter the
 * same policy. Same reason 037's `is_cohort_member` exists.
 *
 * Co-partners are included. A co-teaching invitation that cannot see the
 * class it is for is an invitation nobody can accept — and F45 already had
 * one round of exactly that kind of dead end.
 */
create or replace function public.can_see_roster_session(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    -- Already holds a seat, whatever its state: a reserved seat still needs
    -- the page it is reserved on.
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = auth.uid()
  ) or exists (
    select 1 from public.session_co_mentors
     where session_id = p_session_id and mentor_id = auth.uid()
  ) or exists (
    -- Attached to a cohort this person is an active member of. This is what
    -- finally makes a cohort a gate rather than an extra shelf.
    select 1
      from public.cohort_sessions cs
      join public.cohort_members cm on cm.cohort_id = cs.cohort_id
     where cs.session_id = p_session_id
       and cm.user_id = auth.uid()
       and cm.status = 'active'
  );
$$;

revoke all on function public.can_see_roster_session(uuid) from public;
grant execute on function public.can_see_roster_session(uuid) to authenticated;

-- ── The read rule ──────────────────────────────────────────────────────

drop policy if exists sessions_public_read on public.sessions;

create policy sessions_public_read on public.sessions
  for select using (
    -- The partner running it, always, in any status. Unchanged.
    mentor_id = auth.uid()
    or public.is_admin()
    -- `public` and `unlisted` are both readable; the difference is enforced
    -- by the listing queries, for the reason given at the top of this file.
    or (visibility in ('public','unlisted')
        and status in ('scheduled','live','completed'))
    or (visibility = 'roster' and public.can_see_roster_session(id))
  );

/**
 * The series definition itself.
 *
 * ⚠️  ADDING THE COLUMN IS NOT THE SAME AS NARROWING THE POLICY, and this
 *     one was missed on the first pass. 032 shipped
 *     `create policy series_public_read ... using (true)` — every series
 *     definition world-readable — so a roster-only batch would have had its
 *     occurrences hidden while its title, cadence, price and occurrence
 *     count stayed public. Caught by a reconnaissance sweep over every
 *     listing path before it ran anywhere.
 */
drop policy if exists series_public_read on public.session_series;

create policy series_public_read on public.session_series
  for select using (
    mentor_id = auth.uid()
    or public.is_admin()
    or visibility in ('public','unlisted')
    -- A roster series is visible to anyone entitled to any of its
    -- occurrences, which is what makes the cohort the gate for the whole
    -- batch rather than for each sitting.
    or exists (
      select 1 from public.sessions s
       where s.series_id = public.session_series.id
         and public.can_see_roster_session(s.id)
    )
  );

-- ── Setting it ─────────────────────────────────────────────────────────

/**
 * A partner changes the visibility of their own class.
 *
 * ⚠️  ONE-WAY BY DESIGN ONCE A SEAT IS SOLD — outward only. Somebody who
 *     bought a seat in a class listed publicly, with public reviews and a
 *     public partner profile, did not agree to be in a private roster whose
 *     membership is not visible to them. Narrowing after money has changed
 *     hands is therefore refused and has to go through an admin, who leaves
 *     a reason on the record.
 *
 *     Widening (roster → unlisted → public) stays allowed: nobody is harmed
 *     by their class becoming easier to find.
 */
create or replace function public.set_session_visibility(
  p_session_id uuid, p_visibility text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_paid int;
  v_rank_old int;
  v_rank_new int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_visibility not in ('public','unlisted','roster') then raise exception 'VALIDATION_FAILED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  -- 0 = most open. Narrowing means moving to a higher rank.
  v_rank_old := case v_session.visibility when 'public' then 0 when 'unlisted' then 1 else 2 end;
  v_rank_new := case p_visibility when 'public' then 0 when 'unlisted' then 1 else 2 end;

  if v_rank_new > v_rank_old then
    select count(*) into v_paid
      from public.session_participants
     where session_id = p_session_id and seat_status = 'confirmed';
    if v_paid > 0 then
      raise exception 'CONFLICT: % learner(s) already hold a seat; an admin can restrict it with a recorded reason', v_paid;
    end if;
  end if;

  update public.sessions set visibility = p_visibility, updated_at = now()
   where id = p_session_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'mentor', 'session.visibility_changed', 'session', p_session_id::text, null,
          jsonb_build_object('from', v_session.visibility, 'to', p_visibility));
end;
$$;

revoke all on function public.set_session_visibility(uuid, text) from public;
grant execute on function public.set_session_visibility(uuid, text) to authenticated;

/**
 * An admin sets it on a session, a series or a campaign, with a reason.
 *
 * The route a learner or a partner takes when they need something they
 * cannot do themselves — narrowing a class that already has seats, or
 * hiding a pool somebody complained about. One function over three entity
 * types because the rule is identical and three near-copies would drift.
 */
create or replace function public.admin_set_visibility(
  p_entity_type text, p_entity_id uuid, p_visibility text, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_before text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.admin_profiles where user_id = v_uid and 'platform' = any(scopes)
  ) then raise exception 'SCOPE_REQUIRED'; end if;

  if p_entity_type not in ('session','series','campaign') then raise exception 'VALIDATION_FAILED'; end if;
  if p_visibility not in ('public','unlisted','roster') then raise exception 'VALIDATION_FAILED'; end if;
  -- Longer than the usual 3 characters: this one overrides somebody else's
  -- decision about their own class, and "fix" is not an account of why.
  if length(coalesce(trim(p_reason), '')) < 10 then raise exception 'REASON_REQUIRED'; end if;

  if p_entity_type = 'session' then
    select visibility into v_before from public.sessions where id = p_entity_id;
    if v_before is null then raise exception 'NOT_FOUND'; end if;
    update public.sessions set visibility = p_visibility, updated_at = now() where id = p_entity_id;
  elsif p_entity_type = 'series' then
    select visibility into v_before from public.session_series where id = p_entity_id;
    if v_before is null then raise exception 'NOT_FOUND'; end if;
    update public.session_series set visibility = p_visibility where id = p_entity_id;
    -- Occurrences follow the definition, or a private batch would have to be
    -- hidden 52 times and one miss exposes the lot.
    update public.sessions set visibility = p_visibility, updated_at = now()
     where series_id = p_entity_id;
  else
    select visibility into v_before from public.campaigns where id = p_entity_id;
    if v_before is null then raise exception 'NOT_FOUND'; end if;
    update public.campaigns set visibility = p_visibility, updated_at = now() where id = p_entity_id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', p_entity_type || '.visibility_changed', p_entity_type, p_entity_id::text, p_reason,
          jsonb_build_object('from', v_before, 'to', p_visibility));
end;
$$;

revoke all on function public.admin_set_visibility(text, uuid, text, text) from public;
grant execute on function public.admin_set_visibility(text, uuid, text, text) to authenticated;

-- ── The flag ───────────────────────────────────────────────────────────
--  ON by default, unlike most new flags. It grants a choice rather than
--  changing what anything already does — every existing row is `public` —
--  and a teacher who cannot find the control simply keeps today's
--  behaviour. `is_guardrail` so it is not switched casually: turning it off
--  removes the control while leaving already-private classes private, which
--  is the safe direction but still confusing to walk into unaware.
insert into public.feature_flags(
  key, enabled, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableSessionVisibility', true, 'Private and unlisted classes',
  'Let a partner publish a class as unlisted (link only, absent from discovery) or roster-only (their cohort and existing seats). Off means every new class is public, as before; classes already made private stay private, because a flag must never republish somebody''s batch.',
  'trust', 'medium', 'beta',
  null, null, false, true, true
) on conflict (key) do nothing;
