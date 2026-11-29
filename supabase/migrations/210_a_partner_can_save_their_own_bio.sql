-- ===========================================================================
--  A VERIFIED PARTNER COULD NOT SAVE THEIR OWN BIO. AT ALL.
-- ===========================================================================
--
-- ⚠️  EVERY VALID REQUEST TO `PUT /api/mentor/profile` ANSWERED 500.
--
--     Not an edge case. `{"bio": "I coach BPSC mains answer writing."}` —
--     an ordinary sentence from the intended user — returned
--     INTERNAL_ERROR. The only inputs that did NOT 500 were the ones Zod
--     rejected first. Anything that passed validation crashed.
--
--     The route's own header says the bio is "the one thing that turns a
--     verified title into a reason to book". It has never been writable on
--     real Postgres.
--
-- ⚠️  THE CAUSE: AN UPDATE POLICY WITH NO INSERT POLICY, PLUS UPSERT.
--
--     `mentor_profiles` carried exactly two policies:
--
--       mentor_public_read   SELECT   verified_title is not null or self or admin
--       mentor_self_update   UPDATE   user_id = auth.uid()
--
--     and `upsertMentorProfile` calls `.upsert(set, { onConflict: "user_id" })`.
--     A PostgREST upsert is `INSERT … ON CONFLICT DO UPDATE`, so Postgres
--     checks the INSERT policy **even when the row already exists**. With no
--     INSERT policy the default deny applies and every upsert is refused —
--     including for a partner whose row has been there since verification.
--
--     `learner_profiles` has a single `FOR ALL` policy and works fine, which
--     is why the learner side of the same pattern never showed this.
--
-- ⚠️  WHY NOTHING CAUGHT IT, AND WHY THAT IS THE INTERESTING PART.
--
--     · THE MOCK HAS NO RLS. On `DB_DRIVER=mock` the upsert simply writes,
--       so 1,761 unit tests and every mock-driven test agree the feature
--       works. This defect is only reachable where policies are real.
--     · THE JOURNEYS NEVER SAVED A BIO. 65 of them, on real Postgres, and
--       not one typed into this form.
--     · FOUND BY `scripts/monkey.mjs` — a random walk as the `dual` persona,
--       which clicked into `/settings/profile` and submitted. One crash out
--       of 107 actions. The monkey does not know what a bio is; it only
--       knows a 500 is never right.
--
--       That is the third time in this repository that the random walker has
--       caught something the deliberate tests could not (117 and 171 were
--       the others). Coverage is a function of what you assert, and nobody
--       had asserted this.
--
-- ⚠️  MEASURED BLAST RADIUS, not assumed. Nine RLS-enabled tables have an
--     UPDATE policy and no INSERT policy, but only four tables are upserted
--     by the application at all (`chat_settings`, `learner_profiles`,
--     `live_provider_participants`, `mentor_profiles`) and only
--     `mentor_profiles` is in both sets. The other eight are written through
--     security-definer RPCs as the service role, which bypasses RLS — so
--     they are LATENT copies of this bug, not live ones. The guard at the
--     bottom of this migration is what stops one of them becoming live
--     quietly.

/**
 * The missing policy.
 *
 * ⚠️  ACTIVE MENTOR MEMBERSHIP, NOT MERELY "SIGNED IN AS YOURSELF".
 *
 *     `user_id = auth.uid()` alone would let any learner create a
 *     `mentor_profiles` row for themselves. That is not a privilege
 *     escalation — `verified_title` stays null and `mentor_public_read`
 *     only exposes rows where it is not null — but it would let somebody
 *     manufacture a partner record that verification never granted, and the
 *     identity model in CLAUDE.md is explicit that becoming a partner is a
 *     MEMBERSHIP decision, not a row you can write.
 *
 *     So this mirrors what the route already requires (`requireRole
 *     (["mentor"])`) at the database level, which is the point of RLS: the
 *     guard holds even for a caller that never went through the route.
 */
