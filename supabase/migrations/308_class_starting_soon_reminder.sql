-- 308 - A "CLASS IS STARTING" REMINDER, SHORTLY BEFORE THE START
--
-- The sweep already sends 24-hour and 1-hour reminders. This adds a third,
-- sent inside the last 15 minutes, to the enrolled learners and the tutor,
-- with a link into the authenticated class gateway (never a provider URL).
--
-- 15 minutes is the scheduler's tick (.github/workflows/cron.yml), so the
-- window is as wide as one tick and every class is reached once. The message
-- states the actual minutes left at send time rather than a fixed figure.
--
-- Ships OFF: each WhatsApp message is a paid utility message, so a third
-- reminder per learner per class is a cost the owner switches on.

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableClassStartingSoonReminder',
  'Class starting soon reminder',
  'Send enrolled learners and the tutor a reminder in the last 15 minutes before a class starts, with a link that opens the class page. Each message on WhatsApp is a paid utility message.',
  'delivery', 'low', 'beta',
  'none', null, null, false,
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
  select * into f from public.feature_flags where key = 'enableClassStartingSoonReminder';
  if not found then
    raise exception '308: enableClassStartingSoonReminder was not created';
  end if;
  if f.rollout <> 'none' or f.enabled is not false then
    raise exception '308: enableClassStartingSoonReminder must ship off (rollout=%, enabled=%)', f.rollout, f.enabled;
  end if;
end $$;
