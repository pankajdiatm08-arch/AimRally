-- ═══════════════════════════════════════════════════════════════════════
-- 088 — FEATURE-FLAG TRUTH ALIGNMENT
--
-- A switch is dangerous when operations can toggle it but no runtime action
-- reads it. Historical rows below either became non-optional safety/core
-- rules, or have only schema/RPC foundations and no complete vertical slice.
-- Keep the keys for compatibility and audit history, but disable their admin
-- toggles until there is a real server action boundary behind them.
-- ═══════════════════════════════════════════════════════════════════════

update public.feature_flags set
  description = 'Legacy presentation switch. When payments are enabled, aggregator-held order states and mandatory non-delivery protection are enforced as money invariants rather than an optional toggle.',
  lifecycle = 'superseded',
  is_guardrail = true,
  is_connected = false
where key = 'enableEscrow';

update public.feature_flags set
  description = 'Open topics are a core expression model, not an optional release switch. Dormant verticals remain separately flag-gated.',
  lifecycle = 'core',
  is_guardrail = true,
  is_connected = false
where key = 'enableTopics';

update public.feature_flags set
  description = 'Automatic full refund after non-delivery is a mandatory learner-protection invariant and cannot be disabled by a release switch.',
  lifecycle = 'core',
  is_guardrail = true,
  is_connected = false
where key = 'enableAutoRefunds';

update public.feature_flags set
  description = 'Schedule-conflict and concurrent-commitment checks are safety/trust invariants and cannot be bypassed by a release switch.',
  lifecycle = 'core',
  is_guardrail = true,
  is_connected = false
where key = 'enableCommitmentLimits';

update public.feature_flags set
  description = 'Document-reuse and identity-risk flags are fraud-review guardrails and remain active whenever verification is used.',
  lifecycle = 'core',
  is_guardrail = true,
  is_connected = false
where key = 'enableIdentityFlags';

update public.feature_flags set
  description = 'Topic blocking and merging are safety/quality administration controls, not an audience experiment.',
  lifecycle = 'core',
  is_guardrail = true,
  is_connected = false
where key = 'enableTopicModeration';

update public.feature_flags set
  description = 'The database price-ladder and crediting functions exist, but no complete creator/learner API and UI vertical slice is connected yet.',
  lifecycle = 'planned',
  is_guardrail = true,
  is_connected = false
where key = 'enableVolumeTiers';
