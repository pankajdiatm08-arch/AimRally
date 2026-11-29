-- ═══════════════════════════════════════════════════════════════════════
--  050 — FEATURE METADATA ALIGNMENT
--
--  The support assistant is now gated in both of its call sites. Migration
--  044 predates that wiring and marked the flag disconnected, while the
--  mock seed marked it connected. A real Postgres deployment would
--  therefore disable a working switch. Forward-only correction.
-- ═══════════════════════════════════════════════════════════════════════

update public.feature_flags
   set is_connected = true,
       updated_at = now()
 where key = 'enableSupportBot';
