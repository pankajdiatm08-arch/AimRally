-- ═══════════════════════════════════════════════════════════════════════════
--  191 — Seat counts come from a projection, not from rows you can see.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  EVERY CLASS SHOWED FULL CAPACITY TO EVERY PROSPECTIVE BUYER.
--
--     `summarise()` counts `session_participants` rows returned to the
--     CALLER, and `participants_visible` (014) is:
--
--         user_id = auth.uid() or is_admin() or is_session_party(session_id)
--
--     A learner browsing a class they have not joined is none of those, so
--     they read ZERO rows. Which means, for exactly the person the number
--     exists for:
--
--       · "Seats left" always equals capacity, on every card and every
--         class page — a class with one seat free advertises twelve;
--       · `meets_floor` is always FALSE, so "needs 3 more learners" shows on
--         a pool that filled days ago. The pooling signal is the core
--         mechanic of this product and it was invisible to everybody
--         deciding whether to join;
--       · and `SESSION_FULL` is still enforced server-side, so a learner can
--         read "12 seats left" and be refused at checkout.
--
-- ⚠️  SEARCH AND THE CATALOGUE DISAGREED ABOUT THE SAME CLASS.
--
--     `search_sessions` is security-definer and counts correctly, so search
--     reported 2 enrolled while the catalogue reported 0. Two surfaces, two
--     answers, neither obviously wrong on its own — the same shape as the
--     "11 seats left · will run" defect and the reason `classState` exists.
--
-- ⚠️  RLS GRANTS WHOLE ROWS AND CANNOT AGGREGATE. That is the real lesson,
--     and this codebase has it written down twice already: `get_public_mentor`
--     (012) exists because widening `profiles_self_read` would have exposed
--     email and phone, and 162's cohort projection exists because reusing a
--     learner-scoped read returned nothing to a cohort admin. A COUNT that
--     everybody may know, over rows that only some may read, is a projection.
--     It is never a table read with a filter relaxed.
--
--     Found by driving the real catalogue against pglite. The mock cannot
--     enforce RLS, so on the default driver this looked perfect.
-- ═══════════════════════════════════════════════════════════════════════════

/**
 * How full is each of these classes?
 *
 * Returns one row per requested id. A count is not private: it is on the
 * card, in search results and in the structured data already. What is
 * private is WHO is in the class, and that is not returned here.
 */
create or replace function public.session_seat_counts(p_session_ids uuid[])
returns table (
  session_id uuid,
  enrolled int,
  seats_left int,
  meets_floor boolean
)
language sql stable security definer set search_path = public
as $$
  select
    s.id,
    public.seats_taken(s.id),
    greatest(0, s.capacity - public.seats_taken(s.id)),
    public.seats_taken(s.id) >= s.floor_learners
  from public.sessions s
  where s.id = any(p_session_ids);
$$;

revoke all on function public.session_seat_counts(uuid[]) from public;
-- `anon` too: the catalogue and a class page are both readable signed out,
-- and a seat count that appears only after sign-in is a worse lie than none.
grant execute on function public.session_seat_counts(uuid[]) to anon, authenticated, service_role;

comment on function public.session_seat_counts(uuid[]) is
  'Seat occupancy per class. Security definer because RLS restricts WHO is '
  'in a class to its parties, while HOW FULL it is must be public - a count '
  'over rows only some may read is a projection, never a relaxed policy (191).';
