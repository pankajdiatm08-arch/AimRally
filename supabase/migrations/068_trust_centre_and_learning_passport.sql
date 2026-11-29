-- ═══════════════════════════════════════════════════════════════════════
--  068 — TRUST CENTRE + PRIVATE LEARNING PASSPORT
--
--  Both features are read-only projections over rules and facts already
--  owned by MentorPool. No loyalty currency, public social score or new
--  financial liability is created.
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags(
  key,enabled,description,label,category,risk_level,lifecycle,
  learner_enabled,mentor_enabled,anonymous_enabled,is_guardrail,is_connected
) values
  ('enableTrustCentre',true,
   'Public, plain-language explanation of verification, price and refund transparency, payment boundaries, attendance evidence, privacy and advisory confidentiality.',
   'Public trust centre','trust','low','active',null,null,null,true,true),
  ('enableLearningPassport',true,
   'Private learner-owned summary of attended classes, certificates, completed tracks and transparent next steps. It creates no public score or loyalty balance.',
   'Private learning passport','learning','low','active',null,false,false,false,true)
on conflict (key) do update set
  description=excluded.description,label=excluded.label,category=excluded.category,
  risk_level=excluded.risk_level,lifecycle=excluded.lifecycle,
  is_guardrail=excluded.is_guardrail,is_connected=excluded.is_connected;
