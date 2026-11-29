-- ═══════════════════════════════════════════════════════════════════════
--  167. A partner cannot read their own learners' names.
--
--  Found by the RLS simulation added to the mock driver, on the first page it
--  was pointed at. `sessions.profileOf(userId)` does:
--
--      from("profiles").select("id, full_name").eq("id", userId)
--
--  through the REQUEST-SCOPED client, and `profiles_self_read` is:
--
--      id = auth.uid() or public.is_admin()
--
--  So a partner reading a learner's name gets nothing. On real Postgres every
--  learner on the manage page renders as the fallback "A learner" — the
--  roster, the who-has-confirmed list and the owed-money list all become
--  anonymous, on the one screen whose whole job is telling a partner who is
--  in their class. Ten call sites across six surfaces.
--
--  ⚠️  THIS IS MIGRATION 162 AGAIN, EXACTLY. `profiles_self_read` is not too
--      strict — it is correct, and it is what keeps a stranger from
--      enumerating everybody on the platform. The mistake both times was
--      reading the TABLE and hoping. RLS cannot restrict columns, so widening
--      the policy to let a partner see a learner would expose that learner's
--      email and phone to them as well.
--
--      The answer is the same as 162's: a security-definer projection that
--      returns ONE column, to callers who have a relationship that justifies
--      it.
--
--  ⚠️  IT RETURNS A DISPLAY NAME AND NOTHING ELSE. Not email, not phone, not
--      the timezone. A partner needs to know who is in the room; everything
--      else about that learner is none of their business, and a projection is
--      the only place that distinction can be enforced.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.session_display_names(p_session_id uuid)
returns table (user_id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  with authorised as (
    select
      -- The class's partner, a co-mentor who has accepted, or staff.
      exists (
        select 1 from public.sessions s
         where s.id = p_session_id and s.mentor_id = auth.uid()
      )
      or exists (
        select 1 from public.session_co_mentors cm
         where cm.session_id = p_session_id and cm.mentor_id = auth.uid()
           and cm.accepted_at is not null and cm.declined_at is null
      )
      or public.is_admin() as ok
  )
  select p.id, p.full_name
    from public.session_participants sp
    join public.profiles p on p.id = sp.user_id
   where sp.session_id = p_session_id
     and (select ok from authorised)

  union

  /**
   * The partner's own name, and any co-mentor's.
   *
   * ⚠️  A CO-MENTOR IS NOT NECESSARILY A PARTICIPANT, so the first branch
   *     misses them — and the manage page renders the co-teaching row from
   *     the same lookup. Without this the co-mentor's name is the one blank
   *     left on a screen that is otherwise fixed, which is worse than the
   *     original bug because it looks like a data problem rather than a
   *     permission one.
   */
  select p.id, p.full_name
    from public.profiles p
   where (select ok from authorised)
     and (
       p.id = (select s.mentor_id from public.sessions s where s.id = p_session_id)
       or p.id in (
         select cm.mentor_id from public.session_co_mentors cm
          where cm.session_id = p_session_id and cm.declined_at is null
       )
     );
$$;

comment on function public.session_display_names(uuid) is
  'Display names of everybody on one session, for its partner, an accepted co-mentor, or staff. Security definer BECAUSE profiles_self_read grants a partner nothing about a learner - reading the table directly returns zero rows and the page renders "A learner" for everyone (167). Returns the name only: never email, phone or timezone.';

revoke all on function public.session_display_names(uuid) from public, anon;
grant execute on function public.session_display_names(uuid) to authenticated;

/**
 * The same problem on a cohort roster.
 *
 * `cohort_roster` (037) is already a security-definer projection and returns
 * `full_name` itself, so the roster is fine. Recorded here because it is the
 * reason the cohort page did NOT show up in the impact diff, and the next
 * person will otherwise assume cohorts have the same bug and go looking.
 */
