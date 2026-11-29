-- ═══════════════════════════════════════════════════════════════════════
-- 252 · "WHAT ARE YOU PREPARING FOR?" — ASKED ONLY WHEN NOTHING IS KNOWN
-- ═══════════════════════════════════════════════════════════════════════
--
-- The owner's wireframe (9 Oct 2026): a signed-out visitor on the landing
-- page is shown one INLINE question, as tappable choices built from the
-- ENABLED tracks, only when there is no other clue. Never a pop-up, modal,
-- carousel or timer (search-ranking penalty for interstitials, WCAG 2.2.1).
-- A tap reorders the page and is remembered in a first-party cookie (a field
-- name, not personal data); a signed-out visit to a shared class or pool
-- link is remembered as a WEAKER clue that a tap always overrides.
--
-- This migration is the switch only: the behaviour is application code
-- (`src/lib/landing/fieldChoice.ts`, `src/components/landing/FieldChoice.tsx`).
--
-- ⚠️  SHIPS OFF THE WAY THIS SCHEMA REQUIRES: `rollout = 'none'`. `enabled`
--     is derived by `sync_flag_rollout` (125) and writing it is discarded —
--     177 shipped a flag ON by writing `enabled = false` with `rollout = 'all'`.
-- ⚠️  AUDIENCES: signed-in learners and partners are an explicit FALSE (a
--     signed-in learner's field comes from their profile, so the question
--     would be asked of someone who already answered). The anonymous
--     audience is NULL, so the one switch in /admin/flags reaches exactly
--     the visitors this is for.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableLandingFieldChoice',
  'Ask visitors what they are preparing for',
  'On the landing page, a signed-out visitor with no other clue sees one inline question ("What are you preparing for?") as tappable choices built from the enabled tracks. A tap reorders the page and is remembered in a first-party cookie; a visit to a shared class or pool link is a weaker clue a tap overrides. Never a pop-up or timer. Signed-in people never see it.',
  'growth', 'low', 'beta',
  'none', false, false, null,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  is_connected = excluded.is_connected;

-- Proof, inside the migration: the switch exists, is OFF, and cannot reach a
-- signed-in person even once its master is switched on.
do $$
declare f record;
begin
  select * into f from public.feature_flags where key = 'enableLandingFieldChoice';
  if f is null then raise exception '252: enableLandingFieldChoice was not created'; end if;
  if f.rollout <> 'none' then raise exception '252: shipped with rollout %, not none', f.rollout; end if;
  if f.enabled then raise exception '252: enabled is true — sync_flag_rollout should have derived false'; end if;
  if f.learner_enabled is distinct from false or f.mentor_enabled is distinct from false then
    raise exception '252: a signed-in audience is not an explicit false';
  end if;
  if f.anonymous_enabled is not null then raise exception '252: the anonymous audience must inherit (null)'; end if;
end $$;
