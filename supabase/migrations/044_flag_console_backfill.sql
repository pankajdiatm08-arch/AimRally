-- ═══════════════════════════════════════════════════════════════════════
--  044 — EVERY FLAG GETS A LABEL, AND "NOT CONNECTED" BECOMES DATA
--
--  034 added `label`/`category`/`risk_level`/`lifecycle`/`is_guardrail` as
--  columns, but only ever set them on flags declared FROM 034 ONWARD. The
--  37 flags declared in migrations 003–032 kept a null label, and the
--  admin console falls back to the raw key when that happens
--  (`config.ts`: `label: r.label ?? r.key`) — which is exactly the
--  `enableCoTeaching`-as-a-heading finding an external review just raised.
--  This backfills every one of them from its existing `description`.
--
--  ⚠️  `enableVolumeTiers` HAS BEEN WRONG SINCE MIGRATION 031. Migration 003
--      inserted it as a speculative placeholder ("Group-size price tiers").
--      Migration 031 built the real feature and tried to correct the
--      description — but with `on conflict (key) do nothing`, against a
--      database that already has the 003 row that INSERT is a silent
--      no-op. Real Postgres has never seen 031's description. Corrected
--      here, alongside everything else, rather than as its own migration.
--
--  ⚠️  "NOT CONNECTED" IS NOW A COLUMN, NOT A PARAGRAPH IN STATUS.md. Seven
--      flags were already known to gate nothing (STATUS.md §12). Checking
--      every OTHER pre-034 flag against actual `isEnabled()` call sites
--      found five more nobody had written down: `enableMentorDiscounts`,
--      `enableConsumerAuctions`, `enableProviderCoOps`, `enable360Sessions`
--      and `enableReferralRewards` (superseded by `enableReferrals`, 028 —
--      a different flag, actually wired, that a name this similar could
--      easily be confused for). `is_connected = false` is read by the
--      admin console to show "Not connected" instead of a switch that
--      quietly does nothing when flipped.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.feature_flags
  add column is_connected boolean not null default true;

comment on column public.feature_flags.is_connected is
  'False means no code path reads this flag — flipping it changes nothing observable. Set by hand when a flag is declared ahead of, or after, the feature that would read it.';

-- ── 003 — the original speculative batch ────────────────────────────────
update public.feature_flags set
  label = 'Learner-requested mentor role', category = 'trust', risk_level = 'low', lifecycle = 'active'
  where key = 'enableMentorRoleSelfRequest';
update public.feature_flags set
  label = 'Free sessions', category = 'money', risk_level = 'low', lifecycle = 'active'
  where key = 'enableFreeSessions';
update public.feature_flags set
  label = 'Peer invites and pooling', category = 'growth', risk_level = 'low', lifecycle = 'active'
  where key = 'enableConsumerPooling';
update public.feature_flags set
  label = 'Learner demand campaigns', category = 'growth', risk_level = 'low', lifecycle = 'active'
  where key = 'enableStudentCampaigns';
update public.feature_flags set
  label = 'Mentor-applied discounts', category = 'money', risk_level = 'medium', lifecycle = 'planned',
  is_connected = false
  where key = 'enableMentorDiscounts';
update public.feature_flags set
  label = 'Published price ladder', category = 'money', risk_level = 'high', lifecycle = 'active',
  description = 'Published price ladder, ratcheting down only, with the difference credited back to earlier payers.'
  where key = 'enableVolumeTiers';
update public.feature_flags set
  label = 'Learner-initiated auctions', category = 'money', risk_level = 'medium', lifecycle = 'planned',
  is_connected = false
  where key = 'enableConsumerAuctions';
update public.feature_flags set
  label = 'Collaborative mentor co-ops', category = 'growth', risk_level = 'medium', lifecycle = 'planned',
  is_connected = false
  where key = 'enableProviderCoOps';
update public.feature_flags set
  label = '360-degree immersive video', category = 'delivery', risk_level = 'low', lifecycle = 'planned',
  is_connected = false
  where key = 'enable360Sessions';
