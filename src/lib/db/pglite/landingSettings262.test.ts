/**
 * 262 on real Postgres, as the roles that reach it: the signed-out landing
 * page reads the featured field through the real repository; nobody writes
 * the row directly; the setter refuses a caller without the platform scope.
 * The platform-admin happy path (and its audit row) is 262's own PROOF 2.
 */
import { describe, expect, it } from "vitest";
import { configRepo } from "../repositories/config";
import type { Client } from "../repositories/support";
import { withSession, type SessionContext } from "./instance";
import { PgBridgeQuery } from "./query";

const anon: SessionContext = { role: "anon", userId: null };
const learner: SessionContext = { role: "authenticated", userId: "f2620000-0000-4000-8000-000000000001" };
const BOOT_MS = 240_000;

/** The real repository, its table reads bound to one caller's Postgres session. */
const repoAs = (ctx: SessionContext) =>
  configRepo(async () => ({ from: (t: string) => new PgBridgeQuery(t, async () => ctx) }) as unknown as Client);

async function attempt(ctx: SessionContext, text: string, params: unknown[] = []): Promise<{ rows: unknown[] | null; error: string | null }> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

describe("262 — the landing page's featured field, against real Postgres", () => {
  it("a signed-out visitor reads the seeded 'exam' through the real repository", async () => {
    expect(await repoAs(anon).landingSettings()).toEqual({ featuredCategory: "exam" });
  }, BOOT_MS);

  it("nobody writes the row directly — it does not move, whoever asks", async () => {
    for (const ctx of [anon, learner]) {
      await attempt(ctx, "update public.landing_settings set featured_category = 'tech' where id");
    }
    const { rows } = await attempt(anon, "select featured_category from public.landing_settings where id");
    expect(rows).toEqual([{ featured_category: "exam" }]);
  }, BOOT_MS);

  it("the setter refuses a signed-in caller without the platform scope", async () => {
    const r = await attempt(learner,
      "select public.admin_set_landing_featured_category('tech', 'not mine to change') as r");
    expect(r.error).toMatch(/FORBIDDEN/);
    expect(await repoAs(anon).landingSettings()).toEqual({ featuredCategory: "exam" });
  }, BOOT_MS);
});
