import { describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * Migration 226: `credentials_of` composes the PUBLIC partner profile, and
 * until 226 it returned revoked credentials too — so a track withdrawn under
 * 145 kept showing on `/mentors/[id]` while the publish gate refused it.
 * Asserted with real rows on real Postgres, as a signed-in stranger, because
 * that is who reads a public profile.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 300_000;

type Q = { query: <T = Record<string, unknown>>(q: string, p?: unknown[]) => Promise<{ rows: T[] }> };

async function become(sql: Q, userId: string) {
  await sql.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId]);
  await sql.query(
    `select set_config('request.jwt.claims',
       json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`,
    [userId],
  );
}

describe("226 - a revoked credential is not shown as one, against real Postgres", () => {
  it("lists the live credential and omits the revoked one, without deleting it", async () => {
    const r = await withSession(service, async (sql) => {
      const { rows: tracks } = await sql.query<{ key: string }>(
        `select key from public.verticals where enabled and key <> 'general' order by key limit 2`,
      );
      const [live, revoked] = [tracks[0]?.key, tracks[1]?.key];
      if (!live || !revoked) throw new Error("fewer than two enabled tracks to tell apart");

      const { rows: ids } = await sql.query<{ p: string; s: string }>(
        `select gen_random_uuid() p, gen_random_uuid() s`,
      );
      const partner = ids[0]!.p;
      const stranger = ids[0]!.s;
      await sql.query(`insert into auth.users (id) values ($1), ($2)`, [partner, stranger]);
      await sql.query(
        `insert into public.profiles (id, full_name) values ($1,'226 partner'), ($2,'226 stranger')
         on conflict (id) do update set full_name = excluded.full_name`,
        [partner, stranger],
      );
      await sql.query(
        `insert into public.role_memberships (user_id, role, status) values ($1,'mentor','active')
         on conflict (user_id, role) do nothing`,
        [partner],
      );
      await sql.query(
        `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class, revoked_at)
         values ($1, $2, '226 live title', 'document', null),
                ($1, $3, '226 revoked title', 'document', now())`,
        [partner, live, revoked],
      );

      await become(sql, stranger);
      const { rows } = await sql.query<{ c: Array<{ domain: string; verified_title: string }> }>(
        `select public.credentials_of($1) as c`,
        [partner],
      );
      const { rows: kept } = await sql.query<{ n: number }>(
        `select count(*)::int as n from public.mentor_credentials where user_id = $1`,
        [partner],
      );
      return { shown: rows[0]!.c, kept: kept[0]!.n, live, revoked };
    });

    expect(r.shown.map((c) => c.domain)).toEqual([r.live]);
    expect(r.shown.some((c) => c.verified_title === "226 revoked title")).toBe(false);
    // History is kept: 226 hides a revoked row, it never deletes one.
    expect(r.kept).toBe(2);
  }, BOOT_MS);
});
