-- ═══════════════════════════════════════════════════════════════════════
--  196 — THE WIDER-NETWORK SEARCH RESOLVERS, DECLARED AND SWITCHED OFF
-- ═══════════════════════════════════════════════════════════════════════
--
--  Search is meant to resolve an arbitrary human need against LearnRelay
--  first and, where permitted, against public evidence on the wider
--  internet. A person found that way stays an EXTERNAL PUBLIC RESULT until
--  they choose to claim it.
--
--  These three flags declare that architecture so it can be built behind a
--  switch and reasoned about now. Nothing is implemented yet.
--
--  ⚠️  `is_connected = false` ON ALL THREE, AND THAT IS THE POINT.
--
--      `verify:flags` FAILS THE BUILD when a flag claims a runtime reader
--      it does not have. Declaring these as connected would put three
--      switches in the operator console that do nothing — the same lie as
--      `enableInternationalPayments` in 177. They flip to connected in the
--      change that gives each one a reader.
--
--  ⚠️  THREE FLAGS, NOT ONE, BECAUSE DISCOVERY AND CONTACT ARE DIFFERENT
--      PERMISSIONS.
--
--      Finding that a person exists is a search result. Messaging them is
--      an outbound action against somebody who never asked to hear from
--      us. Collapsing those into one boolean is precisely how a discovery
--      feature becomes a cold-outreach system by a single toggle, and it
--      is the failure the design review flagged. `enableDeepFind` can be
--      on with `enableExternalResultInvites` off — discovery with no
--      solicitation — and that is expected to be the normal state.
--
--  ⚠️  WHAT MAY NEVER BE PERSISTED ABOUT A NON-MEMBER. Recorded here
--      because a migration outlives a design document:
--
--        · personal contact details gathered from unrelated sources
--        · inferred sensitive attributes (health, politics, religion,
--          caste, sexuality) or any psychological profile
--        · a private social graph
--        · cross-platform dossiers assembled for their own sake
--        · a hidden score presented as factual identity
--
--      What may be held is QUERY-SCOPED, EVIDENCE-BACKED and SOURCED: a
--      claim, the public URL it came from, the source type, the date
--      observed, and a confidence. A search index, not a file on a person.
--
--  ⚠️  AND THE THING THAT PERSISTS IS THE USER'S INTENT, NOT THE
--      STRANGER'S PROFILE. "Pankaj is looking for someone working on PCR
--      diagnostics" is ours to keep, is the moat, and carries no privacy
--      cost. A standing profile of every PCR researcher in India is
--      neither. `enableStandingPoolRequests` (195) is the half of this
--      that is already built and on.
--
--  On the law, stated carefully because the first draft of this note was
--  wrong: India's DPDP Act 2023 s.3(c)(ii) does NOT apply to personal data
--  the Data Principal has made publicly available themselves, so public
--  discovery is not prohibited outright. That is not a general licence —
--  source contracts (LinkedIn's user agreement forbids scraping outright),
--  combination of sources, inference, retention, accuracy, IP and database
--  rights, and outreach rules all still bind, per source and per use. Each
--  resolver adapter decides what its source actually permits.

insert into public.feature_flags(
  key, enabled, rollout, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values
  (
    'enableWiderNetworkResults', false, 'none',
    'Wider network results in search',
    'Show evidence-backed people, organisations and communities found in permitted public sources alongside LearnRelay results. Each is labelled an external public result and is never presented as a member. Planned, not built.',
    'growth', 'high', 'planned',
    false, false, false, false, false
  ),
  (
    'enableDeepFind', false, 'none',
    'Deep Find — query-scoped public discovery',
    'When LearnRelay and the existing index cannot answer a search, run a wider query-driven lookup against sources that permit it, and keep only what that query needed under explicit retention rules. Query-scoped on purpose: no pre-built profile of anyone. Planned, not built.',
    'growth', 'high', 'planned',
    false, false, false, false, false
  ),
  (
    'enableExternalResultInvites', false, 'none',
    'Inviting an external result',
    'Allow a LearnRelay member to invite a person discovered in public sources, through an approved channel and never by contact details harvested from an unrelated source. A separate switch from discovery because finding somebody and contacting them are different permissions. Planned, not built.',
    'trust', 'high', 'planned',
    false, false, false, false, false
  )
on conflict (key) do update set
  label = excluded.label, description = excluded.description,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_connected = excluded.is_connected;

/*
 * Fail rather than half-apply: a declared-but-absent flag would leave the
 * console showing a capability that cannot be reasoned about.
 */
do $$
declare v_bad text;
begin
  select string_agg(key, ', ') into v_bad
  from public.feature_flags
  where key in ('enableWiderNetworkResults','enableDeepFind','enableExternalResultInvites')
    and (rollout <> 'none' or enabled is not false or is_connected is not false);

  if v_bad is not null then
    raise exception '196: these must be off and unconnected until built: %', v_bad;
  end if;

  if (select count(*) from public.feature_flags
      where key in ('enableWiderNetworkResults','enableDeepFind','enableExternalResultInvites')) <> 3 then
    raise exception '196: expected all three wider-network flags to exist';
  end if;
end $$;
