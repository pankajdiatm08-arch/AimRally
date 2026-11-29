-- 288 · CARRY A MENTOR APPLICATION INTO VERIFICATION (THE SWITCH)
--
-- An applicant may already have declared a teaching track and service status
-- at /join/mentor. This optional, trust-sensitive presentation change carries
-- those values into the next form without locking them: circumstances can
-- change, but a serving applicant should not silently lose the warning and
-- sanction-letter path because the second form starts from an unrelated default.
--
-- Pending mentor applicants still hold their active learner role, so learner
-- inherits the master, mentor and anonymous audiences are explicitly off.
-- `rollout = 'none'` ships the behaviour off; `enabled` remains trigger-derived.

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableMentorVerificationContextPrefill',
  'Carry mentor application context into verification',
  'Prefill a pending Learning Partner''s verification track and service status from their earlier application. Both remain editable. If they declared they are serving, the conduct warning and sanction-letter field appear immediately. Off preserves the current verification defaults.',
  'trust', 'medium', 'beta',
  'none', null, false, false,
  true, true, null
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
  select * into f from public.feature_flags where key = 'enableMentorVerificationContextPrefill';
  if not found then raise exception '288: enableMentorVerificationContextPrefill was not created'; end if;
  if f.rollout <> 'none' or f.enabled is not false then
    raise exception '288: enableMentorVerificationContextPrefill must ship off (rollout=%, enabled=%)', f.rollout, f.enabled;
  end if;
  if f.learner_enabled is not null or f.mentor_enabled is not false or f.anonymous_enabled is not false then
    raise exception '288: applicant audience must inherit and mentor/anonymous must be off (learner=%, mentor=%, anonymous=%)', f.learner_enabled, f.mentor_enabled, f.anonymous_enabled;
  end if;
  if f.category <> 'trust' or f.risk_level <> 'medium' or f.lifecycle <> 'beta' or f.is_guardrail is not true or f.is_connected is not true or f.parent_key is not null then
    raise exception '288: flag metadata is not as declared';
  end if;
end $$;
