-- ═══════════════════════════════════════════════════════════════════════
--  217 — LEADOPS LEAVES THE ADMIN SCOPE MODEL ENTIRELY
-- ═══════════════════════════════════════════════════════════════════════
--
--  215 gave LeadOps a fifth admin scope, `growth`, and nine RLS policies
--  reading `has_scope('growth')`. The product owner has since ruled that
--  LeadOps must not touch the existing application, its admin pages or
--  its flags at all: it lives at `/sales`, behind its own credential
--  gate, and is reached by nobody who has a product session.
--
--  ⚠️  THAT IS A NARROWING, NOT A RELABELLING, AND IT IS WORTH SAYING WHY
--      THE WITHDRAWN VERSION WAS THE WIDER ONE.
--
--      A scope in `admin_scopes` is reachable: `admin_set_scopes` can
--      grant it, the grant console offers it, `requireScope` accepts it
--      everywhere, and the generated mock RLS model carries it. None of
--      that is wrong in itself — it is simply blast radius, paid for a
--      module that turns out to live outside /admin.
--
--      After this migration the nine LeadOps tables have RLS ENABLED AND
--      NO POLICY. Default deny with nothing granted back: not the
--      `growth` scope, not `platform`, not `is_admin()`. There is no
--      product session of any kind that can read a lead. The only way in
--      is `service_role`, which the application reaches through
--      `serviceStore()` after checking the sales cookie in Next.
--
--  ⚠️  `verify:migrations` WILL WARN "RLS enabled but no policy" FOR NINE
--      TABLES. That warning is correct and the state is deliberate — its
--      own text says "Intentional only if all access goes through
--      security-definer RPCs", which is exactly the case here.
--
-- ─── WHY THE FUNCTION KEEPS ITS NAME ──────────────────────────────────
--
--  `leadops_require_growth` is called by thirteen functions in 215.
--  Renaming it would mean re-declaring all thirteen, and 175 is the
--  standing lesson about what happens when a migration re-declares a
--  function from an older copy of its body: `create or replace` does not
--  merge, the last definition wins whole, and the platform fee silently
--  became zero on every order.
--
--  So the name is retained and the BODY is replaced, with a
--  `comment on function` saying what it now means. The honest name lives
--  on `leadops_require_sales_gate`, which it delegates to.
--
--  ⚠️  THE REAL ENFORCEMENT IS THE GRANT, NOT THE BODY. EXECUTE is
--      revoked from `authenticated` on all fourteen functions below. A
--      signed-in learner, partner or admin cannot call them at all, and
--      PostgreSQL refuses before a line of plpgsql runs. 205's lesson
--      applies in reverse here: before revoking, the callers were
--      checked, and every LeadOps caller now uses `serviceStore()`.
-- ═══════════════════════════════════════════════════════════════════════

-- ─── 1. Drop the nine growth read policies ────────────────────────────
drop policy if exists lead_sources_growth_read        on public.lead_sources;
drop policy if exists crm_leads_growth_read           on public.crm_leads;
drop policy if exists lead_identities_growth_read     on public.lead_identities;
drop policy if exists lead_contacts_growth_read       on public.lead_contacts;
drop policy if exists lead_activities_growth_read     on public.lead_activities;
drop policy if exists lead_interests_growth_read      on public.lead_interests;
drop policy if exists lead_scores_growth_read         on public.lead_scores;
drop policy if exists lead_outreach_growth_read       on public.lead_outreach;
drop policy if exists lead_ingestion_runs_growth_read on public.lead_ingestion_runs;

comment on table public.crm_leads is
  'RLS enabled with NO policy, deliberately (217). No product session of any kind may read a lead - not an admin, not any scope. Access is service_role only, through serviceStore(), after the /sales credential gate has been checked in the application.';

-- ─── 2. The scope goes away ───────────────────────────────────────────
--  Safe to delete: 215 deliberately did NOT add `growth` to the
--  `admin_profiles.scopes` column default and no fixture granted it, so
--  no row references it. The delete below is guarded anyway, because a
--  migration that quietly strips a scope somebody is holding would lock
--  them out of whatever else they were doing with it.
do $$
declare v_holders int;
begin
  select count(*) into v_holders
  from public.admin_profiles a
  where 'growth' = any (a.scopes);

  if v_holders > 0 then
    raise exception
      '217: % admin(s) hold the growth scope. Remove it with admin_set_scopes before this migration runs.',
      v_holders;
  end if;
end $$;

delete from public.admin_scopes where scope = 'growth';

comment on table public.admin_scopes is
  'The four scopes. A row here is the only valid value for admin_profiles.scopes - enforced by trigger, because Postgres cannot foreign-key the elements of an array. 215 briefly added a fifth for LeadOps; 217 removed it again when LeadOps moved out of /admin.';

-- ─── 3. The honest name for what the guard now does ───────────────────
create or replace function public.leadops_require_sales_gate()
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  /**
   * ⚠️  ANY JWT AT ALL IS A REFUSAL NOW.
   *
   *     215's version let a caller holding the `growth` scope through.
   *     There is no such scope any more, and more importantly there is
   *     no product session that should reach a lead: the console at
   *     /sales authenticates against a credential that is not a Supabase
   *     account, so a legitimate caller arrives as `service_role` with
   *     auth.uid() NULL.
   *
   *     `anon` also has a NULL uid, which is why EXECUTE is revoked from
   *     `anon` and `public` below. That revoke is part of this guard,
   *     not housekeeping - the same load-bearing pairing 209 documents.
   */
  if auth.uid() is not null then
    raise exception 'FORBIDDEN: LeadOps is reached through the sales gate, not through a product session';
  end if;
