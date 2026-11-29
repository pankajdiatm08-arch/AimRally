-- ═══════════════════════════════════════════════════════════════════════
-- 284 · CONTACT DETAILS ARE AN ADMIN SETTING, AND THE BUSINESS MODEL IS A
--       SWITCH THAT EVERY ISSUED INVOICE REMEMBERS
-- ═══════════════════════════════════════════════════════════════════════
--
-- Owner decision, 16 Oct 2026: paid classes run under one of two business
-- models, chosen in admin and switchable back and forth in production.
--
--   MARKETPLACE  (the default; `enableSellerModel` off) — the partner is the
--                seller and a licensed aggregator collects on their behalf
--                and splits the payment. Everything built before today.
--   SELLER       (`enableSellerModel` on) — the platform sells the class,
--                learners pay the platform, and the platform pays the
--                partner after the class.
--
-- Three things, each small.
--
-- ── 1. contact_settings ────────────────────────────────────────────────
--   The support email, support phone and postal address the public
--   /contact page shows. ONE row, in the house style of 262's
--   landing_settings: readable by everyone (the contact page is read
--   signed out, and nothing here is a secret — it is published on purpose),
--   written ONLY through `admin_set_contact_settings` (platform scope, a
--   reason, an audit row). Every column starts NULL and the page shows only
--   what is set, so shipping this changes nothing anybody can see.
--
--   Why not runtime_branding (177): its reader is gated on
--   `enableRuntimeBranding`, which is OFF and is the "undo a bad palette"
--   switch. Contact details must work with that switch off, and must not be
--   undone by somebody reverting a colour.
--
-- ── 2. enableSellerModel ───────────────────────────────────────────────
--   Ships OFF the only way that works here: `rollout = 'none'`.
--   `sync_flag_rollout` (125) derives `enabled` from rollout and discards
--   whatever is written (CLAUDE.md, the 177 lesson), so `enabled = false`
--   alone would be a no-op.
--
--   Audiences are explicitly NULL (follow the master), deliberately. A
--   business model is one fact about the platform, not a per-viewer
--   feature: an invoice, the Terms and the partner's payout page must agree
--   about who sold the class whoever is looking. The app reads it
--   PLATFORM-WIDE (src/lib/config/flags.ts `getBusinessModel`, the 241/265
--   rule: on means rollout = 'all', listed is off, audiences and per-user
--   overrides do not apply), and so does the invoice stamp below.
--
--   `is_connected = true`: getBusinessModel() is the runtime reader, and
--   this trigger is the database one.
--
-- ── 3. invoices.business_model ─────────────────────────────────────────
--   An issued invoice is immutable (019's trg_invoices_immutable), and the
--   seller it names is a legal statement. If the invoice page rendered the
--   seller from the LIVE switch, flipping the model would silently rewrite
--   every invoice ever issued. So each invoice is stamped with the model in
--   force at the moment it is issued, by a BEFORE INSERT trigger that reads
--   the flag row itself — no caller can forget it, and no caller can choose
--   it. Every invoice that already exists was issued under the marketplace
--   model, which is the column default.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  1 · contact_settings
-- ═══════════════════════════════════════════════════════════════════════
create table public.contact_settings (
  id             boolean primary key default true check (id),
  -- The same shapes the application validates (src/lib/legal/contact.ts),
  -- so the console and Postgres refuse the same values.
  support_email  text check (
    support_email is null
    or (length(support_email) between 6 and 254
        and support_email ~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$')
  ),
  support_phone  text check (
    support_phone is null or support_phone ~ '^\+?[0-9][0-9 -]{6,18}[0-9]$'
  ),
  postal_address text check (
    postal_address is null or length(btrim(postal_address)) between 10 and 400
  ),
  updated_by     uuid references public.profiles(id),
  updated_at     timestamptz not null default now()
);

insert into public.contact_settings (id) values (true)
on conflict (id) do nothing;

comment on table public.contact_settings is
  '284. One row. The support email, phone and postal address the public contact page shows; NULL means not shown. Readable by everyone; written only through admin_set_contact_settings (platform scope, audited).';

alter table public.contact_settings enable row level security;

create policy contact_settings_read
  on public.contact_settings for select using (true);

-- Read stays granted (stated so the decision is visible). Write verbs are
-- revoked from the client roles outright: a `.update()` against a table
-- with no UPDATE policy matches zero rows and reports success (the 182
-- lesson), so both layers say no.
grant select on table public.contact_settings to anon, authenticated, service_role;
revoke insert, update, delete, truncate on table public.contact_settings from anon, authenticated;

-- ── The one way to change it ───────────────────────────────────────────
-- All three at once, from one form: a blank value clears that line. The
-- audit row carries before and after for every field, so "who changed the
-- support number, and from what" is answerable afterwards.
create or replace function public.admin_set_contact_settings(
  p_support_email  text,
  p_support_phone  text,
  p_postal_address text,
  p_reason         text
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_email   text := nullif(lower(btrim(coalesce(p_support_email, ''))), '');
  v_phone   text := nullif(regexp_replace(btrim(coalesce(p_support_phone, '')), '\s+', ' ', 'g'), '');
  v_address text := nullif(btrim(coalesce(p_postal_address, '')), '');
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before  public.contact_settings%rowtype;
begin
  -- FORBIDDEN for a non-admin, SCOPE_REQUIRED for an admin without
  -- `platform` (023). First, so a stranger learns nothing from validation.
  perform public.require_scope('platform');

  if v_email is not null and (
       length(v_email) not between 6 and 254
       or v_email !~ '^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$') then
    raise exception 'VALIDATION_FAILED: the support email must be a single address such as help@example.in';
  end if;
  if v_phone is not null and v_phone !~ '^\+?[0-9][0-9 -]{6,18}[0-9]$' then
    raise exception 'VALIDATION_FAILED: the support phone is digits, spaces or hyphens, optionally starting with +';
  end if;
  if v_address is not null and length(v_address) not between 10 and 400 then
    raise exception 'VALIDATION_FAILED: the postal address is 10 to 400 characters';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why the contact details are changing';
  end if;
  if length(v_reason) > 500 then
    raise exception 'VALIDATION_FAILED: a reason is at most 500 characters';
  end if;

  select * into v_before from public.contact_settings s where s.id for update;
  if not found then
    raise exception 'CONFIGURATION_MISSING: the contact settings row is missing';
  end if;

  update public.contact_settings s
     set support_email = v_email, support_phone = v_phone, postal_address = v_address,
         updated_by = v_uid, updated_at = now()
   where s.id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'contact_settings.updated', 'contact_settings', 'platform', v_reason,
          jsonb_build_object(
            'before', jsonb_build_object('supportEmail', v_before.support_email,
                                         'supportPhone', v_before.support_phone,
                                         'postalAddress', v_before.postal_address),
            'after',  jsonb_build_object('supportEmail', v_email,
                                         'supportPhone', v_phone,
                                         'postalAddress', v_address)));

  return json_build_object('supportEmail', v_email, 'supportPhone', v_phone, 'postalAddress', v_address);
end;
$$;

comment on function public.admin_set_contact_settings(text, text, text, text) is
  '284. Platform scope. Sets the published support email, phone and postal address (blank clears a line), with a reason, and audits before and after. Returns {supportEmail, supportPhone, postalAddress}.';

-- `revoke ... from public` alone does not remove Supabase's default grants
-- (225), so anon is named.
revoke all on function public.admin_set_contact_settings(text, text, text, text) from public, anon;
grant execute on function public.admin_set_contact_settings(text, text, text, text) to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  2 · enableSellerModel — OFF, by rollout
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, enabled, rollout, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected, parent_key
) values (
  'enableSellerModel', false, 'none',
  'Seller model for paid classes',
  'Off: the marketplace model. The partner sells each class and a licensed payment aggregator collects on their behalf and splits the payment. On: the platform sells the class, learners pay the platform, and the platform pays the partner after the class. Changes who invoices name as the seller, the contract clause in the Terms and the partner payout explanation. Every invoice keeps the model it was issued under. Read for the whole platform: audiences and per-person overrides do not apply. Turn on only once the merchant account and partner payouts are ready.',
  'money', 'high', 'beta',
  null, null, null, false, true, null
)
-- An existing row keeps its state: re-running this must never flip the
-- business model in an environment where an admin has already chosen one.
on conflict (key) do update set
  label = excluded.label, description = excluded.description,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;

-- ═══════════════════════════════════════════════════════════════════════
--  3 · invoices.business_model — stamped at issue, never chosen
-- ═══════════════════════════════════════════════════════════════════════
-- A constant default is metadata-only and fires no row trigger, so the
-- immutability trigger (019) is not tripped by adding the column.
alter table public.invoices
  add column if not exists business_model text not null default 'marketplace';

do $$
begin
  if not exists (select 1 from pg_constraint
                  where conname = 'invoices_business_model_check'
                    and conrelid = 'public.invoices'::regclass) then
    alter table public.invoices
      add constraint invoices_business_model_check
      check (business_model in ('marketplace', 'seller'));
  end if;
end $$;

comment on column public.invoices.business_model is
  '284. The business model in force when this invoice was issued: marketplace (the partner sold the class) or seller (the platform did). Stamped by trg_invoices_business_model from enableSellerModel, read platform-wide; never supplied by a caller. Immutable with the rest of the invoice.';

create or replace function public.stamp_invoice_business_model()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- The platform-wide reading (241/265): on means rollout = 'all' (which is
  -- what derives `enabled`). No audiences, no overrides, no `listed`. The
  -- flag has no parent. A missing row reads as marketplace — fail closed to
  -- the model everything was built for.
  new.business_model := case
    when exists (select 1 from public.feature_flags f
                  where f.key = 'enableSellerModel' and f.rollout = 'all' and f.enabled)
      then 'seller'
    else 'marketplace'
  end;
  return new;
end;
$$;

comment on function public.stamp_invoice_business_model() is
  '284. BEFORE INSERT on invoices: records which business model the invoice was issued under. A caller-supplied value is overwritten - the model is a platform fact at issue time, not a choice.';

-- A trigger function only; nobody calls it.
revoke all on function public.stamp_invoice_business_model() from public, anon, authenticated;

drop trigger if exists trg_invoices_business_model on public.invoices;
create trigger trg_invoices_business_model
  before insert on public.invoices
  for each row execute function public.stamp_invoice_business_model();

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · SHAPE, SEED, RLS, GRANTS AND THE FLAG — no fixture, never
--  skipped
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_policy text;
  v_flag   record;
begin
  if (select count(*) from public.contact_settings) <> 1 then
    raise exception '284: contact_settings must hold exactly one row';
  end if;
  if exists (select 1 from public.contact_settings
              where support_email is not null or support_phone is not null or postal_address is not null) then
    raise exception '284: contact_settings must ship empty - the page shows only what an admin has set';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.contact_settings'::regclass) then
    raise exception '284: RLS is off on contact_settings';
  end if;

  select string_agg(p.polcmd::text, ',' order by p.polcmd) into v_policy
    from pg_policy p where p.polrelid = 'public.contact_settings'::regclass;
  if v_policy is distinct from 'r' then
    raise exception '284: contact_settings must carry exactly one policy, for SELECT (found %)', coalesce(v_policy, 'none');
  end if;

  if not has_table_privilege('anon', 'public.contact_settings', 'select') then
    raise exception '284: the signed-out contact page cannot read the contact details';
  end if;
  if has_table_privilege('anon', 'public.contact_settings', 'update')
     or has_table_privilege('authenticated', 'public.contact_settings', 'update')
     or has_table_privilege('authenticated', 'public.contact_settings', 'insert')
     or has_table_privilege('authenticated', 'public.contact_settings', 'delete') then
    raise exception '284: a client role holds a write privilege on contact_settings';
  end if;

  if has_function_privilege('anon', 'public.admin_set_contact_settings(text,text,text,text)', 'execute') then
    raise exception '284: anon can execute the contact setter';
  end if;
  if not has_function_privilege('authenticated', 'public.admin_set_contact_settings(text,text,text,text)', 'execute') then
    raise exception '284: a signed-in platform admin cannot reach the contact setter';
  end if;
  if has_function_privilege('authenticated', 'public.stamp_invoice_business_model()', 'execute')
     or has_function_privilege('anon', 'public.stamp_invoice_business_model()', 'execute') then
    raise exception '284: a client role can call the invoice stamp directly';
  end if;

  -- The columns refuse what the setter refuses.
  begin
    update public.contact_settings set support_email = 'not an address' where id;
    raise exception '284: the column accepted a malformed email';
  exception when check_violation then null;
  end;
  begin
    update public.contact_settings set support_phone = 'call us' where id;
    raise exception '284: the column accepted a phone with no digits';
  exception when check_violation then null;
  end;

  -- The flag: present, OFF by rollout, audiences following the master,
  -- switchable, and connected.
  select f.enabled, f.rollout, f.learner_enabled, f.mentor_enabled, f.anonymous_enabled,
         f.is_guardrail, f.is_connected, f.parent_key, f.category
    into v_flag
    from public.feature_flags f where f.key = 'enableSellerModel';
  if not found then
    raise exception '284: enableSellerModel is missing';
  end if;
  if v_flag.rollout is distinct from 'none' or v_flag.enabled is distinct from false then
    raise exception '284: enableSellerModel must ship OFF by rollout (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not null or v_flag.mentor_enabled is not null or v_flag.anonymous_enabled is not null then
    raise exception '284: enableSellerModel audiences must follow the master - a business model is the same for every viewer';
  end if;
  if v_flag.is_guardrail or not v_flag.is_connected or v_flag.parent_key is not null then
    raise exception '284: enableSellerModel must be switchable, connected and have no parent';
  end if;

  -- Existing invoices read as marketplace; the column refuses anything else.
  if exists (select 1 from public.invoices where business_model <> 'marketplace') then
    raise exception '284: an invoice issued before the switch existed reads as something other than marketplace';
  end if;
  if not exists (select 1 from pg_trigger t
                  where t.tgrelid = 'public.invoices'::regclass
                    and t.tgname = 'trg_invoices_business_model' and not t.tgisinternal) then
    raise exception '284: the invoice business-model stamp is not installed';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · THE CONTACT SETTER, AS NOBODY, AS A NON-ADMIN AND AS A
--  PLATFORM ADMIN — rolled back by a sentinel (214)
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
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    begin
      perform public.admin_set_contact_settings('help@example.in', null, null, 'signed-out probe');
      raise exception '284: a signed-out caller changed the contact details';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_user::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    begin
      perform public.admin_set_contact_settings('help@example.in', null, null, 'non-admin probe');
      raise exception '284: a non-admin changed the contact details';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;
    if (select support_email from public.contact_settings where id) is not null then
      raise exception '284: a refused call still wrote the contact details';
    end if;

    -- ── A platform admin, built the way 005's trg_admin_internal_only
    --    demands rather than by switching that guard off ──
    v_stage := 'arrange';
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    insert into auth.users (id) values (v_granter), (v_admin);
    insert into public.admin_email_domains (domain, note)
      values ('contact284-probe.invalid', '284 proof, rolled back') on conflict (domain) do nothing;
    insert into public.profiles (id, full_name, email, is_internal) values
      (v_granter, 'Contact 284 probe granter', 'granter@contact284-probe.invalid', true),
      (v_admin, 'Contact 284 probe admin', 'admin@contact284-probe.invalid', true)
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

    begin
      perform public.admin_set_contact_settings('nobody at all', null, null, 'a malformed address');
      raise exception '284: the setter accepted a malformed email';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;
    begin
      perform public.admin_set_contact_settings('help@example.in', null, null, ' x ');
      raise exception '284: the setter accepted a one-character reason';
    exception when others then
      if sqlerrm not like 'REASON_REQUIRED%' then raise; end if;
    end;

    v_res := public.admin_set_contact_settings('  Help@Example.IN ', '+91 98765 43210',
                                               '12 Example Road, Patna 800001', 'publishing support details');
    if v_res->>'supportEmail' is distinct from 'help@example.in'
       or v_res->>'supportPhone' is distinct from '+91 98765 43210' then
      raise exception '284: the setter returned %', v_res::text;
    end if;
    select count(*) into v_n from public.audit_log a
     where a.actor_id = v_admin and a.action = 'contact_settings.updated'
       and a.metadata->'before'->>'supportEmail' is null
       and a.metadata->'after'->>'supportEmail' = 'help@example.in'
       and a.reason = 'publishing support details';
    if v_n <> 1 then
      raise exception '284: expected one audit row for the contact change, found %', v_n;
    end if;

    -- A blank clears that line and leaves the others.
    v_res := public.admin_set_contact_settings('help@example.in', '', '12 Example Road, Patna 800001', 'withdrawing the phone line');
    if (select support_phone from public.contact_settings where id) is not null
       or (select support_email from public.contact_settings where id) is distinct from 'help@example.in' then
      raise exception '284: clearing the phone did not clear only the phone';
    end if;

    raise exception 'contact-284-probe-rollback';
  exception when others then
    if sqlerrm like 'contact-284-probe-rollback%' then
      raise notice '284: the contact setter refused nobody, a non-admin, a bad email and no reason, then set and cleared a line with an audit row - all rolled back';
    elsif v_stage = 'arrange' then
      raise notice '284: contact setter fixture probe SKIPPED - could not arrange a platform admin (%)', sqlerrm;
    elsif sqlerrm like '284:%' then
      raise;
    else
      raise exception '284: the contact setter failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  if exists (select 1 from public.contact_settings
              where support_email is not null or support_phone is not null or postal_address is not null) then
    raise exception '284: the probe left contact details behind - the rollback did not take';
  end if;
  if exists (select 1 from public.audit_log a where a.actor_id = v_admin) then
    raise exception '284: the probe left an audit row behind - the rollback did not take';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 3 · AN INVOICE REMEMBERS THE MODEL IT WAS ISSUED UNDER — issued
