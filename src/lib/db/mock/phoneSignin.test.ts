import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore, type Row } from "./store";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  PHONE SIGN-IN (041)
 * ═══════════════════════════════════════════════════════════════════════
 *  Every existing phone mechanism required a session first. These two RPCs
 *  do not — that is the entire feature, and the property most worth
 *  pinning: a caller with NO session must be able to reach both, and a
 *  match must require `phone_verified = true`, never a bare `phone` value.
 * ═══════════════════════════════════════════════════════════════════════
 */

const EXISTING = "00000000-0000-0000-0000-0000000000e1";
const UNVERIFIED_CLAIMANT = "00000000-0000-0000-0000-0000000000e2";

let store: MockStore;

function seed(): void {
  store = new MockStore();
  store.rows("profiles").push(
    { id: EXISTING, full_name: "Ravi Existing", email: "ravi@example.com",
      phone: "+919876543210", phone_verified: true },
    // Typed once, never confirmed — must NOT be treated as a match.
    { id: UNVERIFIED_CLAIMANT, full_name: "Nobody Yet", email: "nobody@example.com",
      phone: "+919999999999", phone_verified: false },
  );
}

const rpc = (name: string, params: Record<string, unknown> = {}) =>
  callRpc(store, name, params, null); // ⚠️ NO SESSION — the point of the feature.

beforeEach(seed);

describe("request_phone_signin", () => {
  it("works with no session at all", async () => {
    const r = await rpc("request_phone_signin", {
      p_phone: "+919876543210", p_code_hash: "h1", p_ttl_secs: 600,
    });
    expect(r.error).toBeNull();
    expect((r.data as { sends_remaining: number }).sends_remaining).toBe(2);
  });

  it("rate limits per NUMBER, after 3 in an hour", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await rpc("request_phone_signin", {
        p_phone: "+919876543210", p_code_hash: `h${i}`, p_ttl_secs: 600,
      });
      expect(r.error, `send ${i}`).toBeNull();
    }
    const fourth = await rpc("request_phone_signin", {
      p_phone: "+919876543210", p_code_hash: "h4", p_ttl_secs: 600,
    });
    expect(fourth.error?.message).toContain("OTP_RATE_LIMITED");
  });
});

describe("complete_phone_signin", () => {
  async function requestAndReturnHash(phone: string): Promise<string> {
    const hash = `hash-for-${phone}`;
    await rpc("request_phone_signin", { p_phone: phone, p_code_hash: hash, p_ttl_secs: 600 });
    return hash;
  }

  it("matches an EXISTING verified phone", async () => {
    const hash = await requestAndReturnHash("+919876543210");
    const r = await rpc("complete_phone_signin", { p_phone: "+919876543210", p_code_hash: hash });
    expect(r.error).toBeNull();
    const d = r.data as { matched: boolean; existing_user_id: string | null };
    expect(d.matched).toBe(true);
    expect(d.existing_user_id).toBe(EXISTING);
  });

  it("does NOT match an unverified phone value on someone else's row", async () => {
    // ⚠️ THE GUARD THIS MIGRATION EXISTS FOR. An unverified `phone` string
    //    sitting on a profile is not proof that this caller is that person.
    const hash = await requestAndReturnHash("+919999999999");
    const r = await rpc("complete_phone_signin", { p_phone: "+919999999999", p_code_hash: hash });
    expect(r.error).toBeNull();
    const d = r.data as { matched: boolean; existing_user_id: string | null };
    expect(d.matched).toBe(false);
    expect(d.existing_user_id).toBeNull();
  });

  it("reports no match for a brand-new number, so a new account can be created", async () => {
    const hash = await requestAndReturnHash("+911111111111");
    const r = await rpc("complete_phone_signin", { p_phone: "+911111111111", p_code_hash: hash });
    const d = r.data as { matched: boolean };
    expect(d.matched).toBe(false);
  });

  // 272: a wrong code is a RETURNED verdict (a raise rolled the count back in
  // Postgres), so the refusal is in `data`, not `error`.
  it("refuses an incorrect code and counts the attempt", async () => {
    await requestAndReturnHash("+919876543210");
    const r = await rpc("complete_phone_signin", { p_phone: "+919876543210", p_code_hash: "wrong" });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ ok: false, code: "OTP_INCORRECT", message: "OTP_INCORRECT", attempts_left: 4 });
    expect(store.rows("phone_signin_challenges").find((c) => c.phone === "+919876543210")?.attempts).toBe(1);
  });

  it("cannot be redeemed twice — the second call finds no unconsumed challenge", async () => {
    const hash = await requestAndReturnHash("+919876543210");
    const first = await rpc("complete_phone_signin", { p_phone: "+919876543210", p_code_hash: hash });
    expect(first.error).toBeNull();

    const second = await rpc("complete_phone_signin", { p_phone: "+919876543210", p_code_hash: hash });
    expect(second.error?.message).toContain("OTP_NOT_FOUND");
  });

  it("refuses after 5 wrong attempts", async () => {
    const hash = await requestAndReturnHash("+919876543210");
    for (let i = 0; i < 5; i++) {
      const r = await rpc("complete_phone_signin", { p_phone: "+919876543210", p_code_hash: "wrong" });
      expect((r.data as { code?: string }).code).toBe("OTP_INCORRECT");
    }
    const sixth = await rpc("complete_phone_signin", { p_phone: "+919876543210", p_code_hash: hash });
    expect(sixth.error?.message).toContain("OTP_TOO_MANY_ATTEMPTS");
  });

  it("refuses an expired challenge", async () => {
    const hash = "expired-hash";
    store.rows("phone_signin_challenges").push({
      id: "expired-1", phone: "+919876543210", code_hash: hash, attempts: 0,
      consumed_at: null, expires_at: new Date(Date.now() - 1000).toISOString(),
      created_at: new Date(Date.now() - 700_000).toISOString(),
    } satisfies Row);
    const r = await rpc("complete_phone_signin", { p_phone: "+919876543210", p_code_hash: hash });
    expect(r.error?.message).toContain("OTP_EXPIRED");
  });
});
