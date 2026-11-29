/**
 * 286 — a partner can be paid at a UPI number, not only a UPI ID.
 *
 * Real Postgres, the real `set_my_payout_upi`, as a real partner: a mobile
 * number is accepted however it is typed and stored as ONE payee; every
 * refusal 283 made (bank account number, IFSC-carrying VPA, PAN, a learner)
 * still holds; and a change is audited with its kind.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });
const BOOT_MS = 600_000;

type Outcome = { rows: Record<string, unknown>[]; error: null } | { rows: null; error: string };

async function run(ctx: SessionContext, text: string, params: unknown[] = []): Promise<Outcome> {
  try {
    const { rows } = await withSession(ctx, (sql) => sql.query<Record<string, unknown>>(text, params));
    return { rows, error: null };
  } catch (e) {
    return { rows: null, error: String((e as { message?: string }).message ?? e) };
  }
}

async function owner(text: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
  const { rows } = await withSession(service, async (sql) => {
    await sql.exec("reset role");
    return sql.query<Record<string, unknown>>(text, params);
  });
  return rows;
}

async function person(role: "learner" | "mentor"): Promise<string> {
  const uid = randomUUID();
  await owner(`insert into auth.users (id) values ($1::uuid) on conflict (id) do nothing`, [uid]);
  await owner(`insert into public.profiles (id, full_name) values ($1::uuid, $2) on conflict (id) do nothing`, [uid, `286 ${role}`]);
  await owner(`insert into public.role_memberships (user_id, role, status) values ($1::uuid, $2, 'active')
               on conflict (user_id, role) do nothing`, [uid, role]);
  return uid;
}

const setUpi = (who: string, v: string) => run(as(who), "select public.set_my_payout_upi($1) as r", [v]);
const value = (o: Outcome) => {
  if (o.error !== null) throw new Error(`expected success, got: ${o.error}`);
  const r = o.rows[0]!.r;
  return (typeof r === "string" ? JSON.parse(r) : r) as { vpa: string; changed: boolean };
};

let partner: string;
let learner: string;

beforeAll(async () => {
  partner = await person("mentor");
  learner = await person("learner");
}, BOOT_MS);

describe("286 — a UPI number as a payout destination", () => {
  it("is accepted however it is typed, and stored as one payee", async () => {
    expect(value(await setUpi(partner, "+91 98765-43210"))).toEqual({ vpa: "9876543210", changed: true });
    expect(value(await setUpi(partner, "09876543210"))).toEqual({ vpa: "9876543210", changed: false });
    expect(value(await setUpi(partner, "98765 43210"))).toEqual({ vpa: "9876543210", changed: false });
    const [row] = await owner(`select vpa from public.partner_payout_upi where user_id = $1::uuid`, [partner]);
    expect(row!.vpa).toBe("9876543210");
  });

  it("audits the change with its kind, once per real change", async () => {
    value(await setUpi(partner, "Asha.286@OkAxis"));
    const rows = await owner(
      `select metadata from public.audit_log where actor_id = $1::uuid and action = 'payout_upi.set' order by id`, [partner]);
    const kinds = rows.map((r) => (r.metadata as { kind?: string }).kind);
    expect(kinds).toEqual(["upi_number", "upi_id"]);
  });

  it("still refuses everything 283 refused, and a number that is not a mobile", async () => {
    expect((await setUpi(partner, "1234567890")).error).toMatch(/^VALIDATION_FAILED: a mobile number starts with 6, 7, 8 or 9/);
    expect((await setUpi(partner, "123456789012")).error).toMatch(/^VALIDATION_FAILED: that looks like a bank account number/);
    expect((await setUpi(partner, "123456789012345@sbi")).error).toMatch(/^VALIDATION_FAILED: that looks like a bank account number/);
    expect((await setUpi(partner, "abcde1234f@okaxis")).error).toMatch(/^VALIDATION_FAILED: that looks like a PAN/);
    expect((await setUpi(partner, "1234567890@SBIN0001234.ifsc.npci")).error).toMatch(/^VALIDATION_FAILED/);
    expect((await setUpi(partner, "asha")).error).toMatch(/^VALIDATION_FAILED: enter a UPI ID like name@bank, or the 10-digit mobile number/);
    expect((await setUpi(learner, "9876543210")).error).toMatch(/^FORBIDDEN/);
    // A refusal changed nothing.
    const [row] = await owner(`select vpa from public.partner_payout_upi where user_id = $1::uuid`, [partner]);
    expect(row!.vpa).toBe("asha.286@okaxis");
  });

  it("the table itself refuses a bad number written around the function", async () => {
    await expect(owner(`insert into public.partner_payout_upi (user_id, vpa) values ($1::uuid, '1234567890')`, [learner]))
      .rejects.toThrow(/partner_payout_upi_vpa_shape|check constraint/);
  });
});
