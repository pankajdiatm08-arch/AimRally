-- ═══════════════════════════════════════════════════════════════════════
--  155 — ACCEPTING AN ADVISORY REQUEST CHECKS THE FIELD TOO
-- ═══════════════════════════════════════════════════════════════════════
--  152 stopped a learner NAMING a partner who cannot take career and
--  workplace requests. It did not stop such a partner ACCEPTING one that
--  was left open.
--
--  A request with `visibility = 'verified_partners'` names nobody — it goes
--  to the pool of verified partners, and `accept_advisory_request` checks
--  only `is_verified_mentor`. Verified, but at what: the same omission 152
--  was written to fix, on the other side of the same table. An exam
--  qualifier could pick up "prepare me for my first 30 days as a data
--  analyst" and the database would record them as its adviser.
--
--  ⚠️  THE TRIGGER NOW GUARDS BOTH COLUMNS, WHICH IS WHY IT IS A TRIGGER.
--      Had this been a check inside `create_advisory_request`, closing the
--      second hole would have meant finding and editing a second function.
--      Guarding the TABLE means any future path that writes either column —
--      an admin tool, a backfill, a repair script — is covered without
--      anybody remembering to add the check.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.advisory_request_partner_applicable()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- The learner naming a partner (152).
  perform public.assert_partner_takes_advisory(new.preferred_partner_id);
  -- A partner picking up an open request (155). Same rule, other direction.
  perform public.assert_partner_takes_advisory(new.accepted_by);
  return new;
end; $$;

drop trigger if exists advisory_requests_partner_applicable on public.advisory_requests;
create trigger advisory_requests_partner_applicable
  before insert or update of preferred_partner_id, accepted_by on public.advisory_requests
  for each row execute function public.advisory_request_partner_applicable();
