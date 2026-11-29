-- ═══════════════════════════════════════════════════════════════════════
--  152 — ADVISORY IS OFFERED ONLY WHERE IT APPLIES
-- ═══════════════════════════════════════════════════════════════════════
--  Advisory is a WORKPLACE product. Its own inputs say so: kinds are
--  career_advisory, portfolio_review, mock_interview and
--  onboarding_readiness; its form suggests "prepare for my first 30 days as
--  a data analyst"; its warning is "do not name confidential projects,
--  clients, unreleased products or internal systems".
--
--  ⚠️  IT WAS OFFERED BY EVERY VERIFIED PARTNER, INCLUDING EXAM COACHES.
--
--      `create_advisory_request` checked `is_verified_mentor(partner)` —
--      verified, but never verified AT WHAT. So a BPSC Mains qualifier could
--      be sent an employer-onboarding request and the database accepted it.
--      The learner then waits on something nobody can serve, and the partner
--      is asked a question they have no standing to answer. Neither person
--      did anything wrong; the product offered a thing it could not do.
--
--      The profile page no longer shows the invitation, but a page is not a
--      boundary — the request could still be crafted. This is the half that
--      actually refuses it.
--
--  ⚠️  EXAM INTERVIEW COACHING IS A REAL NEED AND THIS IS NOT IT. A BPSC
--      selection has an interview stage, and one demo partner's own bio
--      reads "interview panel prep". That deserves its own product with its
--      own copy and no employer-confidentiality boundary. Widening THIS
--      feature to cover it would put "do not name confidential clients" in
--      front of somebody preparing for a state service board.
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Does this partner hold any credential in a field where career and
 * workplace advisory applies?
 *
 * Categories mirror `ADVISORY_CATEGORIES` in
 * src/lib/advisory/applicability.ts. Two copies of a list is one too many,
 * but the alternative is a round trip from a security-definer function into
 * application code, so they are kept side by side and both name the other.
 *
 * Checks EVERY credential, not the primary one: somebody who qualified in
 * an exam first and a technology track later can advise on the second.
 * Revoked credentials do not count (145).
 */
create or replace function public.partner_takes_advisory(p_partner_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.mentor_credentials mc
      join public.verticals v on v.key = mc.domain
     where mc.user_id = p_partner_id
       and mc.revoked_at is null
       and v.category in ('tech','vocational','research')
  ) or exists (
    -- Fallback for a partner whose domain sits on their profile rather than
    -- in the credentials table — the pre-026 shape, still present in data.
    select 1
      from public.mentor_profiles mp
      join public.verticals v on v.key = mp.domain
     where mp.user_id = p_partner_id
       and v.category in ('tech','vocational','research')
  );
$$;

revoke all on function public.partner_takes_advisory(uuid) from public, anon;
grant execute on function public.partner_takes_advisory(uuid) to authenticated, service_role;

-- ── The refusal itself ──────────────────────────────────────────────────
--
--  Added to the existing function rather than re-declared: this is a new
--  check in the middle of a validated sequence, and the ordering matters.
--  It sits AFTER the verification check, so a learner aiming at an
--  unverified partner still hears "verification pending" — the more
--  actionable of the two answers.

create or replace function public.assert_partner_takes_advisory(p_partner_id uuid)
returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if p_partner_id is not null and not public.partner_takes_advisory(p_partner_id) then
    raise exception 'ADVISORY_NOT_OFFERED: this partner teaches in a field that does not take career and workplace requests';
  end if;
end; $$;

revoke all on function public.assert_partner_takes_advisory(uuid) from public, anon;
grant execute on function public.assert_partner_takes_advisory(uuid) to authenticated, service_role;

/**
 * ⚠️  `create_advisory_request` IS NOT RE-DECLARED HERE.
 *
 *     It takes fourteen parameters and contains a nine-clause validation
 *     block; transcribing it to insert one line is exactly the drift risk
 *     that scripts/diff-visibility-redeclarations.mjs exists to catch
 *     elsewhere. Instead the check is a BEFORE INSERT trigger on the table,
 *     which cannot be bypassed by any future caller either — including one
 *     that does not go through this function at all.
 */
create or replace function public.advisory_request_partner_applicable()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_partner_takes_advisory(new.preferred_partner_id);
  return new;
end; $$;

drop trigger if exists advisory_requests_partner_applicable on public.advisory_requests;
create trigger advisory_requests_partner_applicable
  before insert or update of preferred_partner_id on public.advisory_requests
  for each row execute function public.advisory_request_partner_applicable();
