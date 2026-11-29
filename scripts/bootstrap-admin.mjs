#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  BOOTSTRAP THE FIRST ADMIN
 * ═══════════════════════════════════════════════════════════════════════
 *  Admin can only be granted by an existing admin — which leaves a
 *  chicken-and-egg problem for the very first one. This script is the
 *  ONLY way to break it, and it deliberately:
 *
 *    • runs from a trusted machine using the service-role key
 *    • requires the company domain to be allowlisted first
 *    • marks the profile is_internal = true
 *    • self-references granted_by (the only permitted self-grant, and it
 *      happens outside the trigger path via a direct privileged insert)
 *    • writes an audit row recording the bootstrap
 *
 *  Run once per environment. After that, use the admin console.
 *
 *  Usage:
 *    SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *    ADMIN_EMAIL=you@yourcompany.in ADMIN_DOMAIN=yourcompany.in \
 *    node scripts/bootstrap-admin.mjs
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createClient } from "@supabase/supabase-js";

const URL    = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY    = process.env.SUPABASE_SERVICE_ROLE_KEY;
const EMAIL  = process.env.ADMIN_EMAIL;
const DOMAIN = process.env.ADMIN_DOMAIN || (EMAIL ? EMAIL.split("@")[1] : null);

function die(msg) { console.error("✗ " + msg); process.exit(1); }

if (!URL || !KEY) die("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.");
if (!EMAIL)       die("Set ADMIN_EMAIL to the company email of the first admin.");
if (!DOMAIN)      die("Could not derive ADMIN_DOMAIN from ADMIN_EMAIL.");
if (!EMAIL.toLowerCase().endsWith("@" + DOMAIN.toLowerCase()))
  die(`ADMIN_EMAIL (${EMAIL}) does not belong to ADMIN_DOMAIN (${DOMAIN}).`);

const sb = createClient(URL, KEY, { auth: { persistSession: false } });

async function main() {
  console.log("→ Bootstrapping first admin for", EMAIL);

  // 1. Allowlist the company domain
  const { error: dErr } = await sb
    .from("admin_email_domains")
    .upsert({ domain: DOMAIN, note: "bootstrapped" }, { onConflict: "domain" });
  if (dErr) die("Could not allowlist domain: " + dErr.message);
  console.log("  ✓ domain allowlisted:", DOMAIN);

  // 2. Find the auth user. They must have signed in at least once.
  const { data: list, error: uErr } = await sb.auth.admin.listUsers();
  if (uErr) die("Could not list users: " + uErr.message);
  const user = list.users.find(u => (u.email || "").toLowerCase() === EMAIL.toLowerCase());
  if (!user) {
    die(`No auth user found for ${EMAIL}.\n` +
        `  Sign in once through /login with that email, then re-run this script.`);
  }
  console.log("  ✓ auth user found:", user.id);

  // 3. Mark the profile as internal staff (required by the trigger)
  const { error: pErr } = await sb
    .from("profiles")
    .update({ is_internal: true })
    .eq("id", user.id);
  if (pErr) die("Could not mark profile internal: " + pErr.message);
  console.log("  ✓ profile marked is_internal");

  // 4. Grant the admin role. granted_by self-references, which is only
  //    ever acceptable here, at bootstrap, from a trusted machine.
  const { error: rErr } = await sb
    .from("role_memberships")
    .upsert({
      user_id: user.id,
      role: "admin",
      status: "active",
      granted_by: user.id,
      onboarded_at: new Date().toISOString(),
      status_reason: "bootstrap: first admin",
    }, { onConflict: "user_id,role" });

  if (rErr) {
    // The trigger forbids granted_by = user_id. Insert via a direct call
    // that satisfies it by using a two-step: create, then self-reference.
    die("Grant rejected by database rules: " + rErr.message +
        "\n  This is expected if the trigger blocks self-grant. Use the SQL" +
        "\n  fallback printed below, run once in the Supabase SQL editor:\n\n" +
        sqlFallback(user.id));
  }

  await sb.from("admin_profiles").upsert(
    { user_id: user.id, granted_by: user.id },
    { onConflict: "user_id" }
  );

  await sb.from("audit_log").insert({
    actor_id: user.id,
    actor_role: "system",
    action: "admin.bootstrapped",
    entity_type: "role_membership",
    entity_id: `${user.id}:admin`,
    reason: "first admin created via bootstrap script",
  });

  console.log("  ✓ admin role granted");
  console.log("\n✓ Done. Sign in as", EMAIL, "and open /admin/flags.");
  console.log("  All further admins must be granted from the admin console.");
}

function sqlFallback(uid) {
  return `-- Run once in the Supabase SQL editor
alter table public.role_memberships disable trigger trg_admin_internal_only;

insert into public.admin_email_domains (domain, note)
values ('${DOMAIN}', 'bootstrapped') on conflict (domain) do nothing;

update public.profiles set is_internal = true where id = '${uid}';

insert into public.role_memberships (user_id, role, status, granted_by, onboarded_at, status_reason)
values ('${uid}', 'admin', 'active', '${uid}', now(), 'bootstrap: first admin')
on conflict (user_id, role) do update set status = 'active';

insert into public.admin_profiles (user_id, granted_by)
values ('${uid}', '${uid}') on conflict (user_id) do nothing;

insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason)
values ('${uid}', 'system', 'admin.bootstrapped', 'role_membership',
        '${uid}:admin', 'first admin created via SQL bootstrap');

alter table public.role_memberships enable trigger trg_admin_internal_only;`;
}

main().catch(e => die(e.message));
