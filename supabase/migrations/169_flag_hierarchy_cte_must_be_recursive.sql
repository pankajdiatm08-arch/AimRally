-- ═══════════════════════════════════════════════════════════════════════
--  164 SHIPPED A FUNCTION THAT CANNOT RUN
-- ═══════════════════════════════════════════════════════════════════════
--  `feature_flags_for_current_user` is the function the WHOLE PRODUCT reads
--  flags through — `src/lib/config/flags.ts` calls nothing else. In 164 its
--  `chain` CTE references itself:
--
--      chain as (
--        select ... from resolved r ...
--        union all
--        select ... from chain c ...     <-- self-reference
--      )
--
--  ...inside a plain `with`. Postgres requires `with recursive` for that
--  and refuses at RUN time:
--
--      ERROR:  relation "chain" does not exist
--      DETAIL: There is a WITH item named "chain", but it cannot be
--              referenced from this part of the query.
--      HINT:   Use WITH RECURSIVE, or re-order the WITH items to remove
--              forward references.
--
--  ⚠️  WHY 168 CLEAN MIGRATION RUNS DID NOT CATCH THIS.
--
--      `create function` validates the plpgsql body SYNTACTICALLY and does
--      not resolve relations — the body is opaque to the parser at creation
--      time, by design, because it may reference objects created later. So
--      164 applied without complaint, `npm run verify:migrations` passed,
--      `npm run db:pglite` passed, and the function was broken the entire
--      time. Nothing that only APPLIES migrations can find this class of
--      defect; something has to CALL the function.
--
--  ⚠️  AND WHY THE APP LOOKED FINE.
--
--      `DB_DRIVER=mock` reimplements this function in TypeScript
--      (src/lib/db/mock/rpc.ts), so every screen resolved flags correctly
--      offline while the real function could not execute at all. It was
--      found within minutes of routing the real UI at real Postgres
--      through the pglite bridge — which is the entire argument for that
--      driver existing.
--
--  ⚠️  THE PRODUCTION IMPACT, HAD THIS DEPLOYED.
--
--      `getConfig()` fails closed (rule 7). Every flag read would raise,
--      the payload would come back degraded, and EVERY GATED FEATURE IN
--      THE PRODUCT WOULD APPEAR SWITCHED OFF — payments, refunds, cohorts,
--      recommendations, support, the lot. The admin console would show
--      them as on and the app would behave as though they were off, with
--      nothing in the logs tying the two together.
--
--  The fix is one keyword. Redefined here rather than edited into 164,
--  because migrations are forward-only (rule 4) and an environment that
--  already applied 164 must be able to receive the correction.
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
  -- `recursive` applies to the whole WITH clause; `resolved` and
  -- `suppressed` are still ordinary CTEs and are unaffected.
  with recursive resolved as (
    -- Every flag on its own terms. Byte-for-byte the 125 logic: this
    -- adds a step after it and changes nothing inside it.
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
  -- Walk upward from each flag, collecting whether any ancestor resolved
  -- off. Bounded at ten levels: a parent_key cycle must degrade to a
  -- refusal, not hang the request that reads the flags.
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
'Every flag resolved for the caller, with the parent_key chain applied as SUPPRESSION ONLY - a parent that is off forces the child false; a parent that is on never promotes a child. 164 introduced the hierarchy but declared the self-referencing chain CTE without RECURSIVE, so the function raised 42P01 on every call; 169 is the same logic with the one required keyword.';
