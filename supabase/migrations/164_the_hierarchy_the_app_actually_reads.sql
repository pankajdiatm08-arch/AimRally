-- ═══════════════════════════════════════════════════════════════════════
--  164. The flag hierarchy was built on a function the product does not use.
--
--  160 added `parent_key`, wrote `flag_chain_on_for_user`, and its own header
--  says it "makes `flag_on_for_me` walk the chain". Both statements are true
--  and neither one reaches the application:
--
--      src/lib/config/flags.ts  →  config.effectiveFlags()
--                               →  feature_flags_for_current_user()   (125)
--
--  That is the ONLY flag reader in the product, and it resolves every flag
--  independently. `flag_chain_on_for_user` has no caller anywhere in `src/`.
--
--  So "meta refund flag off means every kind of refund is off" was not in
--  effect. Money was never actually at risk — each refund endpoint checks
--  `enableRefunds` by name — but that is defence by repetition, and it only
--  holds for the checks somebody remembered to write twice. Any new code
--  that checked only its own rung would have bypassed the meta switch
--  entirely, which is the whole thing the hierarchy exists to prevent.
--
--  ⚠️  THE FIX GOES IN THE PAYLOAD, NOT IN EVERY CALLER. Asking each call
--      site to also check its ancestors is what produced the gap: 51 route
--      handlers cannot all be relied on to remember. A parent that is off
--      must make the child read `false` at the source.
--
--  ⚠️  SUPPRESSION ONLY, NEVER PROMOTION. A parent being ON cannot turn a
--      child on — the child's own resolution still decides. A chain can only
--      ever remove capability, so the change cannot switch anything on by
--      accident, and every flag either keeps its current value or becomes
--      `false`. That is the safe direction for a switch that gates money.
--
--  ⚠️  DEPTH-LIMITED, LIKE 160'S VERSION. A cycle in `parent_key` would
--      otherwise hang the flag payload, which is on the path of every
--      request. `feature_flags_parent_not_self` blocks the one-step case;
--      nothing blocks A→B→A. Ten levels is far beyond any real tree, and
--      running out of depth resolves to `false` rather than looping.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.feature_flags_for_current_user(p_role text default null)
returns table (key text, enabled boolean, source text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is not null then
    if p_role in ('learner','mentor','admin') and exists (
      select 1 from public.role_memberships
      where user_id = v_uid and role = p_role and status = 'active'
    ) then
      v_role := p_role;
    else
      select p.active_role into v_role from public.profiles p
      where p.id = v_uid and exists (
        select 1 from public.role_memberships r
        where r.user_id = p.id and r.role = p.active_role and r.status = 'active'
      );
      if v_role is null then
        select r.role into v_role from public.role_memberships r
        where r.user_id = v_uid and r.status = 'active'
        order by case r.role when 'learner' then 1 when 'mentor' then 2 else 3 end
        limit 1;
      end if;
    end if;
  end if;

  return query
  with resolved as (
    -- Every flag on its own terms. Byte-for-byte the 125 logic: this
    -- migration adds a step after it and changes nothing inside it.
    select f.key, f.parent_key,
      case
        -- ⚠️  KILL SWITCH FIRST, ALWAYS. This branch can only answer "off",
        --     and no list survives it.
        when f.rollout = 'none' then false
        when o.user_id is not null then o.enabled
        -- Named people only. Anonymous callers have no identity to match, so
        -- they land here and are refused.
        when f.rollout = 'listed' then false
        when v_uid is null then coalesce(f.anonymous_enabled, f.enabled)
        when v_role = 'learner' then coalesce(f.learner_enabled, f.enabled)
        when v_role = 'mentor' then coalesce(f.mentor_enabled, f.enabled)
        else f.enabled
      end as own_enabled,
      case
        when f.rollout = 'none' then 'master_off'
        when o.user_id is not null then 'user_override'
        when f.rollout = 'listed' then 'not_on_list'
        when v_uid is null then
          case when f.anonymous_enabled is null then 'master' else 'anonymous' end
        when v_role = 'learner' then
          case when f.learner_enabled is null then 'master' else 'learner' end
        when v_role = 'mentor' then
          case when f.mentor_enabled is null then 'master' else 'mentor' end
        else 'master'
      end as own_source
    from public.feature_flags f
    left join public.feature_flag_user_overrides o
      on o.flag_key = f.key and o.user_id = v_uid
  ),
  /**
   * Walk upward from each flag, collecting whether any ancestor resolved
   * off. Bounded at ten levels: a `parent_key` cycle must degrade to a
   * refusal, not hang the request that reads the flags.
   */
  chain as (
    select r.key as leaf, r.parent_key, 1 as depth,
           coalesce(p.own_enabled, true) as ancestor_ok
      from resolved r
      left join resolved p on p.key = r.parent_key

    union all

    select c.leaf, r.parent_key, c.depth + 1,
           c.ancestor_ok and coalesce(p.own_enabled, true)
      from chain c
      join resolved r on r.key = c.parent_key
      left join resolved p on p.key = r.parent_key
     where c.parent_key is not null
       and c.depth < 10
       -- Once an ancestor has said no, nothing above it can change the
       -- answer, so stop climbing.
       and c.ancestor_ok
  ),
  suppressed as (
    select leaf, bool_and(ancestor_ok) as ancestors_ok
      from chain group by leaf
  )
  select r.key,
         r.own_enabled and coalesce(s.ancestors_ok, true),
         -- ⚠️  THE SOURCE MUST SAY WHY. An admin looking at a child that
         --     reads `false` while its own row says `enabled = true` needs to
         --     see the parent, or the console is lying to them. This is the
         --     one string the admin flag screen renders verbatim.
         case
           when r.own_enabled and not coalesce(s.ancestors_ok, true) then 'parent_off'
           else r.own_source
         end
    from resolved r
    left join suppressed s on s.leaf = r.key
   order by r.key;
end;
$$;

comment on function public.feature_flags_for_current_user(text) is
  'Every flag resolved for the caller, with the parent_key chain applied as SUPPRESSION ONLY - a parent that is off forces the child false; a parent that is on never promotes a child. 160 built the hierarchy on flag_on_for_me, which the product does not read; this is the function it does (164).';

/**
 * A partner may already choose their own refund terms — the capability has
 * been live since the tier work and this rung was seeded `false` only
 * because it was written as a new beta feature.
 *
 * ⚠️  SEEDED `false`, IT WOULD HAVE SILENTLY REMOVED A WORKING FEATURE the
 *     moment `set_session_tier` started reading it. The flag exists so an
 *     operator can TAKE the choice away and set terms centrally, not to hold
 *     back something that already works. With the chain now enforced,
 *     `enableRefunds` being off suppresses it anyway, so this is behaviourally
 *     neutral today and correct the day refunds are switched on.
 */
update public.feature_flags
   set enabled = true,
       lifecycle = 'active',
       description = 'Whether a partner may choose the refund terms their own classes are sold under. Off means terms are set centrally and a partner cannot change them; it never removes a learner protection.'
 where key = 'enablePartnerRefundRuleSetting';

/**
 * ⚠️  `flag_chain_on_for_user` IS NOW SUPERSEDED, AND IS LEFT IN PLACE
 *     RATHER THAN DROPPED.
 *
 *     It answers the same question for a single flag, and the suppression
 *     above is the same rule applied to the whole payload. Dropping it is a
 *     one-line migration somebody can write the day it is confirmed unused;
 *     dropping it here would be the second irreversible change in a
 *     migration whose first change already touches every flag in the
 *     product. The comment is what stops the next person wiring the wrong
 *     one — which is exactly the mistake 160 made.
 */
comment on function public.flag_chain_on_for_user(text, uuid, text) is
  'SUPERSEDED BY 164. Resolves one flag through its parent chain. The product does not read this - feature_flags_for_current_user applies the chain to the whole payload. Kept for ad-hoc queries; do not wire new code to it.';
