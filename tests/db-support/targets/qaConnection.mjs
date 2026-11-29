/**
 * ONE connection to the Supabase QA database, and the guards that decide
 * whether this process may use it at all.
 *
 * JavaScript, not TypeScript, for one reason: the repository has `pg` but
 * not `@types/pg`, and the connection helper it reuses
 * (`scripts/lib/db-backup.mjs` → `connectPg`) is already JavaScript. `qa.ts`
 * types the narrow surface it uses.
 *
 * ⚠️  REFUSES, BEFORE A SINGLE SCENARIO RUNS, UNLESS ALL OF THESE HOLD:
 *
 *     1. SUPABASE_DB_URL_QA is set (environment, else `.env.local`).
 *     2. Its Supabase project is not production's — compared by project ref
 *        against SUPABASE_URL_PROD and SUPABASE_DB_URL_PROD wherever either
 *        is configured, and the two URLs are not the same string.
 *     3. Its project agrees with SUPABASE_URL_QA, when both name one — a
 *        production DB URL pasted under the QA name fails here.
 *     4. The database itself says so: `public.environment_marker` holds
 *        exactly one row, and it is 'qa'. This is the guard that does not
 *        depend on anybody's .env being right.
 *
 * ⚠️  CONNECTS ONCE. `connectPg` never retries a refused password, because
 *     failed logins count toward a Supabase IP ban. Nothing here retries
 *     anything either: a run that cannot connect fails, and says why.
 *
 * ⚠️  NEVER PRINTS THE URL. It carries the password. Messages name the
 *     variable, never its value.
 */
import pg from "pg";
import { connectPg, envLocal } from "../../../scripts/lib/db-backup.mjs";

/**
 * The project ref a Supabase URL names, or null when it names none we can
 * read. Handles the three shapes in use:
 *   https://<ref>.supabase.co                      (API URL)
 *   postgres://postgres:…@db.<ref>.supabase.co/…   (direct host)
 *   postgres://postgres.<ref>:…@aws-0-….pooler…/…  (pooler: ref in the user)
 */
export function projectRefOf(value) {
  if (!value || typeof value !== "string") return null;
  let u;
  try { u = new URL(value.trim()); } catch { return null; }
  const host = u.hostname.toLowerCase();
  const direct = /^db\.([a-z0-9]{10,40})\.supabase\.co$/.exec(host);
  if (direct) return direct[1];
  const api = /^([a-z0-9]{10,40})\.supabase\.co$/.exec(host);
  if (api) return api[1];
  const pooled = /^postgres\.([a-z0-9]{10,40})$/.exec(decodeURIComponent(u.username || "").toLowerCase());
  if (pooled) return pooled[1];
  return null;
}

/** Shown in logs instead of the ref itself: enough to recognise, not to type. */
const short = (ref) => (ref ? `${ref.slice(0, 4)}…` : "unknown");

export class QaRefused extends Error {}

/**
 * Applies guards 1–3, connects, applies guard 4. Returns the raw `pg`
 * client; the caller owns every statement after that.
 */
export async function openQaConnection(applicationName) {
  const env = { ...envLocal(), ...process.env };
  const url = env.SUPABASE_DB_URL_QA;
  if (!url || !/^postgres(?:ql)?:\/\//i.test(url)) {
    throw new QaRefused("[qa] NOT RUN: SUPABASE_DB_URL_QA is not set (environment or .env.local). This is not a pass.");
  }

  const qaRef = projectRefOf(url);
  const prodUrls = [env.SUPABASE_URL_PROD, env.SUPABASE_DB_URL_PROD].filter(Boolean);
  if (env.SUPABASE_DB_URL_PROD && env.SUPABASE_DB_URL_PROD.trim() === url.trim()) {
    throw new QaRefused("[qa] REFUSED: SUPABASE_DB_URL_QA is identical to SUPABASE_DB_URL_PROD.");
  }
  const prodRefs = prodUrls.map(projectRefOf).filter(Boolean);
  if (qaRef && prodRefs.includes(qaRef)) {
    throw new QaRefused(`[qa] REFUSED: SUPABASE_DB_URL_QA names project ${short(qaRef)}, which is production's.`);
  }
  const apiRef = projectRefOf(env.SUPABASE_URL_QA);
  if (qaRef && apiRef && qaRef !== apiRef) {
    throw new QaRefused(
      `[qa] REFUSED: SUPABASE_DB_URL_QA (${short(qaRef)}) and SUPABASE_URL_QA (${short(apiRef)}) name different projects.`,
    );
  }

  let conn;
  try {
    conn = await connectPg(pg, url, applicationName);
  } catch (e) {
    // connectPg's messages carry the host at most, never the password.
    throw new QaRefused(`[qa] NOT RUN: ${e.message} This is not a pass.`);
  }
  const client = conn.client;

  try {
    await client.query("begin read only");
    let marker;
    try {
      marker = (await client.query("select environment from public.environment_marker")).rows;
    } finally {
      await client.query("rollback");
    }
    if (marker.length !== 1 || marker[0].environment !== "qa") {
      throw new QaRefused(
        `[qa] REFUSED: public.environment_marker says ${JSON.stringify(marker.map((r) => r.environment))}, not exactly ['qa'].`,
      );
    }
  } catch (e) {
    await client.end().catch(() => {});
    if (e instanceof QaRefused) throw e;
    throw new QaRefused(`[qa] REFUSED: could not read public.environment_marker (${e.code ?? ""} ${e.message}).`);
  }

  return {
    client,
    projectRef: short(qaRef),
    // null when the ref comparison ran; otherwise say which guard is carrying the weight.
    prodGuardNote: prodRefs.length > 0
      ? null
      : "SUPABASE_URL_PROD / SUPABASE_DB_URL_PROD are not configured here, so the environment marker alone guards against production",
  };
}
