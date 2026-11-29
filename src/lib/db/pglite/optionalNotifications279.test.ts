/**
 * 279 on real Postgres: the master for optional notifications ships ON and
 * connected, and `feature_flag_for_user` — the resolver `notify()` calls,
 * as the service role, for the recipient — answers ON for it, and OFF once
 * the console's kill switch (`rollout = 'none'`) is written.
 */
import { describe, expect, it } from "vitest";
import { pglite, withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const RECIPIENT = "f2790000-0000-4000-8000-000000000001";
const BOOT_MS = 240_000;

describe("279 — enableOptionalNotifications, against real Postgres", () => {
  it("ships ON (rollout 'all', so `enabled` is derived true), connected, audiences inherited, no parent", async () => {
    const { rows } = await withSession(service, (sql) => sql.query(
      `select rollout, enabled, is_connected, learner_enabled, mentor_enabled, anonymous_enabled,
              parent_key, category, is_guardrail
         from public.feature_flags where key = 'enableOptionalNotifications'`));
    expect(rows).toEqual([{
      rollout: "all", enabled: true, is_connected: true,
      learner_enabled: null, mentor_enabled: null, anonymous_enabled: null,
      parent_key: null, category: "support", is_guardrail: false,
    }]);
  }, BOOT_MS);

  it("the per-recipient resolver answers ON with no session of the recipient's own", async () => {
    const { rows } = await withSession(service, (sql) => sql.query(
      "select enabled, source from public.feature_flag_for_user('enableOptionalNotifications', $1::uuid, null)", [RECIPIENT]));
    expect(rows).toEqual([{ enabled: true, source: "master" }]);
  }, BOOT_MS);

  it("rollout 'none' is the off switch the resolver honours — rolled back after", async () => {
    const db = await pglite();
    let seen: unknown[] = [];
    await db.transaction(async (tx) => {
      await tx.query("update public.feature_flags set rollout = 'none' where key = 'enableOptionalNotifications'");
      await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "service_role" })]);
      seen = (await tx.query("select enabled, source from public.feature_flag_for_user('enableOptionalNotifications', $1::uuid, null)", [RECIPIENT])).rows;
      await tx.rollback();
    }).catch(() => undefined);
    expect(seen).toEqual([{ enabled: false, source: "master_off" }]);

    const { rows } = await withSession(service, (sql) => sql.query(
      "select rollout from public.feature_flags where key = 'enableOptionalNotifications'"));
    expect(rows).toEqual([{ rollout: "all" }]);
  }, BOOT_MS);
});
