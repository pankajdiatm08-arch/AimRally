/**
 * The mock's flag defaults agree with the migrations, on real Postgres — a
 * permanent test, not only a script (outside review, 14 Oct). A mock flag OFF
 * where the database has it ON is a feature live for real users that no test,
 * journey or screenshot exercises; see `scripts/verify-flag-parity.ts`.
 */
import { describe, expect, it } from "vitest";
import { withSession } from "./instance";
import { csvFlags, dbFlagShapes, diffFlagParity } from "./flagParity";

const BOOT_MS = 600_000;

describe("flag parity: mock CSV vs the migrations", () => {
  it("agree on every flag default (rollout and the three audiences)", async () => {
    const db = await withSession({ role: "service_role", userId: null }, async (sql) => {
      await sql.exec("reset role");
      return dbFlagShapes((q) => sql.query(q));
    });
    const d = diffFlagParity(db, csvFlags());
    expect(d.dbCount).toBeGreaterThan(150);
    expect(d.liveButUntested, "ON in the database, OFF in the mock").toEqual([]);
    expect(d.rolloutDrift).toEqual([]);
    expect(d.audienceDrift).toEqual([]);
    expect(d.onlyInDb, "created by a migration, missing from the mock").toEqual([]);
    expect(d.onlyInCsv, "in the mock, never created by a migration").toEqual([]);
  }, BOOT_MS);
});
