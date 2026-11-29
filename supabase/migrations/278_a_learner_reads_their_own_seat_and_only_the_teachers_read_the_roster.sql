-- ═══════════════════════════════════════════════════════════════════════════
--  278 — A LEARNER READS THEIR OWN SEAT. ONLY THE CLASS'S TEACHERS READ THE
--        ROSTER.
-- ═══════════════════════════════════════════════════════════════════════════
--
--  FOUND BY AN EXTERNAL RELEASE REVIEW, and already listed as open in
--  docs/STATUS.md ("classmates can read each other's attendance") and pinned
--  as measured in pglite/attendedReview.test.ts (bug ledger row 64).
--
--  `participants_visible` (014) was
--
--      user_id = auth.uid() or is_admin() or is_session_party(session_id)
--
--  and `is_session_party` is true for ANYONE holding a row on the class. So
--  learner A could `select * from session_participants where session_id = X`
--  and read every classmate's row: whether they attended, when they joined,
--  their seat status (an unpaid `reserved` hold, a `released` withdrawal),
--  `refund_required`, `reserved_until`, and their response to a schedule
--  change. RLS is the boundary; the UI never rendering it does not count.
--
--  THE RULE NOW
--
--      user_id = auth.uid()                 a learner: their own row, only
--      or is_admin()                        staff: unchanged
--      or may_read_session_roster(session)  the class's partner, or a
--                                           co-mentor who has ACCEPTED
--
--  ⚠️  `is_session_party` ITSELF IS UNCHANGED, DELIBERATELY. Eight other
--      policies and several functions use it to mean "may be in this room"
--      (the webinar Q&A and polls, workshop settings, immersive media,
--      scheduling, disputes). Those are correct for a learner. Only THIS
--      table's read wrongly took "in the room" to mean "may read everyone's
--      seat".
--
--  ⚠️  THE ACCEPTED CO-MENTOR IS NEW, AND IT IS THE SAME SET 167 ALREADY USES.
--      Before this a co-mentor read nothing here, because they hold no seat.
--      `session_display_names` (167) and `session_collaboration_party` (143)
--      already treat "the partner, or a co-mentor with accepted_at set and
--      declined_at null" as the people who teach the class, so the roster
--      they may read is the same roster whose names they may already read.
--      An invited co-mentor who has not accepted, or who declined, gets
--      nothing.
--
--  ⚠️  NOTHING A LEARNER SEES MAY CHANGE, and the reason it doesn't is
--      worth writing down:
--
--        · HOW FULL A CLASS IS has not come from visible rows since 191.
--          `session_seat_counts` (and `seats_taken` under it) is a security
--          definer, so a learner's "N joined · M seats left · needs K more"
--          is exactly what it was. `sessionsRepo.summarise` only falls back to
--          counting visible rows when the projection returned nothing.
--        · A LEARNER'S OWN QUESTIONS ("am I in", "did I attend", "is my seat
--          held until", "which classes am I in") all read their own row by
--          `user_id`, which the rule still grants.
--        · EVERY ONE OF THE 82 FUNCTIONS THAT READS THIS TABLE is a security
--          definer (catalogue-measured on this chain, 12 Oct 2026: zero
--          invokers, zero views). Seat doors, waitlist, checkout, refunds,
--          payouts, disputes, chargebacks, certificates, the live room, Q&A,
--          in-app calls and cohort spaces all read it as the owner. RLS does
--          not apply to them, so 248/268's `may_hold_seat` doors and 271's
--          waitlist triggers are untouched.
--        · THE THREE OTHER POLICIES THAT SUBQUERY THIS TABLE
--          (`recordings_attendee_read`, `assessment_templates_read`,
--          `session_replacements_participant_read`) all ask about the
--          CALLER's own row (`sp.user_id = auth.uid()`), which is still
--          visible.
--        · No learner-facing surface lists classmates from this table. The
--          only callers of `sessions.participants()` are the partner (class
--          page, manage page, attendance, confirm, complete, reschedule),
--          staff (the dispute queue), and `serviceStore()` (sweeps, disputes).
--          Names come from `session_display_names` (167), which was already
--          partner/co-mentor/staff only.
--
--  ⚠️  WHAT DOES CHANGE FOR A LEARNER, AND WHY IT DOES NOT MATTER: the
--      `attendedCount` field of a SessionSummary is counted from visible rows,
--      so for a learner it now counts their own row only, not the whole class.
--      Nothing renders it to a learner (only the partner's attendance route
--      returns it). That number was the same leak in aggregate.
--
--  ⚠️  INSTITUTION AND COHORT STAFF: no change, because they never had a path
--      through this policy. `is_session_party` was never true for them. They
--      read batches through their own definer projections (`cohort_roster`,
--      037/162), which this does not touch.
--
--  ⚠️  `anon` IS GRANTED EXECUTE ON THE NEW HELPER, ON PURPOSE. A policy's
--      functions run with the CALLER's privileges, and on Supabase `anon`
--      holds SELECT on this table by default. The catalogue reads it
--      signed out, through `participantsOf`. If anon could not execute the
--      helper, that read would raise `permission denied for function`
--      instead of returning zero rows. The body is guarded by
--      `auth.uid() is not null`, so anon gets false.
-- ═══════════════════════════════════════════════════════════════════════════

