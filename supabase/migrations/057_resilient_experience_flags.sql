-- ═══════════════════════════════════════════════════════════════════════
-- 057 — RESILIENT EXPERIENCE RELEASE CONTROLS
--
-- The UI work is deployable dark: operations can separately stage the
-- responsive landing banner and the live-video reconnect assistant.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
(
  'enableLearningNetworkBanner',true,
  'Responsive landing-page banner explaining learning pools, live classes, career advisory and protected payments without fabricated traction claims.',
  'Learning network landing banner','growth','low','active',null,null,true,false,true
),
(
  'enableLiveReconnect',true,
  'Detect connectivity loss in an external video class and obtain a fresh provider ticket on reconnection without interrupting attendance tracking in the MentorPool tab.',
  'Live video reconnect assistant','delivery','medium','beta',null,null,false,true,true
)
on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
