-- ═══════════════════════════════════════════════════════════════════════
--  225 — THE SUPPORT EMAIL WEBHOOK WAS "LOCKED DOWN" IN 051 AND NEVER WAS
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  FOUND THE FIRST TIME THESE MIGRATIONS RAN ON A REAL SUPABASE PROJECT
--      (2 Oct 2026), by re-running 206's own measure on the connected QA
--      project: of the 55 security-definer functions `anon` can execute with
--      no auth.uid() / require_scope / is_admin guard in the body, 53 were
--      decided by name in 206. One was not, and it is a volatile WRITE:
--
--          apply_support_email_webhook(p_svix_id, p_event_type,
--              p_provider_message_id, p_event_created_at, p_error, p_metadata)
--
--      (The other, `invite_preview`, is 223's deliberate public read.)
--
--  WHY 051 DID NOT HOLD. 051 ends:
--
--          revoke all on function public.apply_support_email_webhook(...)
--              from public;
--          grant execute on function ... to service_role;
--
--      That reads as "service_role only" and is not. Supabase's default
--      privileges grant EXECUTE on every new function in `public` to `anon`,
--      `authenticated` and `service_role` DIRECTLY, as separate grants — and
--      `revoke ... from public` removes only the PUBLIC pseudo-role's grant.
--      The three explicit ones survive. So a signed-out caller could call
--      the function over PostgREST with nothing but the anon key.
--
--      It was invisible everywhere it was tested: the PGlite harness runs a
--      blanket `grant execute on all functions in schema public to anon,
--      authenticated` AFTER the migrations, so no test there can ever see a
--      revoke succeed or fail. Only a connected project can.
--
--  WHAT IT LETS A STRANGER DO. Apply a fake "delivered" / "bounced" /
--  "complained" event for any provider message id they can name, which moves
--  a support email's status. It has idempotency (svix id) and stale-event
--  guards, but no authentication: those protect against replays of real
--  events, not against a forged one. The Resend route verifies the Svix
--  signature BEFORE calling it — the verification is real, and it is being
--  bypassed by calling the function directly instead of the route.
--
--  WHO LEGITIMATELY CALLS IT: `src/app/api/webhooks/resend/route.ts`, through
--  `serviceStore()` — the service-role client. Checked before writing this.
--  Nothing signed-in ever needs it.
--
--  ── THE GENERAL LESSON, NOT FIXED HERE ─────────────────────────────────
--
--  `revoke ... from public` is NOT enough on Supabase, in any migration. A
--  revoke must NAME `anon` and `authenticated`. 206 learned this and did it
--  correctly for the functions it triaged; the functions created BEFORE 205
--  and never measured kept their default grants. Whether more of them exist
--  among the GUARDED functions is not a hole (the guard denies at run time),
--  but a function whose guard is later removed would silently become one.
--  A durable check for this exists only against a live project — see
--  scripts/qa-anon-surface.mjs.

revoke all on function public.apply_support_email_webhook(
  text, text, text, timestamptz, text, jsonb
) from public, anon, authenticated;

grant execute on function public.apply_support_email_webhook(
  text, text, text, timestamptz, text, jsonb
) to service_role;

-- Asserted IN the migration chain, which runs BEFORE the PGlite harness's
-- blanket re-grant, so this is the one place the revoke can be checked
-- locally. On a real project it checks the same thing against the real ACL.
do $$
declare
  v_sig constant text :=
    'public.apply_support_email_webhook(text,text,text,timestamptz,text,jsonb)';
begin
  if has_function_privilege('anon', v_sig, 'execute') then
    raise exception '225: apply_support_email_webhook is still executable by anon';
  end if;
  if has_function_privilege('authenticated', v_sig, 'execute') then
    raise exception '225: apply_support_email_webhook is still executable by authenticated';
  end if;
  if not has_function_privilege('service_role', v_sig, 'execute') then
    raise exception '225: the webhook route would be locked out - service_role lost EXECUTE';
  end if;
end $$;