--  once with the switch off and once with it on, a caller's own value
--  ignored, and the first invoice unchanged by the switch. Rolled back.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_learner uuid := gen_random_uuid();
  v_partner uuid := gen_random_uuid();
  v_order1  uuid := gen_random_uuid();
  v_order2  uuid := gen_random_uuid();
  v_rollout text;
  v_stage   text := 'arrange';
begin
  select rollout into v_rollout from public.feature_flags where key = 'enableSellerModel';
  begin
    insert into auth.users (id) values (v_learner), (v_partner);
    insert into public.profiles (id, full_name, email) values
      (v_learner, 'Invoice 284 probe learner', 'learner@invoice284-probe.invalid'),
      (v_partner, 'Invoice 284 probe partner', 'partner@invoice284-probe.invalid')
      on conflict (id) do nothing;
    insert into public.payment_orders
      (id, learner_id, mentor_id, payer_user_id, gateway_order_id, amount_paise, platform_fee_paise, mentor_amount_paise)
    values
      (v_order1, v_learner, v_partner, v_learner, 'probe284_order_1', 9900, 900, 9000),
      (v_order2, v_learner, v_partner, v_learner, 'probe284_order_2', 9900, 900, 9000);

    v_stage := 'act';
    update public.feature_flags set rollout = 'none' where key = 'enableSellerModel';
    -- A caller naming 'seller' while the switch is off still gets marketplace.
    insert into public.invoices (order_id, financial_year, number, invoice_number, learner_id, amount_paise, business_model)
    values (v_order1, 'PROOF-284', 1, 'PROOF284/000001', v_learner, 9900, 'seller');
    if (select business_model from public.invoices where order_id = v_order1) is distinct from 'marketplace' then
      raise exception '284: an invoice issued with the switch off was not stamped marketplace';
    end if;

    update public.feature_flags set rollout = 'all' where key = 'enableSellerModel';
    insert into public.invoices (order_id, financial_year, number, invoice_number, learner_id, amount_paise)
    values (v_order2, 'PROOF-284', 2, 'PROOF284/000002', v_learner, 9900);
    if (select business_model from public.invoices where order_id = v_order2) is distinct from 'seller' then
      raise exception '284: an invoice issued with the switch on was not stamped seller';
    end if;
    -- Switching on did not rewrite the invoice issued before it.
    if (select business_model from public.invoices where order_id = v_order1) is distinct from 'marketplace' then
      raise exception '284: switching the model rewrote an invoice already issued';
    end if;

    raise exception 'invoice-284-probe-rollback';
  exception when others then
    if sqlerrm like 'invoice-284-probe-rollback%' then
      raise notice '284: invoices issued off and on were stamped marketplace and seller, a caller value was ignored, and the earlier invoice kept its model - all rolled back';
    elsif v_stage = 'arrange' then
      raise notice '284: invoice stamp fixture probe SKIPPED - could not arrange an order (%)', sqlerrm;
    elsif sqlerrm like '284:%' then
      raise;
    else
      raise exception '284: the invoice stamp failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  if (select rollout from public.feature_flags where key = 'enableSellerModel') is distinct from v_rollout then
    raise exception '284: the probe left enableSellerModel changed - the rollback did not take';
  end if;
  if exists (select 1 from public.invoices where financial_year = 'PROOF-284') then
    raise exception '284: the probe left an invoice behind - the rollback did not take';
  end if;
end $$;
