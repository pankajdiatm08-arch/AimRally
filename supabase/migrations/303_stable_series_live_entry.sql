-- 303 — A STABLE ENTRY URL FOR THE CLASS HAPPENING IN A SERIES
--
-- One recurring class is many independently scheduled occurrences. A link to
-- the series must therefore resolve only to a normal occurrence live page;
-- it is never a second video-delivery path and never holds a provider URL.
-- The page itself reuses that occurrence's existing sign-in, confirmed-seat
-- and mentor checks.

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableSeriesLiveEntry',
  'Series class entry',
  'Give a recurring class one stable link that opens the class happening now, or the next scheduled class. It routes through the normal sign-in and class-seat checks and never exposes a video-provider link.',
  'delivery', 'low', 'beta',
  'none', null, null, false,
  false, true, 'enableSeries'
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

-- Never overwrite an operator's rollout/audience decision on a replay. On
-- its first application the trigger derives `enabled = false` from `none`.
do $$
declare f public.feature_flags%rowtype;
begin
  select * into f from public.feature_flags where key = 'enableSeriesLiveEntry';
  if not found then
    raise exception '303: enableSeriesLiveEntry was not created';
  end if;
  if f.rollout <> 'none' or f.enabled is not false then
    raise exception '303: enableSeriesLiveEntry must ship off (rollout=%, enabled=%)', f.rollout, f.enabled;
  end if;
  if f.learner_enabled is not null
     or f.mentor_enabled is not null
     or f.anonymous_enabled is not false
     or f.category <> 'delivery'
     or f.risk_level <> 'low'
     or f.lifecycle <> 'beta'
     or f.is_guardrail is not false
     or f.is_connected is not true
     or f.parent_key <> 'enableSeries' then
    raise exception '303: series live entry flag metadata is not as declared';
  end if;
end $$;
