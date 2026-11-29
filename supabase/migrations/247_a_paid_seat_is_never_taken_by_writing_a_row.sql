-- ═══════════════════════════════════════════════════════════════════════
--  247 — A SEAT ON A PAID CLASS IS NEVER TAKEN BY WRITING A ROW
-- ═══════════════════════════════════════════════════════════════════════
--  Found by the coaching-centre audit (src/lib/db/pglite/coachingCentreBatch
--  .test.ts, GAP 1 and GAP 2), on real Postgres:
--
--    `participants_self_enrol` (014) was `with check (user_id = auth.uid())`
--    and nothing else. Supabase grants INSERT on public tables to
--    `authenticated` by default and no migration revoked it, so any signed-in
--    person could POST, with their own app key, straight to the REST API:
--
--      · a CONFIRMED seat on a PAID class, with no payment order at all —
--        public or roster, measured on both;
--      · a seat in a ROSTER class they are not allowed to see, which then
--        made it visible to them (`can_see_roster_session` admits a seat);
--      · a seat already marked `attended`, which a learner may never set.
--
--    The app never does any of this: `sessions.enrol()` writes `confirmed`
--    only when the price is 0 and `reserved` otherwise, after checking the
--    class is open, ahead, and not the caller's own. The database did not
--    hold the same line, so the app's check was the only one.
--
--  THE RULE NOW LIVES IN THE POLICY, AND IT IS THE APP'S OWN RULE:
--    a row for yourself, on a class you can SEE (the `sessions` read policy
--    applies inside the subquery, so roster visibility is enforced on the
--    write too), that is scheduled or confirmed, still ahead, not yours to
--    teach, not marked attended — and CONFIRMED only when the class is free.
--    A paid seat is `reserved`; only the payment path (definer functions and
--    the gateway webhook) confirms it.
--
--  The same applies to the waitlist: you may queue only for a class you can
--  see, that is open, and that you do not teach.
--
--  Forward-only; each policy is replaced by a strictly narrower one.
-- ═══════════════════════════════════════════════════════════════════════

drop policy if exists participants_self_enrol on public.session_participants;
create policy participants_self_enrol on public.session_participants
  for insert with check (
    user_id = auth.uid()
    and coalesce(attended, false) = false
    and exists (
      select 1 from public.sessions s
       where s.id = session_participants.session_id
         and s.status in ('scheduled', 'confirmed')
         and s.scheduled_at > now()
         and s.mentor_id is distinct from auth.uid()
         and (s.price_paise = 0 or session_participants.seat_status = 'reserved')
    )
  );

comment on policy participants_self_enrol on public.session_participants is
  '247: your own seat, on a class you can see, open and ahead, not your own, not marked attended; CONFIRMED only when the class is free. A paid seat is reserved until the payment path confirms it.';

drop policy if exists waitlist_self_join on public.session_waitlist;
create policy waitlist_self_join on public.session_waitlist
  for insert with check (
    user_id = auth.uid()
    and status = 'waiting'
    and exists (
      select 1 from public.sessions s
       where s.id = session_waitlist.session_id
         and s.status in ('scheduled', 'confirmed')
         and s.mentor_id is distinct from auth.uid()
    )
  );

comment on policy waitlist_self_join on public.session_waitlist is
  '247: queue only for a class you can see, that is open, and that you do not teach.';

-- ── Proof, in the chain ─────────────────────────────────────────────────
do $proof$
declare
  v_check text;
begin
  select pg_get_expr(p.polwithcheck, p.polrelid) into v_check
    from pg_policy p
   where p.polname = 'participants_self_enrol' and p.polrelid = 'public.session_participants'::regclass;
  if v_check is null
     or position('price_paise' in v_check) = 0
     or position('seat_status' in v_check) = 0
     or position('attended' in v_check) = 0 then
    raise exception '247: participants_self_enrol does not carry the paid-seat rule (%)', coalesce(v_check, 'missing');
  end if;

  select pg_get_expr(p.polwithcheck, p.polrelid) into v_check
    from pg_policy p
   where p.polname = 'waitlist_self_join' and p.polrelid = 'public.session_waitlist'::regclass;
  if v_check is null or position('sessions' in v_check) = 0 then
    raise exception '247: waitlist_self_join does not check the class (%)', coalesce(v_check, 'missing');
  end if;

  if (select count(*) from pg_policy p
       where p.polrelid = 'public.session_participants'::regclass and p.polcmd in ('a', '*')) <> 1 then
    raise exception '247: session_participants has an INSERT policy other than participants_self_enrol';
  end if;
end $proof$;
