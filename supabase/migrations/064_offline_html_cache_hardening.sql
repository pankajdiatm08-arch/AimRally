-- ═══════════════════════════════════════════════════════════════════════
-- 064 — OFFLINE HTML CACHE HARDENING
--
-- Runtime service-worker code no longer caches any server-rendered HTML,
-- including `/`: the shared layout may contain signed-in navigation. Only
-- static public assets and an identity-free offline fallback are cached.
-- This migration aligns the operator-facing flag description with that rule.
-- ═══════════════════════════════════════════════════════════════════════

update public.feature_flags
   set description = 'Cache only public static shell assets plus explicitly downloaded encrypted learning resources. Never caches server-rendered HTML, payment, support, live-room or private recording responses.',
       updated_at = now()
 where key = 'enableOfflineLearning';