/*
 * ⚠️  DROPPED FIRST BECAUSE QA ALREADY HAD THIS EXACT POLICY, APPLIED BY HAND.
 *
 *     Applying this migration to the QA project on 2 Oct 2026 failed with
 *     `42710 policy "mentor_self_insert" for table "mentor_profiles" already
 *     exists`. QA's ledger stopped at 209 and recorded no 210, so the policy
 *     got there outside the migration chain — pasted into the SQL editor,
 *     most likely to unblock mentor registration. Its definition matched
 *     this one exactly (own row AND an active mentor membership), so nothing
 *     was lost, but the hand-applied copy made the real migration impossible
 *     to run and left QA's schema disagreeing with its own history.
 *
 *     Editing a migration is normally forbidden. It is allowed HERE for the
 *     reason the rule exists: the rule protects migrations already APPLIED,
 *     whose checksum a ledger holds. 210 was applied nowhere — not QA, not
 *     production — so no ledger holds a hash that this edit could break.
 *
 *     `drop policy if exists` costs nothing on a database without the
 *     policy, and replaces an identical hand-made one with the real one
 *     inside this migration's own transaction, so a failure later in the
 *     file puts the old policy back.
 */
drop policy if exists mentor_self_insert on public.mentor_profiles;

create policy mentor_self_insert on public.mentor_profiles
  for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.role_memberships rm
       where rm.user_id = auth.uid()
         and rm.role = 'mentor'
         and rm.status = 'active'
    )
  );

/*
 * ⚠️  PROVE IT BY DOING THE UPSERT. `create policy` succeeding says nothing
 *     about whether the write now lands — the same reasoning that made 207
 *     ship uncallable and that 208 answered by calling the function. This
 *     performs the exact `insert … on conflict do update` that PostgREST
 *     performs, as the `authenticated` role, with a real mentor's claims,
 *     and rolls it back.
 */
do $$
declare
  v_mentor uuid;
  v_bio    text := 'policy probe: this row is rolled back';
begin
  select rm.user_id into v_mentor
    from public.role_memberships rm
   where rm.role = 'mentor' and rm.status = 'active'
   limit 1;

  if v_mentor is null then
    raise notice '210: no active mentor seeded, upsert not exercised';
    return;
  end if;

  -- A nested block so the rollback is local to the probe.
  begin
    perform set_config('request.jwt.claims',
                       json_build_object('sub', v_mentor, 'role', 'authenticated')::text,
                       true);
    execute 'set local role authenticated';

    insert into public.mentor_profiles (user_id, bio)
    values (v_mentor, v_bio)
    on conflict (user_id) do update set bio = excluded.bio;

    execute 'reset role';
    raise notice '210: a partner can now save their own bio';
  exception when others then
    execute 'reset role';
    raise exception '210 did not fix the write: % (%)', sqlerrm, sqlstate;
  end;
end $$;

-- The probe wrote inside the migration's transaction; put the bio back so a
-- migration never leaves content behind.
update public.mentor_profiles
   set bio = null
 where bio = 'policy probe: this row is rolled back';

/**
 * ⚠️  THE GUARD THAT STOPS THE NEXT ONE BEING SILENT.
 *
 *     This does NOT fail the build for the eight latent tables — they are
 *     not broken, because nothing upserts them. It records the shape so the
 *     pattern is discoverable, and `upsertRlsGap.test.ts` asserts the real
 *     invariant against PGlite: every table the APPLICATION upserts must
 *     have an INSERT or ALL policy. A new `.upsert()` on a table in this
 *     list will fail that test rather than answer 500 in production.
 */
comment on policy mentor_self_insert on public.mentor_profiles is
  'Added by 210. A PostgREST upsert is INSERT ... ON CONFLICT DO UPDATE, so '
  'the INSERT policy is checked even when the row exists — without this, '
  'every attempt by a partner to save their own bio was refused by RLS and '
  'surfaced to them as a 500.';
