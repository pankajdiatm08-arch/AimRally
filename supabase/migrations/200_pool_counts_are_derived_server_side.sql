-- ═══════════════════════════════════════════════════════════════════════
--  200 — A POOL'S SIZE IS A COUNT, NOT A ROW READ
-- ═══════════════════════════════════════════════════════════════════════
--  Reported from a screenshot: the partner demand feed described ONE pool
--  two ways, about 300 pixels apart.
--
--      People looking for what you teach   ->  "2 learners gathering"
--      Groups waiting for a partner        ->  "0 learners committed · pot ₹0"
--
--  The seed settles it: `BPSC interview panel practice` has two
--  `campaign_members` rows at ₹1,000 each. **The money line is the wrong
--  one.** A partner deciding whether to take the group was shown ₹0 of
--  committed money for a group that had committed ₹2,000.
--
--  ⚠️  THE POLICY IS RIGHT AND WAS NEVER THE PROBLEM. 010's
--      `campaign_members_visible` grants a row to the member, an admin, or a
--      campaign party — and for a pool still looking for a partner
--      `mentor_id` is NULL by definition, so a prospective partner is none
--      of those. They correctly see **zero rows**, and
--      `membersOf(id).length` then reported zero LEARNERS.
--
--      010 even says what should have happened, on line 183:
--
--          -- Counts and pooled value are derived server-side instead.
--
--      The design was correct from the start. The repository never
--      implemented it, and took `.length` of an RLS-filtered read.
--
--  ⚠️  AND MIGRATION 140 ALREADY FIXED THIS. Its own comment, line 119:
--
--          -- Public aggregate used by campaign pages and social cards. It
--          -- fixes a subtle RLS problem in the old repository: outsiders
--          -- may read a public campaign but cannot read campaign_members,
--          -- so counting that table directly returned zero.
--
--      Correct diagnosis, correct fix — wired into `summary()` and NOT into
--      `listByStatus()`. So the pool's own page has been right all along
--      ("2 learners ready") while every list of pools has been wrong, and
--      the two have contradicted each other for sixty migrations.
--
--      **A documented trap is not a fixed trap, and neither is a fixed
--      one.** After writing a security-definer aggregate, every caller that
--      counts the same thing has to be moved onto it — `grep` for the
--      table, not for the bug. This is the third time that lesson has cost
--      real time in this project.
--
--  ⚠️  THIS IS THE "RLS GRANTS WHOLE ROWS" PROBLEM. A policy cannot express
--      "you may know HOW MANY but not WHO" — the same reason
--      `get_public_mentor` exists rather than a widened `profiles` policy.
--      Anything needing an aggregate over rows the caller may not read
--      needs a security-definer function that returns THE AGGREGATE AND
--      NOTHING ELSE.
--
--  ⚠️  WHY NOBODY NOTICED FOR SO LONG. The mock driver cannot enforce RLS,
--      so on the documented default driver `membersOf` returns every row and
--      the count is right. The defect exists ONLY on a driver that actually
--      applies the policy — which is every real environment. It also stayed
--      hidden because the wrong value is PLAUSIBLE: "0 learners, pot ₹0"
--      reads as a pool nobody has joined yet.
--
--  ⚠️  AND IT WAS NOT COSMETIC. `summarise()` derives `pooledPaise` AND
--      `viable` from the same count, and `poolStage` derives the CALL TO
--      ACTION from those. Signed out, `/discover` said "0 of 2 learners
--      joined · 2 more people and this opens to partners" about a pool
--      already in `open_to_mentors` — telling a learner to go and recruit
--      two people for a group that had already reached its floor. One
--      wrong number, three wrong statements, on the mechanic this whole
--      product is built around.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * How many learners are in each of these pools, and what they have pooled.
 *
 * ⚠️  RETURNS AGGREGATES ONLY. No user id, no name, no join order — nothing
 *     that would let a stranger reconstruct the member list one query at a
 *     time. That restraint is the whole reason this may be security
 *     definer at all.
 *
 * ⚠️  THE ELIGIBILITY PREDICATE MIRRORS 140's `campaign_summary_secure`, so
 *     a list and a pool page cannot disagree about which pools exist —
 *     which is the class of bug being fixed, not something to reintroduce
 *     one layer down. Same live statuses, same party/admin escape hatch.
 *
 * ⚠️  IT ADDS THE `visibility` CHECK 140 PREDATES. 148/149 introduced the
 *     column after 140 shipped, and a pool an admin hid must not leak its
 *     size either. This is deliberately STRICTER than 140 rather than
 *     matching it: `listByStatus` already filters `visibility = 'public'`
 *     itself, so nothing legitimate is lost, and security definer means
 *     010's policies do not apply inside this body — trusting the caller to
 *     have filtered is how a definer function becomes a hole.
 *
 * ⚠️  UNKNOWN IDS ARE ABSENT, NOT ZERO. Returning `0` for a pool the caller
 *     may not see would be indistinguishable from an empty pool — the exact
 *     ambiguity this migration exists to remove. The caller must be able to
 *     tell "no members" from "not yours to know".
 */
create or replace function public.campaign_learner_counts(p_campaign_ids uuid[])
returns table (campaign_id uuid, learner_count integer, pooled_paise bigint)
language sql stable security definer set search_path = public
as $$
  select c.id,
         count(m.user_id)::integer,
         -- Money stays integer paise (rule 1) and is multiplied in ONE
         -- place. The repository used to do this arithmetic itself, which
         -- is a second place for the pot to be wrong.
         (count(m.user_id) * c.per_learner_paise)::bigint
  from public.campaigns c
  left join public.campaign_members m on m.campaign_id = c.id
  where c.id = any(p_campaign_ids)
    -- Mirrors 140's status gate exactly, so a list and a pool page agree.
    and (
      c.status in ('gathering_learners','open_to_mentors','mentor_accepted')
      or c.originator_id = auth.uid()
      or c.mentor_id = auth.uid()
      or public.is_admin()
    )
    -- Stricter than 140, which predates the column. See the note above.
    and (
      c.visibility = 'public'
      or public.is_campaign_party(c.id)
      or public.is_admin()
    )
  group by c.id, c.per_learner_paise;
$$;

comment on function public.campaign_learner_counts(uuid[]) is
  'Pool size and pooled value, as aggregates only. Exists because RLS grants '
  'whole rows and cannot express "you may know how many but not who" — see 010 line 183.';

revoke all on function public.campaign_learner_counts(uuid[]) from public;
grant execute on function public.campaign_learner_counts(uuid[]) to anon, authenticated;

/*
 * ⚠️  APPLYING THIS PROVES ONLY THAT IT PARSES. Verified by calling it, with
 *     no session — the anonymous shopfront is the caller that was broken —
 *     and asserting the seeded pool's real size rather than merely "it ran".
 */
do $$
declare
  v_count integer;
  v_pot   bigint;
begin
  select lc.learner_count, lc.pooled_paise into v_count, v_pot
  from public.campaign_learner_counts(
    array['22222222-2222-4222-8222-000000000002'::uuid]
  ) lc;

  if v_count is null then
    -- Seed-dependent, so absence is not a failure: a real environment has
    -- no fixtures. Only a WRONG answer fails.
    raise notice '200: seeded pool absent, count assertion skipped';
  elsif v_count <> 2 or v_pot <> 200000 then
    raise exception '200: expected 2 learners and 200000 paise, got % and %', v_count, v_pot;
  end if;
end $$;
