-- ═══════════════════════════════════════════════════════════════════════
-- 087 — LIVE PROVIDER PARTICIPANT MAPPING: SERVER-ONLY BOUNDARY
--
-- The provider participant id is an integration credential locator. A
-- browser must not be able to replace it with an arbitrary provider id and
-- cause the trusted server to refresh somebody else's media token.
--
-- The live route validates the signed-in participant/host and uses the
-- service-role store for this one mapping. No participant token is stored.
-- ═══════════════════════════════════════════════════════════════════════

drop policy if exists live_provider_participants_self_read
  on public.live_provider_participants;
drop policy if exists live_provider_participants_self_insert
  on public.live_provider_participants;
drop policy if exists live_provider_participants_self_update
  on public.live_provider_participants;

-- Explicit default-deny policy keeps structural policy audits honest while
-- the service role continues to bypass RLS for the validated server route.
create policy live_provider_participants_service_only
on public.live_provider_participants for all
using (false)
with check (false);

comment on table public.live_provider_participants is
  'Server-owned RealtimeKit participant mapping. Direct authenticated access is denied; no participant token is persisted.';
