/**
 * Every public function on the real Supabase project, called as four roles,
 * classified by SQLSTATE — in resumable batches.
 *
 * ⚠️  WHY BATCHED. The first attempt ran for an hour with no output and had
 *     to be killed: 2,640 round trips to Sydney over a link that dropped
 *     four times during the migration run alone, and a script that only
 *     printed at the end. A sweep that cannot finish reports nothing.
 *
 *     So: progress after every batch, state written to disk, and a restart
 *     skips what is already done. Interrupt it freely.
 *
 * ⚠️  `statement_timeout` IS 3s. Some of these functions do real work when
 *     handed nulls; without a cap a single one can stall the sweep. 3s is
 *     far longer than resolution needs, which is all this is testing.
 *
 * STRUCTURAL (the function can never work — the findings):
 *   42883 undefined_function  42P01 undefined_table   42703 undefined_column
 *   42601 syntax_error        42P02 undefined_parameter
 *   42704 undefined_object    42P17 invalid_object_definition
 *   42702 ambiguous_column
 * Everything else is the function running and declining, which is correct.
 *
 * Usage:  node scripts/_tmp-fn-sweep.mjs [--batch 25] [--reset]
 */
import pg from "pg";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const BATCH = Number(argOf("batch", 25));
const STATE = join(process.cwd(), ".fn-sweep-state.json");
if (args.includes("--reset") && existsSync(STATE)) writeFileSync(STATE, JSON.stringify({ done: [], structural: [], behavioural: 0 }));

const STRUCTURAL = new Set(["42883", "42P01", "42703", "42601", "42P02", "42704", "42P17", "42702", "0A000", "0A000"]);

/**
 * No inline fallback. This file was promoted from a scratch script that
 * carried a real QA connection string, password and all — which the release
 * secret scan caught on its way into an archive. A default that is convenient
 * for one machine is a credential on everybody else's.
 */
const URL_ = process.env.SUPABASE_DB_URL_QA ?? process.argv.find((a) => a.startsWith("postgresql://"));
if (!URL_) {
  console.error("\n  Set SUPABASE_DB_URL_QA, or pass the connection string as an argument.\n");
  process.exit(1);
}

const state = existsSync(STATE)
  ? JSON.parse(readFileSync(STATE, "utf8"))
  : { done: [], structural: [], behavioural: 0 };
const done = new Set(state.done);

async function connect() {
  const c = new pg.Client({
    connectionString: URL_, ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 30_000, query_timeout: 10_000,
  });
  c.on("error", () => {});
  await c.connect();
  await c.query("set statement_timeout = 3000");
  return c;
}
let client = await connect();

const { rows: fns } = await client.query(`
  select p.oid, p.proname as name, pg_get_function_identity_arguments(p.oid) as args
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prokind in ('f','p')
  order by p.proname, p.oid
`);

const pending = fns.filter((f) => !done.has(`${f.oid}`));
console.log(`  ${fns.length} function(s); ${done.size} already swept, ${pending.length} to go\n`);

const ROLES = ["postgres", "anon", "authenticated", "service_role"];
const TRANSPORT = ["ECONNRESET", "EPIPE", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN"];

/** Returns null on success, {transport:true} if the link died, else {code}. */
async function run(sql) {
  try { await client.query(sql); return null; }
  catch (e) {
    const transport = TRANSPORT.includes(e.code) ||
      /Connection terminated|server closed|timeout exceeded/i.test(String(e.message));
    if (transport) {
      try { await client.end(); } catch { /* gone */ }
      for (let i = 0; i < 8; i++) {
        try { client = await connect(); return { transport: true }; }
        catch { await new Promise((r) => setTimeout(r, 4000)); }
      }
      throw new Error("could not reconnect after 8 attempts");
    }
    return { code: e.code ?? "", message: String(e.message) };
  }
}

function placeholders(argSpec) {
  if (!argSpec) return "";
  return argSpec.split(",").map((raw) => {
    let t = raw.trim().replace(/^(in|out|inout|variadic)\s+/i, "");
    // Identity arguments include NAMES ("p_id uuid"); casting to the name
    // is a syntax error and silently invalidates the whole sweep.
    t = t.replace(/^"?[A-Za-z_][\w$]*"?\s+(?=[A-Za-z_"])/, "");
    return `null::${t}`;
  }).join(", ");
}

let sinceSave = 0;
for (let i = 0; i < pending.length; i += BATCH) {
  const slice = pending.slice(i, i + BATCH);
  for (const fn of slice) {
    const call = `select public."${fn.name.replace(/"/g, '""')}"(${placeholders(fn.args)})`;
    for (const role of ROLES) {
      const b = await run("begin");
      if (b?.transport) continue;
      if (role !== "postgres") await run(`set local role ${role}`);
      const err = await run(call);
      if (err && !err.transport) {
        if (STRUCTURAL.has(err.code)) {
          state.structural.push({ fn: fn.name, role, code: err.code, msg: err.message.slice(0, 120) });
        } else state.behavioural++;
      }
      await run("rollback");
    }
    state.done.push(`${fn.oid}`);
    sinceSave++;
  }
  writeFileSync(STATE, JSON.stringify(state));
  const pct = ((state.done.length / fns.length) * 100).toFixed(0);
  console.log(`  ${String(state.done.length).padStart(3)}/${fns.length} (${pct}%)  structural so far: ${state.structural.length}`);
  sinceSave = 0;
}

console.log(`\n  swept ${state.done.length} function(s) x ${ROLES.length} roles`);
console.log(`  ${state.behavioural} behavioural refusal(s)`);
console.log(`  ${state.structural.length} STRUCTURAL failure(s)\n`);

const seen = new Map();
for (const s of state.structural) {
  const k = `${s.fn}|${s.code}`;
  if (!seen.has(k)) seen.set(k, { ...s, roles: [] });
  seen.get(k).roles.push(s.role);
}
for (const s of seen.values()) {
  console.log(`  ${s.code}  ${s.fn}  [${s.roles.join(", ")}]`);
  console.log(`        ${s.msg}`);
}

try { await client.end(); } catch { /* closed */ }
process.exitCode = state.structural.length ? 1 : 0;
