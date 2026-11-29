-- ═══════════════════════════════════════════════════════════════════════
--  226 — A REVOKED CREDENTIAL IS NOT SHOWN AS ONE
-- ═══════════════════════════════════════════════════════════════════════
--  145 added per-credential revocation (`revoked_at`) and re-declared
--  `is_verified_in_domain` to honour it, so a revoked track can no longer be
--  PUBLISHED in. It did not re-declare `credentials_of` (026), which still
--  returns every row for the person, revoked or not.
--
--  ⚠️  AND `credentials_of` IS WHAT THE PUBLIC SEES. `repositories/mentors.ts`
--      composes `/mentors/[id]` from `get_public_mentor` plus this function,
--      and `repositories/topics.ts` uses it for "the tracks I can teach in".
--      So a credential withdrawn for bad evidence kept appearing on the
--      partner's public profile, approval date and all — the inflated-claim
--      exposure that per-domain verification exists to prevent — while the
--      publish gate correctly refused it. Two answers to "is this person
--      verified in X", and the public one was wrong.
--
--  Found on the real QA project by `probe:cross-tenant`, which listed this
--  function; 209 had correctly decided it stays PUBLIC, and reading that
--  decision is what showed its body predated revocation. Public is still
--  right. Returning revoked rows was not.
--
--  `create or replace` keeps the existing grants, so 209's decision stands.
--  The row is not deleted anywhere — 145's reasons for keeping history hold;
--  this only stops presenting it as live.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.credentials_of(p_user_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce(json_agg(json_build_object(
           'domain', c.domain,
           'verified_title', c.verified_title,
           'approved_at', c.approved_at
         ) order by c.approved_at), '[]'::json)
  from public.mentor_credentials c
  where c.user_id = p_user_id
    and c.revoked_at is null;
$$;

comment on function public.credentials_of(uuid) is
  'Every LIVE credential a partner holds — public, for their profile. Revoked credentials are excluded (226); the rows themselves are kept (145).';

-- In-chain: the body really filters, and the function runs. Applying proves
-- neither on its own (CLAUDE.md: "applying a migration proves nothing about
-- its body").
do $$
begin
  if position('revoked_at is null' in pg_get_functiondef('public.credentials_of(uuid)'::regprocedure)) = 0 then
    raise exception '226: credentials_of still returns revoked credentials';
  end if;
  perform public.credentials_of('00000000-0000-0000-0000-000000000000'::uuid);
exception when others then
  raise exception '226 shipped an uncallable or unfiltered credentials_of: % (%)', sqlerrm, sqlstate;
end $$;
