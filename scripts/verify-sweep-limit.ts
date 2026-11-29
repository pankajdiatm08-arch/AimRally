/**
 * Would the function sweep catch the 125 defect — `admin_set_flag_rollout`
 * writing an invalid `flag_audit.scope` and raising 23514?
 *
 * Reasoning says no, for two independent reasons. Reasoning is also what
 * produced three wrong claims today, so this measures instead.
 *
 * `.ts` run through tsx, not `.mjs`: Node's ESM loader will not import a
 * `.ts` module from a plain `.mjs` entry point and fails with "does not
 * provide an export named …", which looks like a missing export.
 */
import { pglite, withSession, type SessionContext } from "../src/lib/db/pglite/instance";

const service: SessionContext = { role: "service_role", userId: null };

type Outcome = { code: string; message?: string };

async function attempt(ctx: SessionContext, sqlText: string): Promise<Outcome> {
  try {
    return await withSession(ctx, async (sql) => {
      await sql.query(sqlText);
      return { code: "none" };
    });
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { code: err.code ?? "?", message: String(err.message ?? e).split("\n")[0] };
  }
}

async function main(): Promise<void> {
  // Read before the first `pglite()` call, which is when `boot()` reads them.
  process.env.PGLITE_SEED_CSV = "1";
  process.env.MOCK_DATA_DIR = "mock-data";
  const db = await pglite();

  const admin = await withSession(service, async (sql) => {
    const r = await sql.query<{ id: string }>(
      `select p.id from public.profiles p
         join public.role_memberships m on m.user_id = p.id and m.role='admin' and m.status='active'
        where p.is_internal = true order by p.id limit 1`,
    );
    return r.rows[0]?.id ?? null;
  });
  console.log(`  admin found: ${admin}`);
  if (!admin) {
    console.error("  no admin — cannot test a scope-gated function");
    process.exit(1);
  }

  // Reintroduce 125's defect in the running database only. Nothing on disk
  // is touched, so there is no migration to restore.
  /**
   * On the BOOT connection, not through `withSession`. That helper does
   * `set local role service_role`, and `service_role` does not own the
   * table — the ALTER fails with `aclcheck_error` in `aclchk.c`, which reads
   * like a bug in this script rather than a role problem.
   */
  await db.exec(`
    alter table public.flag_audit drop constraint if exists flag_audit_scope_check;
    alter table public.flag_audit add constraint flag_audit_scope_check
      check (scope in ('flag','vertical','flag_learner','flag_mentor','flag_anonymous','flag_user'));
  `);
  console.log("  reintroduced 125's defect (dropped 'flag_rollout' from the CHECK)");

  const asAdmin: SessionContext = { role: "authenticated", userId: admin };

  const synthetic = await attempt(
    asAdmin,
    `select * from public.admin_set_flag_rollout('probe'::text,'probe'::text,'probe'::text)`,
  );
  console.log(`\n  SYNTHETIC args — exactly what the sweep sends:`);
  console.log(`    ${synthetic.code}  ${synthetic.message ?? ""}`);

  const real = await attempt(
    asAdmin,
    `select * from public.admin_set_flag_rollout('enableFullSelfEditing'::text,'none'::text,'a real reason'::text)`,
  );
  console.log(`\n  VALID args — what a person sends:`);
  console.log(`    ${real.code}  ${real.message ?? ""}`);

  console.log(
    `\n  verdict: the sweep ${synthetic.code === "23514" ? "WOULD" : "would NOT"} have caught it.` +
      `\n           A real call ${real.code === "23514" ? "DOES" : "does not"} hit the constraint.`,
  );
  process.exit(0);
}

void main();
