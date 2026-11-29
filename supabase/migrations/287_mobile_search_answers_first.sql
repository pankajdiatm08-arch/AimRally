-- 287 · MOBILE SEARCH ANSWERS FIRST (THE SWITCH)
--
-- This is a presentation experiment only. With the switch off the search
-- form is exactly as it was. With it on, a learner or signed-out visitor who
-- already entered a search sees the answer before optional filters/actions
-- on a phone. The full controls remain one tap away and desktop is unchanged.
--
-- `rollout = 'none'` is the off state; `enabled` is derived by the existing
-- trigger and must not be written directly. Learners and anonymous visitors
-- inherit the master switch. Partners are explicitly excluded because this
-- acquisition-oriented layout is not part of their work surface.

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableMobileSearchAnswerFirst',
  'Show mobile search answers first',
  'On phones, after a learner or visitor enters a learning outcome, show matches and the no-match learning-pool path before optional refinements. The query and an explicit Search control stay available; track, instruction medium, free-only and save/share actions remain under Filters & options. Desktop and an empty search stay unchanged.',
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
  select * into f from public.feature_flags where key = 'enableMobileSearchAnswerFirst';
  if not found then raise exception '287: enableMobileSearchAnswerFirst was not created'; end if;
  if f.rollout <> 'none' or f.enabled is not false then
    raise exception '287: enableMobileSearchAnswerFirst must ship off (rollout=%, enabled=%)', f.rollout, f.enabled;
  end if;
  if f.learner_enabled is not null or f.anonymous_enabled is not null or f.mentor_enabled is not false then
    raise exception '287: audience must be learner/anonymous inherit and mentor false (learner=%, mentor=%, anonymous=%)', f.learner_enabled, f.mentor_enabled, f.anonymous_enabled;
  end if;
  if f.category <> 'growth' or f.risk_level <> 'low' or f.lifecycle <> 'beta' or f.is_guardrail is not false or f.is_connected is not true or f.parent_key is not null then
    raise exception '287: flag metadata is not as declared';
  end if;
end $$;
