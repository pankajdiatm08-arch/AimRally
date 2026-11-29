#!/usr/bin/env node
/**
 * Direct QA proof for the private external-classroom boundary.
 *
 * This is intentionally a database-role probe rather than a browser mock:
 * Supabase grants are what prevent a learner from calling a raw URL resolver
 * directly. Every mutation lives inside one rolled-back transaction, so the
 * test link and temporary flag rollout never persist in QA.
 */
import pg from "pg";
import dns from "node:dns";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

function envLocal() {
  const path = join(process.cwd(), ".env.local");
  if (!existsSync(path)) return {};
  const entries = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (match) entries[match[1]] = match[2].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  }
  return entries;
}

const rawUrl = process.env.SUPABASE_DB_URL_QA ?? envLocal().SUPABASE_DB_URL_QA ?? "";
if (!/^postgres(?:ql)?:\/\//i.test(rawUrl)) {
  console.error("NOT RUN: SUPABASE_DB_URL_QA is not configured.");
  process.exit(2);
}

const parsedUrl = new URL(rawUrl);
let host = parsedUrl.hostname;
let servername;
if (!/^[\d.]+$/.test(host) && !host.includes(":")) {
  try {
    const [ipv6] = await dns.promises.resolve6(host);
    if (ipv6) {
      servername = host;
      host = ipv6;
    }
  } catch {
    // A normal IPv4/pooler hostname is still valid.
  }
}

const client = new pg.Client({
  host,
  port: Number(parsedUrl.port || 5432),
  user: decodeURIComponent(parsedUrl.username),
  password: decodeURIComponent(parsedUrl.password),
  database: parsedUrl.pathname.replace(/^\//, "") || "postgres",
  ssl: { rejectUnauthorized: false, ...(servername ? { servername } : {}) },
  connectionTimeoutMillis: 20_000,
});

const result = { passed: 0, failed: 0, skipped: 0 };
function check(label, condition, detail = "") {
  if (condition) {
    result.passed += 1;
    console.log(`PASS  ${label}`);
  } else {
    result.failed += 1;
    console.log(`FAIL  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function one(sql, values = []) {
  return (await client.query(sql, values)).rows[0] ?? null;
}

async function asAuthenticated(userId, fn) {
  await client.query("set local role authenticated");
  await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
  await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
  await client.query("select set_config('request.jwt.claim.role', 'authenticated', true)");
  try {
    return await fn();
  } finally {
    await client.query("reset role");
  }
}

async function asService(fn) {
  await client.query("set local role service_role");
  try {
    return await fn();
  } finally {
    await client.query("reset role");
  }
}

async function errorMessage(fn) {
  await client.query("savepoint classroom_probe");
  try {
    await fn();
    await client.query("release savepoint classroom_probe");
    return null;
  } catch (error) {
    await client.query("rollback to savepoint classroom_probe");
    return error instanceof Error ? error.message : String(error);
  }
}

try {
  await client.connect();
  await client.query("begin");

  const fixture = await one(`
    select s.id as session_id, s.mentor_id, p.user_id as learner_id
      from public.sessions s
      join public.session_participants p
        on p.session_id = s.id and p.seat_status = 'confirmed'
     where s.status in ('scheduled', 'confirmed')
       and public.is_verified_mentor(s.mentor_id)
     order by s.scheduled_at asc
     limit 1
  `);

  if (!fixture) {
    result.skipped += 1;
    console.log("SKIP  QA has no scheduled class with a verified mentor and confirmed learner.");
  } else {
    const googleUrl = "https://meet.google.com/abc-defg-hij?authuser=0";

    const off = await asAuthenticated(fixture.mentor_id, () => errorMessage(() =>
      client.query("select public.upsert_session_external_delivery($1, 'google_meet', $2, 40)", [fixture.session_id, googleUrl])
    ));
    check("flag OFF rejects external-link creation", Boolean(off?.includes("FEATURE_DISABLED")), off ?? "unexpected success");

    await client.query(`
      update public.feature_flags
         set enabled = true, rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = false
       where key = 'enableExternalMeetingHandoff'
    `);

    const created = await asAuthenticated(fixture.mentor_id, () => one(
      "select public.upsert_session_external_delivery($1, 'google_meet', $2, 40) as j",
      [fixture.session_id, googleUrl],
    ));
    const createdData = created?.j ?? {};
    check(
      "verified mentor can create a 40-minute manual Google Meet setup",
      createdData.configured === true
        && createdData.provider === "google_meet"
        && createdData.host === "meet.google.com"
        && createdData.time_limit_minutes === 40,
      JSON.stringify(createdData),
    );
    check("creation response never contains the bearer URL", !("join_url" in createdData) && !("url" in createdData));

    const storedOnPublicSession = await one("select meeting_link from public.sessions where id = $1", [fixture.session_id]);
    check("manual setup does not write a provider URL to public sessions.meeting_link", storedOnPublicSession?.meeting_link == null);

    const learnerStatus = await asAuthenticated(fixture.learner_id, () => one(
      "select public.session_external_delivery_status($1) as j",
      [fixture.session_id],
    ));
    const learnerData = learnerStatus?.j ?? {};
    check(
      "confirmed learner receives safe provider/time metadata only",
      learnerData.configured === true
        && learnerData.time_limit_minutes === 40
        && !("join_url" in learnerData)
        && !("url" in learnerData),
      JSON.stringify(learnerData),
    );

    const privileges = await one(`
      select
        has_function_privilege('authenticated', 'public.session_external_delivery_for_server(uuid)', 'execute') as authenticated,
        has_function_privilege('anon', 'public.session_external_delivery_for_server(uuid)', 'execute') as anon,
        has_function_privilege('service_role', 'public.session_external_delivery_for_server(uuid)', 'execute') as service
    `);
    check(
      "raw URL resolver is service-role-only",
      privileges?.authenticated === false && privileges?.anon === false && privileges?.service === true,
      JSON.stringify(privileges),
    );

    const hostile = await asAuthenticated(fixture.mentor_id, () => errorMessage(() =>
      client.query(
        "select public.upsert_session_external_delivery($1, 'zoom', $2, 40)",
        [fixture.session_id, "https://evil\\zoom.us/j/not-a-zoom-room"],
      )
    ));
    check("backslash-authority open-redirect URL is rejected", Boolean(hostile?.includes("VALIDATION_FAILED")), hostile ?? "unexpected success");

    const unopened = await asService(() => errorMessage(() =>
      client.query("select public.session_external_delivery_for_server($1)", [fixture.session_id])
    ));
    check("server resolver refuses a link before the class room is open", Boolean(unopened?.includes("ROOM_NOT_OPEN")), unopened ?? "unexpected success");
  }
} catch (error) {
  result.failed += 1;
  console.error(`FAIL  probe infrastructure — ${error instanceof Error ? error.message : String(error)}`);
} finally {
  await client.query("rollback").catch(() => undefined);
  await client.end().catch(() => undefined);
}

console.log(`\n${result.passed} passed · ${result.failed} failed · ${result.skipped} skipped`);
process.exit(result.failed > 0 ? 1 : result.passed === 0 ? 3 : 0);