/**
 * May the caller read the WHOLE roster of this class?
 *
 * The class's partner, or a co-mentor who has accepted and not declined.
 * The same set as `session_display_names` (167). Staff are handled by
 * `is_admin()` in the policy, not here, so this function answers one question.
 *
 * Security definer for the same recursion reason as `is_session_party` (014):
 * evaluated inside a policy on `session_participants`, it must not depend on
 * how `sessions` or `session_co_mentors` happen to be policed today.
 */
create or replace function public.may_read_session_roster(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select auth.uid() is not null and (
    exists (
      select 1 from public.sessions s
       where s.id = p_session_id and s.mentor_id = auth.uid()
    )
    or exists (
      select 1 from public.session_co_mentors cm
       where cm.session_id = p_session_id
         and cm.mentor_id = auth.uid()
         and cm.accepted_at is not null
         and cm.declined_at is null
    )
  );
$$;

comment on function public.may_read_session_roster(uuid) is
  'True for the class''s partner or an accepted (not declined) co-mentor - the people who teach it, the same set as session_display_names (167). Used by participants_visible (278) so a learner reads only their own seat row. Security definer to keep the policy independent of how sessions and session_co_mentors are policed.';

revoke all on function public.may_read_session_roster(uuid) from public;
-- anon too: see the header. A policy function the caller cannot execute is an
-- error, not a denial, and the signed-out catalogue reads this table.
grant execute on function public.may_read_session_roster(uuid) to anon, authenticated, service_role;

drop policy if exists participants_visible on public.session_participants;
create policy participants_visible on public.session_participants
  for select using (
    user_id = auth.uid()
    or public.is_admin()
    or public.may_read_session_roster(session_id)
  );

comment on policy participants_visible on public.session_participants is
  'A learner reads their own seat row only. The partner, an accepted co-mentor (may_read_session_roster) and staff read the roster. Before 278 this was is_session_party, which let every classmate read every seat: attendance, seat status, refund flags (278). Seat COUNTS are public through session_seat_counts (191), never through this read.';


-- ── Proof ───────────────────────────────────────────────────────────────
-- Read as real `authenticated` callers against fixtures built here, inside a
-- block that ALWAYS rolls back (it ends by raising a sentinel). The temporary
-- grant is rolled back with it. On the fresh chain `authenticated` holds no
-- table grants; on Supabase it already does.
do $$
declare
  v_stage    text := 'arrange';
  v_partner  uuid := gen_random_uuid();
  v_a        uuid := gen_random_uuid();   -- learner A, seated
  v_b        uuid := gen_random_uuid();   -- learner B, seated, ATTENDED
  v_co       uuid := gen_random_uuid();   -- co-mentor, accepted
  v_invited  uuid := gen_random_uuid();   -- co-mentor, invited, never accepted
  v_stranger uuid := gen_random_uuid();
  v_session  uuid;
  v_track    text;
  v_n        int;
  v_enrolled int;
  v_skip     boolean := false;
begin
  begin
    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'proof-278-skip: no enabled credentialed track';
    end if;

    insert into auth.users (id) values (v_partner), (v_a), (v_b), (v_co), (v_invited), (v_stranger);
    insert into public.profiles (id, full_name) values
      (v_partner, '278 probe - partner'), (v_a, '278 probe - learner A'),
      (v_b, '278 probe - learner B'), (v_co, '278 probe - co-mentor'),
      (v_invited, '278 probe - invited'), (v_stranger, '278 probe - stranger')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_partner, 'mentor', 'active'), (v_co, 'mentor', 'active'), (v_invited, 'mentor', 'active'),
      (v_a, 'learner', 'active'), (v_b, 'learner', 'active'), (v_stranger, 'learner', 'active')
      on conflict (user_id, role) do update set status = excluded.status;
    insert into public.mentor_profiles (user_id, verified_title) values (v_partner, '278 probe qualifier')
      on conflict (user_id) do nothing;
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class)
      values (v_partner, v_track, '278 probe qualifier', 'document');
    insert into public.sessions
      (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at, duration_minutes,
       timezone, floor_learners, capacity, status)
    values (v_partner, '278 probe class', v_track, 0, 'video', 'en', now() + interval '11 days', 60,
       'Asia/Kolkata', 3, 10, 'scheduled')
    returning id into v_session;
    insert into public.session_participants (session_id, user_id, seat_status, attended) values
      (v_session, v_a, 'confirmed', false), (v_session, v_b, 'confirmed', true);
    insert into public.session_co_mentors (session_id, mentor_id, share_bps, accepted_at) values
      (v_session, v_co, 3000, now()), (v_session, v_invited, 2000, null);

    begin
      grant select on public.session_participants to authenticated;
    exception when insufficient_privilege then
      null;
    end;

    v_stage := 'act';

    begin
      set local role authenticated;
    exception when insufficient_privilege then
      v_skip := true;
    end;

    if not v_skip then
      -- Learner A: their own row, and nothing of B's.
      perform set_config('request.jwt.claim.sub', v_a::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
      select count(*) into v_n from public.session_participants where session_id = v_session;
      if v_n <> 1 then
        raise exception '278: learner A read % row(s) of their class, expected only their own', v_n;
      end if;
      select count(*) into v_n from public.session_participants where session_id = v_session and user_id = v_b;
      if v_n <> 0 then
        raise exception '278: learner A can still read learner B''s seat';
      end if;
      -- ...while the count every learner is shown is untouched (191's projection).
      select c.enrolled into v_enrolled from public.session_seat_counts(array[v_session]) c;
      if v_enrolled is distinct from 2 then
        raise exception '278: a learner''s seat count reads %, expected 2', v_enrolled;
      end if;

      -- The partner and the accepted co-mentor read the roster.
      perform set_config('request.jwt.claim.sub', v_partner::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_partner, 'role', 'authenticated')::text, true);
      select count(*) into v_n from public.session_participants where session_id = v_session;
      if v_n <> 2 then
        raise exception '278: the partner read % roster row(s), expected 2', v_n;
      end if;
      perform set_config('request.jwt.claim.sub', v_co::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_co, 'role', 'authenticated')::text, true);
      select count(*) into v_n from public.session_participants where session_id = v_session;
      if v_n <> 2 then
        raise exception '278: the accepted co-mentor read % roster row(s), expected 2', v_n;
      end if;

      -- An invitation is not acceptance, and a stranger is nobody.
      perform set_config('request.jwt.claim.sub', v_invited::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_invited, 'role', 'authenticated')::text, true);
      select count(*) into v_n from public.session_participants where session_id = v_session;
      if v_n <> 0 then
        raise exception '278: a co-mentor who never accepted read % roster row(s)', v_n;
      end if;
      perform set_config('request.jwt.claim.sub', v_stranger::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_stranger, 'role', 'authenticated')::text, true);
      select count(*) into v_n from public.session_participants where session_id = v_session;
      if v_n <> 0 then
        raise exception '278: a stranger read % roster row(s)', v_n;
      end if;

      reset role;
    end if;

    raise exception 'proof-278-rollback';
  exception when others then
    if sqlerrm = 'proof-278-rollback' then
      if v_skip then
        raise notice '278: SKIPPED the client-role reads (cannot SET ROLE authenticated here) - pglite/sessionParticipantsPrivacy278.test.ts covers them';
      else
        raise notice '278: learner own-row, partner and accepted co-mentor roster, invited/stranger nothing, and the seat count all ran and were rolled back';
      end if;
    elsif sqlerrm like 'proof-278-skip%' then
      raise notice '278: probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '278: probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '278:%' then
      raise;
    else
      raise exception '278: the roster read is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

do $$
begin
  if exists (select 1 from public.sessions where title = '278 probe class')
     or exists (select 1 from public.profiles where full_name like '278 probe%') then
    raise exception '278: the probe did not roll back';
  end if;
  -- The helper must be a definer, or it would itself be subject to the RLS of
  -- the tables it reads, and could recurse through `sessions`' policies.
  if not exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
                  and proname = 'may_read_session_roster' and prosecdef) then
    raise exception '278: may_read_session_roster is not SECURITY DEFINER';
  end if;
  -- The old grant must be gone: no select policy on this table may still
  -- consult is_session_party.
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'session_participants'
              and cmd = 'SELECT' and qual ilike '%is_session_party%') then
    raise exception '278: a select policy on session_participants still grants every classmate';
  end if;
end $$;
