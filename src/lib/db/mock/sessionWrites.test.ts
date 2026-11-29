import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import { MockQuery } from "./query";
import { SERVICE_CONTEXT, type RlsContext } from "./rls";
import { MockStore } from "./store";
import {
  SESSION_PROTECTED_COLUMNS, sessionInsertProtected, sessionProtectedChanges,
} from "./sessionWrites";

/**
 * 256 — a client never writes a class's state columns directly.
 *
 * What the mock can show: its request client is refused exactly the columns
 * migration 256 protects, and its service client and its RPC mirrors are
 * not. What it cannot: that Postgres does the same through REST — that is
 * `pglite/deliveryAndSessionWrites.test.ts`, as a real `authenticated` role.
 */
const SQL = readFileSync(
  join(process.cwd(), "supabase", "migrations",
    "256_a_class_changes_state_only_through_its_own_actions.sql"),
  "utf8",
);

const MENTOR = "00000000-0000-0000-0000-0000000000b1";
const partner: RlsContext = { uid: MENTOR, isAdmin: false, scopes: [], serviceRole: false };
const signedOut: RlsContext = { uid: null, isAdmin: false, scopes: [], serviceRole: false };

function fresh(): MockStore {
  // Ephemeral: nothing reaches a CSV.
  const store = new MockStore(false, true);
  store.rows("sessions").push({
    id: "s1", mentor_id: MENTOR, title: "Class", status: "scheduled", vertical_key: "bpsc",
    scheduled_at: "2026-10-20T10:00:00.000Z", duration_minutes: 60,
    price_paise: 49900, visibility: "public", reschedule_count: 0,
    mentor_joined_at: null, completed_at: null,
  });
  // 260. Verified in BPSC; an SSC credential that was revoked (145).
  store.rows("role_memberships").push({ user_id: MENTOR, role: "mentor", status: "active" });
  store.rows("mentor_credentials").push(
    { user_id: MENTOR, domain: "bpsc", verified_title: "BPSC 2024 Mains", revoked_at: null },
    { user_id: MENTOR, domain: "ssc", verified_title: "SSC CGL 2023", revoked_at: "2026-10-01T00:00:00.000Z" },
  );
  return store;
}
const as = (store: MockStore, ctx: RlsContext) =>
  new MockQuery(store, "sessions", async () => ctx);

