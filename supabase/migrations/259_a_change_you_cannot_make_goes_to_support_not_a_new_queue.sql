-- ═══════════════════════════════════════════════════════════════════════
-- 259 · A CHANGE YOU CANNOT MAKE GOES TO SUPPORT — NOT TO A NEW ADMIN QUEUE
-- ═══════════════════════════════════════════════════════════════════════
--
-- The owner's question (9 Oct 2026): should a partner or a pool's creator be
-- able to ask for an edit they cannot make themselves, routed to admin — or
-- would that add overhead? Decided: a general edit queue would, and would
-- put staff in the wrong seat (a change that affects people who paid is
-- theirs to accept or be refunded for; locked things are locked for staff
-- too). So this is only a LINK on a class's manage page and a pool's page,
-- for its own partner or creator, to the existing support form pre-filled
-- with which class or pool it is about (`src/lib/support/changeRequest.ts`).
-- No new table, no new queue, no new authority.
--
-- ⚠️  SHIPS OFF: `rollout = 'none'` (125 derives `enabled`).
-- ⚠️  AUDIENCES: learner and partner NULL — a pool's creator is a learner and
--     a class's owner is a partner, and the link is shown only to the owner of
--     the page it sits on; anonymous an explicit FALSE (nobody signed out owns
--     anything).
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableChangeRequestLink',
  'Ask support for a change you cannot make',
  'On a class''s manage page and a learning pool''s page, its own partner or creator sees "Need to change something you can''t edit here?" — a link to the support form pre-filled with which class or pool it is about. Uses the existing support queue; adds no admin queue and no new authority.',
  'growth', 'low', 'beta',
  'none', null, null, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  is_connected = excluded.is_connected;

do $$
declare f record;
begin
  select * into f from public.feature_flags where key = 'enableChangeRequestLink';
  if f is null then raise exception '259: enableChangeRequestLink was not created'; end if;
  if f.rollout <> 'none' then raise exception '259: shipped with rollout %, not none', f.rollout; end if;
  if f.enabled then raise exception '259: enabled is true - sync_flag_rollout should have derived false'; end if;
  if f.learner_enabled is not null or f.mentor_enabled is not null then
    raise exception '259: the owner audiences must inherit (null) - a pool creator is a learner';
  end if;
  if f.anonymous_enabled is distinct from false then raise exception '259: the anonymous audience must be an explicit false'; end if;
end $$;