update public.feature_flags set
  label = 'Referral discount codes', category = 'growth', risk_level = 'medium', lifecycle = 'planned',
  is_connected = false,
  description = 'Referral discount codes. Superseded by enableReferrals (028) — a different, actually-wired flag this name is easy to mistake it for.'
  where key = 'enableReferralRewards';

-- ── 019 payments, 020 disputes, 021 tax ──────────────────────────────────
update public.feature_flags set
  label = 'Payments master switch', category = 'money', risk_level = 'high', lifecycle = 'active'
  where key = 'enablePayments';
update public.feature_flags set
  label = 'Hold funds in escrow', category = 'money', risk_level = 'high', lifecycle = 'active'
  where key = 'enableEscrow';
update public.feature_flags set
  label = 'Release mentor payouts', category = 'money', risk_level = 'high', lifecycle = 'active'
  where key = 'enablePayouts';
update public.feature_flags set
  label = 'Invoices and credit notes', category = 'money', risk_level = 'medium', lifecycle = 'active'
  where key = 'enableInvoices';
update public.feature_flags set
  label = 'Learner-initiated refunds', category = 'money', risk_level = 'high', lifecycle = 'active'
  where key = 'enableRefunds';
update public.feature_flags set
  label = 'Milestone disputes', category = 'trust', risk_level = 'high', lifecycle = 'active'
  where key = 'enableDisputes';
update public.feature_flags set
  label = 'Chargeback processing', category = 'money', risk_level = 'high', lifecycle = 'active'
  where key = 'enableChargebacks';
update public.feature_flags set
  label = 'GST and TDS on invoices', category = 'money', risk_level = 'high', lifecycle = 'beta'
  where key = 'enableTaxOnInvoices';
update public.feature_flags set
  label = 'Daily ledger reconciliation', category = 'operations', risk_level = 'medium', lifecycle = 'beta'
  where key = 'enableReconciliation';

-- ── 022–027 ───────────────────────────────────────────────────────────────
update public.feature_flags set
  label = 'Mentor-selected refund tiers', category = 'money', risk_level = 'medium', lifecycle = 'active'
  where key = 'enableRefundPolicies';
update public.feature_flags set
  label = 'Pay for someone else''s seat', category = 'money', risk_level = 'medium', lifecycle = 'active'
  where key = 'enableThirdPartyPayment';
update public.feature_flags set
  label = 'Phone-based account recovery', category = 'trust', risk_level = 'medium', lifecycle = 'active'
  where key = 'enableAccountRecovery';
update public.feature_flags set
  label = 'Follow a mentor', category = 'growth', risk_level = 'low', lifecycle = 'active'
  where key = 'enableMentorFollows';
update public.feature_flags set
  label = 'Free-text topics', category = 'growth', risk_level = 'low', lifecycle = 'active'
  where key = 'enableTopics';
update public.feature_flags set
  label = 'Automatic non-delivery refunds', category = 'money', risk_level = 'low', lifecycle = 'active'
  where key = 'enableAutoRefunds';

-- ── 028 Phase D, 029 live delivery ───────────────────────────────────────
update public.feature_flags set
  label = 'Pre-class questions', category = 'delivery', risk_level = 'low', lifecycle = 'active'
  where key = 'enableSessionQuestions';
update public.feature_flags set
  label = 'Faceted session search', category = 'growth', risk_level = 'low', lifecycle = 'active'
  where key = 'enableDeepSearch';
update public.feature_flags set
  label = 'Attendance certificates', category = 'trust', risk_level = 'medium', lifecycle = 'planned'
  where key = 'enableCertificates';
update public.feature_flags set
  label = 'Referral rewards', category = 'growth', risk_level = 'medium', lifecycle = 'planned'
  where key = 'enableReferrals';
update public.feature_flags set
  label = 'Session recordings', category = 'delivery', risk_level = 'medium', lifecycle = 'beta'
  where key = 'enableRecordings';
