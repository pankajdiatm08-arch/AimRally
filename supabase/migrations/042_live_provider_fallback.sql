-- ═══════════════════════════════════════════════════════════════════════
--  042 — 'daily' JOINS THE LIVE-ROOM PROVIDER LIST
--
--  Widening `live_rooms.provider`'s CHECK to admit a value the application
--  layer can now actually produce (`src/lib/live/index.ts`, LIVE_PROVIDER
--  fallback chain). No other column changes — `room_ref` was already
--  opaque text and needs nothing added for a new provider to use it.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.live_rooms drop constraint if exists live_rooms_provider_check;
alter table public.live_rooms add constraint live_rooms_provider_check
  check (provider in ('mock', 'jitsi', 'hundred_ms', 'daily', 'zoom'));
