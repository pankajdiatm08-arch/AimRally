-- ═══════════════════════════════════════════════════════════════════════
--  198 — WIDER NETWORK RESULTS: CONNECTED, AND ON
-- ═══════════════════════════════════════════════════════════════════════
--
--  196 declared three resolvers and left all three unconnected, because
--  nothing read them. 197 built the index, the query-scoped read and the
--  claim/withdraw RPCs; the search page now renders the results.
--
--  So `enableWiderNetworkResults` gets a runtime reader and goes on.
--
--  ⚠️  THE OTHER TWO STAY OFF AND UNCONNECTED, AND THAT IS THE WHOLE
--      POINT OF HAVING SPLIT THEM.
--
--        · `enableDeepFind` is the wider query-driven lookup — the part
--          that would make network calls. Not built, and deliberately not
--          next: the internal loop (search → no match → standing demand →
--          pool → partner → class) earns its keep first.
--
--        · `enableExternalResultInvites` is CONTACT. Discovery is a
--          search result; messaging somebody who never signed up is a
--          different act needing a different decision. One flag for both
--          would make the second one an accidental toggle away.
--
--  ⚠️  `anonymous_enabled = false`, AND IT IS LOad-BEARING.
--
--      `search_external_entities` already refuses `auth.uid() is null`,
--      so this is the second of two locks rather than the only one. An
--      index of real people that answers unauthenticated queries is a
--      scrapable directory, which is precisely the thing this design
--      refuses to become.

update public.feature_flags
   set rollout = 'all',
       is_connected = true,
       lifecycle = 'beta',
       learner_enabled = true,
       mentor_enabled = true,
       anonymous_enabled = false
 where key = 'enableWiderNetworkResults';

do $$
declare v_row public.feature_flags%rowtype;
begin
  select * into v_row from public.feature_flags where key = 'enableWiderNetworkResults';
  if not found then
    raise exception '198: enableWiderNetworkResults is missing';
  end if;
  if v_row.rollout <> 'all' or v_row.enabled is not true then
    raise exception '198: it did not end up enabled (rollout=%, enabled=%)', v_row.rollout, v_row.enabled;
  end if;
  if v_row.anonymous_enabled is not false then
    raise exception '198: anonymous must stay false — an open index is a directory';
  end if;

  -- The two that must NOT have moved.
  if exists (
    select 1 from public.feature_flags
    where key in ('enableDeepFind', 'enableExternalResultInvites')
      and (rollout <> 'none' or is_connected is not false)
  ) then
    raise exception '198: deep find and external invites must remain off and unconnected';
  end if;
end $$;