update public.feature_flags set
  label = 'In-product live room', category = 'delivery', risk_level = 'low', lifecycle = 'active'
  where key = 'enableLiveSessions';
update public.feature_flags set
  label = 'Live class chat', category = 'delivery', risk_level = 'low', lifecycle = 'active'
  where key = 'enableSessionChat';
update public.feature_flags set
  label = 'Live pace signal', category = 'delivery', risk_level = 'low', lifecycle = 'active'
  where key = 'enableLivePulse';
update public.feature_flags set
  label = 'Pay per chapter', category = 'money', risk_level = 'high', lifecycle = 'planned'
  where key = 'enableChapterPurchase';

-- ── 030 Phase G, 031 tiers/co-teaching, 032 Phase I, 037 cohorts ─────────
update public.feature_flags set
  label = 'Review moderation', category = 'trust', risk_level = 'low', lifecycle = 'active'
  where key = 'enableReviewModeration';
update public.feature_flags set
  label = 'Concurrent-class limits', category = 'trust', risk_level = 'low', lifecycle = 'active'
  where key = 'enableCommitmentLimits';
update public.feature_flags set
  label = 'Mentor withdrawal before delivery', category = 'trust', risk_level = 'medium', lifecycle = 'active'
  where key = 'enableMentorWithdrawal';
update public.feature_flags set
  label = 'Identity fraud flags', category = 'trust', risk_level = 'low', lifecycle = 'active'
  where key = 'enableIdentityFlags';
update public.feature_flags set
  label = 'Allow co-mentors on a class', category = 'delivery', risk_level = 'medium', lifecycle = 'active'
  where key = 'enableCoTeaching';
update public.feature_flags set
  label = 'Topic moderation', category = 'trust', risk_level = 'low', lifecycle = 'active'
  where key = 'enableTopicModeration';
update public.feature_flags set
  label = 'Follow a topic', category = 'growth', risk_level = 'low', lifecycle = 'active'
  where key = 'enableTopicFollows';
update public.feature_flags set
  label = 'Recurring class series', category = 'delivery', risk_level = 'medium', lifecycle = 'planned'
  where key = 'enableSeries';
update public.feature_flags set
  label = 'Institutions and cohorts', category = 'growth', risk_level = 'low', lifecycle = 'active'
  where key = 'enableCohorts';

-- ── Already labelled (034+), but never read by any code path ────────────
-- STATUS.md §12 already named these seven; is_connected now says so where
-- an admin is actually looking, not just in a doc most of them won't read.
--
-- ⚠️  `enableLowerEnvTestLab` IS DELIBERATELY ABSENT FROM THIS LIST. It
--     was the eighth when this migration was first written — the Test Lab
--     page did not exist yet. It does now (`/admin/test-lab`, same
--     session), and reads this exact flag. Left out here rather than
--     added-then-removed, so this migration's history does not carry a
--     correction of itself.
update public.feature_flags set is_connected = false
 where key in (
   'enableSupportBot', 'enableOfflineVisitRequests', 'enableMentorReplacementRequests',
   'enableLearnerSeatTransferRequests', 'enableRescheduling', 'enableRefundTermsAtCreation'
 );

-- ── Re-run 039's own test against every flag declared since ─────────────
-- 039 unpinned any per-audience value that merely equalled its master,
-- because a value that was never actually pinned is indistinguishable
-- from one that was. Every flag inserted from 034 onward (including this
-- migration's own backfill, which set no audience columns at all and so
-- reads as null already) explicitly set learner/mentor/anonymous to
-- values that, for most of them, simply repeat the master. Re-applying
-- the identical, idempotent test here catches every one of those —
-- current and future — rather than re-deriving the list by hand.
update public.feature_flags
   set learner_enabled = case when learner_enabled = enabled then null else learner_enabled end,
       mentor_enabled = case when mentor_enabled = enabled then null else mentor_enabled end,
       anonymous_enabled = case when anonymous_enabled = enabled then null else anonymous_enabled end;
