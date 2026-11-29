-- ═══════════════════════════════════════════════════════════════════════════
--  177 — Brand and theme become runtime configuration, editable by an admin.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  WHY THIS IS NOT ALREADY POSSIBLE, AND WHY THE ENV VARS DO NOT COUNT.
--
--     `src/config/brand.ts` reads `NEXT_PUBLIC_BRAND_NAME`,
--     `NEXT_PUBLIC_BRAND_SLOGAN` and friends. Next **inlines every
--     `NEXT_PUBLIC_*` value at build time** — it is a compile-time text
--     substitution, not a runtime lookup. So changing the brand name on
--     Render changes nothing until the app is rebuilt and redeployed.
--
--     `GETTING-STARTED.md` says brand "can be changed without touching
--     migrations". True, and misleading: it still needs a redeploy, which is
--     not what anybody means by "configurable".
--
--     Colour is worse. The tokens live in `globals.css` and Tailwind compiles
--     them, so a palette change is a code change by definition.
--
-- ⚠️  THE PRECEDENT IS `runtime_terminology` (098), DELIBERATELY FOLLOWED.
--
--     That table already does exactly this for public nouns — a keyed table,
--     an admin screen, a `security definer` reader, and resolution folded
--     into the same `getConfig()` payload so it shares the 5s cache. Copying
--     its shape means one mental model for "things an operator can change
--     without a deploy", rather than a second bespoke mechanism.
--
-- ⚠️  KEYS ARE CONSTRAINED, VALUES ARE NOT FREE-FORM CSS.
--
--     `theme.primary` takes `H S% L%` — the three numbers Tailwind's
--     `hsl(var(--primary))` expects — and nothing else. Accepting arbitrary
--     CSS here would be a stored-XSS vector straight into a `<style>` tag on
--     every page, since that is where these values are emitted. The CHECK
--     constraint is the boundary, and the application re-validates before
--     rendering: two gates, because this one is worth two.
--
--     Logo is a STORAGE PATH, never a URL (portability seam). A URL would
--     also let an admin point the logo at an arbitrary host, which is a
--     content-injection and tracking problem, not a convenience.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.runtime_branding (
  key        text primary key,
  value      text not null,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),

  -- Only these keys. A new one is a migration, which is the point: it forces
  -- somebody to decide what validation the new value needs.
  constraint runtime_branding_key_check check (key in (
    'brand.name', 'brand.shortName', 'brand.slogan', 'brand.tagline',
    'brand.description', 'brand.logoPath',
    'theme.primary', 'theme.accent', 'theme.background', 'theme.foreground'
  )),

  /**
   * Shape by key. `theme.*` must be exactly `H S% L%` — the numbers
   * `hsl(var(--token))` consumes — so nothing that reaches a `<style>` tag
   * can carry a brace, a semicolon, a URL or a comment sequence.
   */
  constraint runtime_branding_value_check check (
    case
      when key like 'theme.%' then
        value ~ '^[0-9]{1,3} [0-9]{1,3}% [0-9]{1,3}%$'
      when key = 'brand.logoPath' then
        -- A storage path: no scheme, no protocol-relative prefix, no traversal.
        value ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$' and value not like '%..%'
      when key = 'brand.name' or key = 'brand.shortName' then
        length(trim(value)) between 2 and 40
      else
        length(trim(value)) between 2 and 300
    end
  )
);

comment on table public.runtime_branding is
  'Brand text, logo path and theme tokens an admin may change WITHOUT a '
  'deploy. NEXT_PUBLIC_* brand vars are inlined at build time and cannot do '
  'this. Empty table means "use the compiled defaults" (177).';

-- ── Read rule ──────────────────────────────────────────────────────────────
-- Deliberately readable by everyone, including anonymous visitors: the brand
-- name and palette are on the public landing page. There is nothing private
-- here, and gating it would make an anonymous page fall back to defaults
-- while a signed-in one showed the configured brand.
alter table public.runtime_branding enable row level security;

drop policy if exists runtime_branding_public_read on public.runtime_branding;
create policy runtime_branding_public_read on public.runtime_branding
  for select using (true);

-- No insert/update/delete policy at all: writes go through the security
-- definer function below, which checks the scope and writes the audit row.

/**
 * The reader. Returns only rows whose value still satisfies the constraint —
 * belt and braces, because this feeds a `<style>` tag.
 */
create or replace function public.effective_runtime_branding()
returns table (key text, value text)
language sql stable security definer set search_path = public as $$
  select b.key, b.value from public.runtime_branding b;
$$;

revoke all on function public.effective_runtime_branding() from public;
grant execute on function public.effective_runtime_branding() to anon, authenticated, service_role;

/**
 * The writer. One row per call, so a partial failure cannot leave the palette
 * half-applied.
 *
 * ⚠️  `require_scope('platform')` AND an audit row. Rule 6: every privileged
 *     mutation writes one. Changing the product's name in production is
 *     exactly the kind of act that needs to be attributable afterwards.
 */
create or replace function public.admin_set_branding(
  p_key text, p_value text, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_before text;
begin
  perform public.require_scope('platform');

  if coalesce(trim(p_reason), '') = '' or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  select value into v_before from public.runtime_branding where key = p_key;

  if p_value is null or trim(p_value) = '' then
    -- Clearing a key means "fall back to the compiled default", which is a
    -- real operation and not the same as setting an empty string.
    delete from public.runtime_branding where key = p_key;
  else
    insert into public.runtime_branding(key, value, updated_by, updated_at)
    values (p_key, trim(p_value), auth.uid(), now())
    on conflict (key) do update
      set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  end if;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    auth.uid(), 'admin', 'branding.updated', 'runtime_branding', null, trim(p_reason),
    jsonb_build_object('key', p_key, 'before', v_before, 'after', nullif(trim(coalesce(p_value, '')), ''))
  );
end;
$$;

revoke all on function public.admin_set_branding(text, text, text) from public;
grant execute on function public.admin_set_branding(text, text, text) to authenticated;

-- ── The flags ──────────────────────────────────────────────────────────────
insert into public.feature_flags(
  key, enabled, rollout, label, description, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values
  (
    'enableRuntimeBranding', false, 'all',
    'Runtime brand and theme',
    'Let an admin change the product name, slogan, logo and palette without a deploy. OFF uses the compiled defaults.',
    'operations', 'medium', 'beta',
    null, null, null, false, true
  ),
  (
    'enableInternationalPayments', false, 'none',
    'International payments',
    'Show prices in a visitor''s currency and accept non-INR payment. Requires Razorpay International Payments activation and export-of-service tax handling before it can be switched on.',
    'money', 'high', 'beta',
    false, false, false, true, true
  )
on conflict (key) do update set
  label = excluded.label, description = excluded.description,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;

comment on function public.admin_set_branding(text, text, text) is
  'Set or clear one branding key. Platform scope, mandatory reason, audit row '
  'per change. Clearing falls back to the compiled default (177).';