describe("the protected list is the one migration 256 ships", () => {
  it("matches session_protected_columns() column for column", () => {
    const body = /function public\.session_protected_columns\(\)[\s\S]*?array\[([\s\S]*?)\]::text\[\]/.exec(SQL)?.[1] ?? "";
    const fromSql = [...body.replace(/--[^\n]*/g, "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
    expect(fromSql.length, "parsed the SQL list").toBeGreaterThan(10);
    expect([...SESSION_PROTECTED_COLUMNS].sort()).toEqual(fromSql);
  });
});

describe("the pure checks agree with the 256 proof block", () => {
  it("names only the protected columns a patch changes", () => {
    const row = { status: "scheduled", title: "A", price_paise: 9900 };
    expect(sessionProtectedChanges(row, { status: "live" })).toEqual(["status"]);
    expect(sessionProtectedChanges(row, { title: "B" })).toEqual([]);
    expect(sessionProtectedChanges(row, { status: "scheduled", price_paise: 9900 })).toEqual([]);
    expect(sessionProtectedChanges(row, { price_paise: 100, mentor_id: "x" })).toEqual(["mentor_id", "price_paise"]);
  });

  it("lets a new class be a plan and nothing more", () => {
    expect(sessionInsertProtected({ status: "scheduled", reschedule_count: 0, mentor_joined_at: null })).toEqual([]);
    expect(sessionInsertProtected({ title: "no status given" })).toEqual([]);
    expect(sessionInsertProtected({ status: "completed" })).toEqual(["status"]);
    expect(sessionInsertProtected({ status: "scheduled", completed_at: "2026-10-01T00:00:00Z", reschedule_count: 3 }))
      .toEqual(["completed_at", "reschedule_count"]);
  });
});

describe("the mock's direct-write path refuses the same columns", () => {
  it("refuses a partner moving their own class to completed, and changes nothing", async () => {
    const store = fresh();
    const r = await as(store, partner).update({ status: "completed" }).eq("id", "s1");
    expect(r.error?.message).toMatch(/^SESSION_FIELD_PROTECTED: status /);
    expect(store.rows("sessions")[0]!.status).toBe("scheduled");
  });

  it("refuses the clock, the evidence and the money, one column at a time", async () => {
    for (const patch of [
      { scheduled_at: "2026-10-01T10:00:00.000Z" }, { duration_minutes: 5 },
      { mentor_joined_at: "2026-10-20T10:00:00.000Z" }, { price_paise: 100 },
      { reschedule_count: 0, flagged_for_review_at: "2026-10-20T10:00:00.000Z" },
    ]) {
      const store = fresh();
      const r = await as(store, partner).update(patch).eq("id", "s1");
      expect(r.error?.message, JSON.stringify(patch)).toMatch(/^SESSION_FIELD_PROTECTED/);
    }
  });

  it("refuses a signed-out caller too", async () => {
    const r = await as(fresh(), signedOut).update({ status: "live" }).eq("id", "s1");
    expect(r.error?.message).toMatch(/^SESSION_FIELD_PROTECTED/);
  });

  it("still lets a partner change what is not protected", async () => {
    const store = fresh();
    const r = await as(store, partner).update({ title: "Renamed", status: "scheduled" }).eq("id", "s1");
    expect(r.error).toBeNull();
    expect(store.rows("sessions")[0]!.title).toBe("Renamed");
  });

  it("lets the app's own insert through and refuses one that arrives with an outcome", async () => {
    const store = fresh();
    const ok = await as(store, partner).insert({ id: "s2", mentor_id: MENTOR, title: "New", status: "scheduled", vertical_key: "bpsc" });
    expect(ok.error).toBeNull();
    const bad = await as(store, partner).insert({ id: "s3", mentor_id: MENTOR, title: "Done", status: "completed", vertical_key: "bpsc" });
    expect(bad.error?.message).toMatch(/^SESSION_FIELD_PROTECTED: status /);
    expect(store.rows("sessions").some((s) => s.id === "s3")).toBe(false);
  });

  it("does not touch the service client — the platform acting on its own behalf", async () => {
    const store = fresh();
    const r = await as(store, SERVICE_CONTEXT).update({ status: "confirmed" }).eq("id", "s1");
    expect(r.error).toBeNull();
    expect(store.rows("sessions")[0]!.status).toBe("confirmed");
  });
});

/**
 * 260 — a class is published only in a track its partner is verified in.
 * The mock's direct insert path (what `sessionsRepo.create` uses) now asks
 * the same question `assert_can_publish_in` (129) asks.
 */
describe("260 — the direct insert path publishes only in a verified track", () => {
  const OTHER = "00000000-0000-0000-0000-0000000000c9";
  const notAPartner: RlsContext = { uid: OTHER, isAdmin: false, scopes: [], serviceRole: false };
  const newClass = (id: string, track: string, mentorId = MENTOR) =>
    ({ id, mentor_id: mentorId, title: `Class in ${track}`, status: "scheduled", vertical_key: track });

  it("refuses a BPSC-verified partner publishing in a track they hold no credential for", async () => {
    const store = fresh();
    const r = await as(store, partner).insert(newClass("s-sdet", "sdet"));
    expect(r.error?.message).toBe("NOT_VERIFIED_IN_DOMAIN: you are not verified in sdet");
    expect(store.rows("sessions").some((s) => s.id === "s-sdet")).toBe(false);
  });

  it("does not count a revoked credential", async () => {
    const r = await as(fresh(), partner).insert(newClass("s-ssc", "ssc"));
    expect(r.error?.message).toMatch(/^NOT_VERIFIED_IN_DOMAIN/);
  });

  it("allows the partner's own track, and the open `general` track", async () => {
    const store = fresh();
    expect((await as(store, partner).insert(newClass("s-bpsc", "bpsc"))).error).toBeNull();
    expect((await as(store, partner).insert(newClass("s-gen", "general"))).error).toBeNull();
  });

  it("refuses `general` to somebody who is not a partner at all", async () => {
    const r = await as(fresh(), notAPartner).insert(newClass("s-x", "general", OTHER));
    expect(r.error?.message).toBe("VERIFICATION_REQUIRED");
  });

  it("refuses a class in somebody else's name", async () => {
    const r = await as(fresh(), notAPartner).insert(newClass("s-y", "bpsc", MENTOR));
    expect(r.error?.message).toMatch(/^FORBIDDEN/);
  });

  it("refuses a restricted partner even in `general`", async () => {
    const store = fresh();
    store.rows("mentor_publishing_restrictions").push({ user_id: MENTOR, lifted_at: null });
    const r = await as(store, partner).insert(newClass("s-z", "general"));
    expect(r.error?.message).toMatch(/^PUBLISHING_RESTRICTED/);
  });

  it("refuses moving a class into a track the partner is not verified in, and allows a no-op", async () => {
    const store = fresh();
    const moved = await as(store, partner).update({ vertical_key: "ssc" }).eq("id", "s1");
    expect(moved.error?.message).toMatch(/^NOT_VERIFIED_IN_DOMAIN/);
    expect(store.rows("sessions")[0]!.vertical_key).toBe("bpsc");
    expect((await as(store, partner).update({ vertical_key: "bpsc" }).eq("id", "s1")).error).toBeNull();
  });

  it("leaves the service role alone — the seed loads its mismatched classes this way", async () => {
    const r = await as(fresh(), SERVICE_CONTEXT).insert(newClass("s-seed", "sdet"));
    expect(r.error).toBeNull();
  });
});