end;
$$;

comment on function public.leadops_require_sales_gate() is
  'Permits only a caller with no JWT, which after the revokes below means service_role. The application checks the /sales cookie before using serviceStore().';

-- ─── 4. The old name becomes a one-line shim ──────────────────────────
--  Thirteen functions in 215 call this. Re-declaring all of them to
--  change a name is exactly the operation that cost the platform fee in
--  175, so the name stays and the body delegates.
create or replace function public.leadops_require_growth()
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.leadops_require_sales_gate();
end;
$$;

comment on function public.leadops_require_growth() is
  'HISTORICAL NAME (215). There is no growth scope any more - see 217. Kept only because thirteen functions call it and re-declaring all of them to rename one would risk reverting their bodies, which is what 175 did. Delegates to leadops_require_sales_gate.';

-- ─── 5. Take the whole surface off `authenticated` ────────────────────
--  The body above already refuses a JWT-bearing caller. This is the
--  layer underneath: PostgreSQL refuses before plpgsql runs, so a future
--  edit to the body cannot accidentally re-open the surface.
revoke all on function public.leadops_require_growth() from public, anon, authenticated;
grant execute on function public.leadops_require_growth() to service_role;

revoke all on function public.leadops_require_sales_gate() from public, anon, authenticated;
grant execute on function public.leadops_require_sales_gate() to service_role;

revoke all on function public.leadops_dedupe_key(text,text) from public, anon, authenticated;
grant execute on function public.leadops_dedupe_key(text,text) to service_role;

revoke all on function public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text) from public, anon, authenticated;
grant execute on function public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text) to service_role;

revoke all on function public.leadops_start_run(uuid[],text,text) from public, anon, authenticated;
grant execute on function public.leadops_start_run(uuid[],text,text) to service_role;

revoke all on function public.leadops_ingest_signal(uuid,uuid,text,text,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.leadops_ingest_signal(uuid,uuid,text,text,timestamptz,text,text,text,text,text,text,jsonb,jsonb,jsonb) to service_role;

revoke all on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb) from public, anon, authenticated;
grant execute on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb) to service_role;

revoke all on function public.leadops_apply_score(uuid,integer,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.leadops_apply_score(uuid,integer,text,text,jsonb) to service_role;

revoke all on function public.leadops_assign(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.leadops_assign(uuid,uuid,text) to service_role;

revoke all on function public.leadops_log_outreach(uuid,text,text,text,timestamptz,timestamptz,text,timestamptz,text,timestamptz) from public, anon, authenticated;
grant execute on function public.leadops_log_outreach(uuid,text,text,text,timestamptz,timestamptz,text,timestamptz,text,timestamptz) to service_role;

revoke all on function public.leadops_suppress_lead(uuid,text,text) from public, anon, authenticated;
grant execute on function public.leadops_suppress_lead(uuid,text,text) to service_role;

revoke all on function public.leadops_lead_board(text,text,text[],text,integer) from public, anon, authenticated;
grant execute on function public.leadops_lead_board(text,text,text[],text,integer) to service_role;

revoke all on function public.leadops_lead_detail(uuid) from public, anon, authenticated;
grant execute on function public.leadops_lead_detail(uuid) to service_role;

revoke all on function public.leadops_source_board() from public, anon, authenticated;
grant execute on function public.leadops_source_board() to service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  THE PROBE
-- ═══════════════════════════════════════════════════════════════════════
--  Both redefined functions are CALLED, and the three state changes this
--  migration makes are ASSERTED rather than assumed. Applying proves
--  nothing about a body: seven functions in this repository have applied
--  cleanly and been incapable of running.
--
--  Nothing here writes a row, so there is no savepoint to unwind.
do $$
declare
  v_policies int;
  v_scope    int;
begin
  -- 1. The guard must still PASS with no JWT, or every service-side
  --    call in the module starts failing the moment this deploys.
  perform public.leadops_require_sales_gate();
  perform public.leadops_require_growth();

  -- 2. The shim must actually reach the new function. A `create or
  --    replace` that left the old body in place would pass the call
  --    above and change nothing, which is the failure mode worth
  --    catching here rather than in production.
  if (select p.prosrc from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'leadops_require_growth')
     not like '%leadops_require_sales_gate%' then
    raise exception '217: leadops_require_growth was not redefined';
  end if;

  -- 3. Nine policies gone, so the tables are deny-all.
  select count(*) into v_policies
  from pg_policies
  where schemaname = 'public'
    and tablename in ('lead_sources','crm_leads','lead_identities','lead_contacts',
                      'lead_activities','lead_interests','lead_scores','lead_outreach',
                      'lead_ingestion_runs');
  if v_policies <> 0 then
    raise exception '217: % LeadOps policy/policies survive; the tables must be deny-all', v_policies;
  end if;

  -- 4. The scope is gone from the catalogue, so nothing can grant it.
  select count(*) into v_scope from public.admin_scopes where scope = 'growth';
  if v_scope <> 0 then
    raise exception '217: the growth scope is still in the catalogue';
  end if;

  -- 5. And the four that 023 created are untouched. A migration that
  --    removed a scope somebody IS using would be far worse than the
  --    widening it is correcting.
  if (select count(*) from public.admin_scopes
       where scope in ('verification','finance','safety','platform')) <> 4 then
    raise exception '217: the four original admin scopes must be untouched';
  end if;
end $$;
