-- ═══════════════════════════════════════════════════════════════════════
-- 262 · THE LANDING PAGE'S FEATURED FIELD IS AN ADMIN SETTING, NOT A SORT
-- ═══════════════════════════════════════════════════════════════════════
--
-- From the owner's reviewer. The signed-out landing page picks one forming
-- pool for its hero when the visitor has made no choice, and `heroPick` in
-- src/app/page.tsx decides "Government exams first" with a hard-coded sort
-- (`categoryOf(...) === "exam"`). Which field the product leads with is a
-- business decision that will change — a tech pilot, a seasonal exam push —
-- so it becomes a setting an operator changes without a deploy.
--
-- ── SHAPE, IN THE HOUSE STYLE OF 020 / 147 / 241 ───────────────────────
--
--   landing_settings  ONE row (`id boolean primary key default true check
--                     (id)`, like 020's dispute_settings).
--     featured_category  one of the vertical categories 067 allows
--                        ('exam','tech','vocational','research','wellness'),
--                        or NULL = no featured field: the neutral order.
--                        Seeded 'exam', which is what the page does today, so
--                        shipping this changes nothing anybody can see.
--
-- READ: by everyone, signed out included — the landing page is the
-- signed-out page. A plain table read through the repository, as
-- `session_timeout_settings` (147) and `milestone_auto_split_settings` (119)
-- are read: `for select using (true)`. Nothing in it is a secret.
--
-- WRITE: never directly. No insert/update/delete policy, and the client
-- table grants for those verbs are revoked as well — a `.update()` against
-- a table with no UPDATE policy matches zero rows and reports success
-- (CLAUDE.md, the 182 lesson), so both layers say no. The only way in is
-- `admin_set_landing_featured_category`: platform scope, a reason of at
-- least three characters, a validated category, and an audit row (rule 6).
-- Granted to `authenticated` only; anon never, and the proof asserts it.
--
-- The page is NOT changed here; the lead wires `store().config
-- .landingSettings()` into `heroPick`.
-- ═══════════════════════════════════════════════════════════════════════

create table public.landing_settings (
  id                boolean primary key default true check (id),
  featured_category text check (featured_category in ('exam', 'tech', 'vocational', 'research', 'wellness')),
  updated_by        uuid references public.profiles(id),
  updated_at        timestamptz not null default now()
);

insert into public.landing_settings (id, featured_category) values (true, 'exam')
on conflict (id) do nothing;

comment on table public.landing_settings is
  '262. One row. featured_category is the field the signed-out landing page leads its hero pool with when the visitor has made no choice; NULL means neutral order. Readable by everyone; written only through admin_set_landing_featured_category (platform scope, audited).';

alter table public.landing_settings enable row level security;

create policy landing_settings_read
  on public.landing_settings for select using (true);

-- Read stays granted (Supabase grants it by default; stated so the decision
-- is visible). Write verbs are revoked from the client roles outright.
grant select on table public.landing_settings to anon, authenticated, service_role;
revoke insert, update, delete, truncate on table public.landing_settings from anon, authenticated;

-- ── The one way to change it ─────────────────────────────────────────────
create or replace function public.admin_set_landing_featured_category(
  p_category text,
  p_reason   text
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_category text := nullif(lower(btrim(coalesce(p_category, ''))), '');
  v_reason   text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before   text;
begin
  -- FORBIDDEN for a non-admin, SCOPE_REQUIRED for an admin without
  -- `platform` (023). First, so a stranger learns nothing from validation.
  perform public.require_scope('platform');

  if v_category is not null
     and v_category not in ('exam', 'tech', 'vocational', 'research', 'wellness') then
    raise exception 'VALIDATION_FAILED: the featured field is one of exam, tech, vocational, research, wellness, or none';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the landing page should lead with a different field';
  end if;
  if length(v_reason) > 500 then
    raise exception 'VALIDATION_FAILED: a reason is at most 500 characters';
  end if;

  select s.featured_category into v_before
    from public.landing_settings s
   where s.id
     for update;
  if not found then
    raise exception 'CONFIGURATION_MISSING: the landing settings row is missing';
  end if;

  update public.landing_settings s
     set featured_category = v_category, updated_by = v_uid, updated_at = now()
   where s.id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'landing_settings.featured_category_set', 'landing_settings', 'featured_category',
          v_reason, jsonb_build_object('before', v_before, 'after', v_category));

  return json_build_object('featuredCategory', v_category);
end;
$$;

comment on function public.admin_set_landing_featured_category(text, text) is
  '262. Platform scope. Sets the landing page''s featured field (a vertical category, or null for neutral order), with a reason, and audits it. Returns {featuredCategory}.';

-- `revoke ... from public` alone does not remove Supabase's default grants
-- (225), so anon is named.
revoke all on function public.admin_set_landing_featured_category(text, text) from public, anon;
grant execute on function public.admin_set_landing_featured_category(text, text) to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · SHAPE, SEED, RLS AND GRANTS — no fixture, never skipped
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_policy text;
begin
  if (select featured_category from public.landing_settings where id) is distinct from 'exam' then
    raise exception '262: the seeded featured field must be exam - what the page does today';
  end if;
  if (select count(*) from public.landing_settings) <> 1 then
    raise exception '262: landing_settings must hold exactly one row';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.landing_settings'::regclass) then
    raise exception '262: RLS is off on landing_settings';
  end if;

  select string_agg(p.polcmd::text, ',' order by p.polcmd) into v_policy
    from pg_policy p where p.polrelid = 'public.landing_settings'::regclass;
  if v_policy is distinct from 'r' then
    raise exception '262: landing_settings must carry exactly one policy, for SELECT (found %)', coalesce(v_policy, 'none');
  end if;

  if not has_table_privilege('anon', 'public.landing_settings', 'select') then
    raise exception '262: the signed-out landing page cannot read its own setting';
  end if;
  if has_table_privilege('anon', 'public.landing_settings', 'update')
     or has_table_privilege('authenticated', 'public.landing_settings', 'update')
     or has_table_privilege('authenticated', 'public.landing_settings', 'insert') then
    raise exception '262: a client role holds a write privilege on landing_settings';
  end if;

  if has_function_privilege('anon', 'public.admin_set_landing_featured_category(text,text)', 'execute') then
    raise exception '262: anon can execute the setter';
  end if;
  if not has_function_privilege('authenticated', 'public.admin_set_landing_featured_category(text,text)', 'execute') then
    raise exception '262: a signed-in platform admin cannot reach the setter';
  end if;

  -- The column constraint refuses a category that is not a vertical category.
  begin
    update public.landing_settings set featured_category = 'gym' where id;
    raise exception '262: the column accepted a category that does not exist';
  exception when check_violation then
    null;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · THE SETTER, AS NOBODY, AS A NON-ADMIN, AND AS A PLATFORM
--  ADMIN — one block, always rolled back by a sentinel (214), so the
--  setting, the admin fixture and the audit row leave no trace.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_admin   uuid := gen_random_uuid();
  v_granter uuid := gen_random_uuid();
  v_user    uuid := gen_random_uuid();
  v_res   json;
  v_n     int;
  v_stage text := 'refusals';
begin
  begin
    -- Signed out (no claim): refused, and nothing changes.
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    begin
      perform public.admin_set_landing_featured_category('tech', 'signed-out probe');
      raise exception '262: a signed-out caller changed the landing page';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    -- Signed in, not an admin: refused the same way. No fixture needed —
    -- `is_admin()` is false for a user id with no admin membership.
    perform set_config('request.jwt.claim.sub', v_user::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    begin
      perform public.admin_set_landing_featured_category('tech', 'non-admin probe');
      raise exception '262: a non-admin changed the landing page';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    if (select featured_category from public.landing_settings where id) is distinct from 'exam' then
      raise exception '262: a refused call still moved the setting';
    end if;

    -- ── A platform admin: arrange ──
    -- Built the way 005's trg_admin_internal_only demands — an internal
    -- profile, an allowlisted email domain, granted by somebody else — rather
    -- than by switching that guard off. Every row here is rolled back,
    -- including the throwaway allowlisted domain.
    v_stage := 'arrange';
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    insert into auth.users (id) values (v_granter), (v_admin);
    insert into public.admin_email_domains (domain, note)
      values ('landing262-probe.invalid', '262 proof, rolled back') on conflict (domain) do nothing;
    insert into public.profiles (id, full_name, email, is_internal) values
      (v_granter, 'Landing 262 probe granter', 'granter@landing262-probe.invalid', true),
      (v_admin, 'Landing 262 probe admin', 'admin@landing262-probe.invalid', true)
      on conflict (id) do update
        set full_name = excluded.full_name, email = excluded.email, is_internal = true;
    insert into public.role_memberships (user_id, role, status, granted_by)
      values (v_admin, 'admin', 'active', v_granter)
      on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
    insert into public.admin_profiles (user_id, granted_by, scopes)
      values (v_admin, v_granter, array['platform']::text[])
      on conflict (user_id) do update set scopes = array['platform']::text[], granted_by = excluded.granted_by;

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

    -- A category that is not one is refused by the function, not the column.
    begin
      perform public.admin_set_landing_featured_category('gym', 'trying a dormant field');
      raise exception '262: the setter accepted a category that does not exist';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;
    -- A reason is required.
    begin
      perform public.admin_set_landing_featured_category('tech', ' x ');
      raise exception '262: the setter accepted a one-character reason';
    exception when others then
      if sqlerrm not like 'REASON_REQUIRED%' then raise; end if;
    end;

    -- A real change: the value, and the audit row that records it.
    v_res := public.admin_set_landing_featured_category('  TECH ', 'tech pilot this month');
    if v_res->>'featuredCategory' is distinct from 'tech' then
      raise exception '262: the setter returned % rather than tech', v_res::text;
    end if;
    if (select featured_category from public.landing_settings where id) is distinct from 'tech' then
      raise exception '262: the setting did not move to tech';
    end if;
    select count(*) into v_n from public.audit_log a
     where a.actor_id = v_admin and a.action = 'landing_settings.featured_category_set'
       and a.metadata->>'before' = 'exam' and a.metadata->>'after' = 'tech'
       and a.reason = 'tech pilot this month';
    if v_n <> 1 then
      raise exception '262: expected one audit row for exam -> tech, found %', v_n;
    end if;

    -- None is a value: the neutral order.
    v_res := public.admin_set_landing_featured_category(null, 'back to neutral order');
    if v_res->>'featuredCategory' is not null
       or (select featured_category from public.landing_settings where id) is not null then
      raise exception '262: clearing the featured field did not clear it';
    end if;

    raise exception 'landing-262-probe-rollback';
  exception when others then
    if sqlerrm like 'landing-262-probe-rollback%' then
      raise notice '262: the setter refused nobody, a non-admin, a bad field and no reason, then set and cleared the field with an audit row - all rolled back';
    elsif v_stage = 'arrange' then
      raise notice '262: setter fixture probe SKIPPED - could not arrange a platform admin (%)', sqlerrm;
    elsif sqlerrm like '262:%' then
      raise;
    else
      raise exception '262: the setter failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  -- The rollback took.
  if (select featured_category from public.landing_settings where id) is distinct from 'exam' then
    raise exception '262: the probe left the featured field changed - the rollback did not take';
  end if;
  if exists (select 1 from public.audit_log a where a.actor_id = v_admin) then
    raise exception '262: the probe left an audit row behind - the rollback did not take';
  end if;
end $$;
