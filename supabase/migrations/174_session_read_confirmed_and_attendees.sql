-- ═══════════════════════════════════════════════════════════════════════════
--  174 — A `confirmed` session was invisible, and so was your own seat.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- MEASURED over HTTP against real Postgres (PGlite), as an ordinary learner
-- who IS a participant in the sessions concerned:
--
--     0001 confirmed         -> 404      <-- the learner holds a seat
--     0003 completed         -> 200
--     0004 cancelled         -> 404      <-- the learner holds a seat
--     0005 mentor_no_show    -> 404      <-- the learner holds a seat
--     0009 scheduled         -> 200
--
-- Two separate faults, both in `sessions_public_read`.
--
-- ── 1. `confirmed` was never added to the readable statuses ────────────────
--
-- Migration 014 wrote `status in ('scheduled','live','completed')` when those
-- were the only forward states. Migration 015 then EXTENDED the lifecycle
-- with `confirmed`, `mentor_no_show` and `not_held` — widening the CHECK
-- constraint and leaving the policy alone.
--
-- So a session that is actually going ahead — a state strictly more committed
-- than `scheduled` — was readable by nobody but its own partner and an admin.
-- `GET /sessions/<id>` answered 404 to the public, to every learner, and to
-- other partners.
--
-- ⚠️  MIGRATION 148 REWROTE THIS EXACT POLICY AND CARRIED THE BUG FORWARD.
--     It restructured the whole rule around `visibility`, thought carefully
--     about roster gating, and copied `status in
--     ('scheduled','live','completed')` across verbatim. Rewriting a policy
--     is not the same as re-deriving it.
--
-- ── 2. Holding a seat only helped on a `roster` session ────────────────────
--
-- `can_see_roster_session` already means exactly the right thing — its own
-- comment says "already holds a seat, whatever its state: a reserved seat
-- still needs the page it is reserved on" — but 148 reached it only under
-- `visibility = 'roster'`. For a `public` or `unlisted` session it never ran,
-- so an attendee's access was decided purely by status.
--
-- That is why a learner could not open the page of a session they had JOINED
-- once it was cancelled or the partner failed to appear — precisely the two
-- moments they need it, since that page is where the refund and the record of
-- what happened live.
--
-- ── What this does, and what it deliberately does not ──────────────────────
--
-- `confirmed` joins the public catalogue statuses. `cancelled`,
-- `mentor_no_show` and `not_held` do NOT: a cancelled class has no business
-- being browsable, and putting `mentor_no_show` in the catalogue would
-- publish a partner's worst day to strangers — 015's own note is that
-- distinguishing it from `not_held` exists so nobody is branded unfairly.
--
-- Instead, anyone WITH A SEAT can read their session in any status, at any
-- visibility. Participation, not status, is what makes it their business.
--
-- ⚠️  FOUND BY `npm run shoot` — the SCREENSHOT sweep — and not by the 59 UI
--     journeys, which were green throughout. The sweep captures a fixed list
--     of pages, one of which happens to be a `confirmed` session, so it
--     photographed a 404 page. No journey visits a session in that state.
--     Coverage is a function of what you look at.
-- ═══════════════════════════════════════════════════════════════════════════

drop policy if exists sessions_public_read on public.sessions;

create policy sessions_public_read on public.sessions
for select using (
  -- The partner running it, always, in any status. Unchanged from 148.
  mentor_id = auth.uid()
  or public.is_admin()

  /**
   * The public catalogue. `confirmed` added — see above. `public` and
   * `unlisted` are both readable here; the difference between them is
   * enforced by the listing queries, for the reason given at the top of 148.
   */
  or (visibility in ('public','unlisted')
      and status in ('scheduled','confirmed','live','completed'))

  /**
   * ⚠️  NO LONGER GATED ON `visibility = 'roster'`.
   *
   *     This is the second half of the fix. A seat holder, a co-partner or an
   *     active member of an attached cohort can read the session WHATEVER its
   *     visibility and WHATEVER its status — including `cancelled` and
   *     `mentor_no_show`, which the catalogue clause above deliberately
   *     excludes.
   *
   *     Strictly widens 148: every row the old `visibility = 'roster' and
   *     can_see_roster_session(id)` term admitted is still admitted, because
   *     that term is this one with an extra conjunct.
   */
  or public.can_see_roster_session(id)
);

comment on policy sessions_public_read on public.sessions is
  'Catalogue reads for scheduled/confirmed/live/completed public or unlisted '
  'sessions; the owning partner and admins always; and anyone holding a seat, '
  'co-partnering, or in an attached cohort, at any status and visibility '
  '(174).';
