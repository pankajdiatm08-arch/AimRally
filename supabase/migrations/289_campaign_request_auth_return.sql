-- 289 · KEEP A REQUESTED LEARNING OUTCOME THROUGH AUTHENTICATION
--
-- A signed-out visitor can reach the pool form with an exact outcome already
-- entered. This presentation-only recovery keeps that known internal path
-- through sign-in, phone sign-up and required username setup. It introduces
-- no new authentication mechanism and no new pool-creation authority.
--
-- It ships off. Visitors and learners inherit a later master rollout; mentors
-- are excluded because this is a learner acquisition path.

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableCampaignRequestAuthReturn',
  'Return to a requested learning outcome after sign-in',
  'Keep a visitor''s prefilled learning-pool request through sign-in, phone account creation and required username setup, then return them to the editable request. Off keeps the current generic authentication handoff.',
  'growth', 'low', 'beta',
  'none', null, false, null,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

do $$
declare f public.feature_flags%rowtype;
begin
  select * into f from public.feature_flags where key = 'enableCampaignRequestAuthReturn';
  if not found then raise exception '289: enableCampaignRequestAuthReturn was not created'; end if;
  if f.rollout <> 'none' or f.enabled is not false then
    raise exception '289: enableCampaignRequestAuthReturn must ship off (rollout=%, enabled=%)', f.rollout, f.enabled;
  end if;
  if f.learner_enabled is not null or f.anonymous_enabled is not null or f.mentor_enabled is not false then
    raise exception '289: audience must be learner/anonymous inherit and mentor false (learner=%, mentor=%, anonymous=%)', f.learner_enabled, f.mentor_enabled, f.anonymous_enabled;
  end if;
  if f.category <> 'growth' or f.risk_level <> 'low' or f.lifecycle <> 'beta' or f.is_guardrail is not false or f.is_connected is not true or f.parent_key is not null then
    raise exception '289: flag metadata is not as declared';
  end if;
end $$;
