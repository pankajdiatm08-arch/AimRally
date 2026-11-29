/**
 * ═══════════════════════════════════════════════════════════════════════
 *  A PARTNER MAY LEAD WITH A TRACK THEY PROVED — AND ONLY THAT
 * ═══════════════════════════════════════════════════════════════════════
 *  Skills move: manual testing to SDET, Java to .NET. So the headline track
 *  cannot be frozen for life, and `PUT /api/mentor/profile` accepts a new
 *  `primaryDomain`.
 *
 *  ⚠️  THE WHOLE RISK IS IN ONE LINE OF THAT ROUTE. The form's select is
 *      built from the partner's own credentials, so an honest client can
 *      only ever send a proved track. That is not a control — a crafted
 *      request can name any domain string. If the server trusted it, a
 *      partner could appear on a learner's screen as verified in a track
 *      they never evidenced, which is the single claim this product exists
 *      to check.
 *
 *      These tests drive `is_verified_in_domain` directly, because that is
 *      what the route consults and what `mentor_credentials` — not
 *      `mentor_profiles.domain` — is the authority for.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./mock/rpc";
import { seededStore, type MockStore, type Row } from "./mock/store";

const PARTNER = "00000000-0000-4000-8000-00000000mb01";

let store: MockStore;

/** Give the partner a verified credential in `domain`. */
function credentialIn(domain: string, title: string): void {
  store.rows("mentor_credentials").push({
    id: `cred-${domain}`,
    user_id: PARTNER,
    domain,
    verified_title: title,
    evidence_class: "document",
    approved_at: new Date(Date.now() - 86_400_000).toISOString(),
    approved_by: null,
  } satisfies Row);
}

const verifiedIn = async (domain: string) =>
  (await callRpc(store, "is_verified_in_domain",
    { p_user_id: PARTNER, p_domain: domain }, PARTNER)).data;

beforeEach(() => {
  store = seededStore();
  store.rows("profiles").push({ id: PARTNER, full_name: "Career Changer" } satisfies Row);
  store.rows("role_memberships").push({
    user_id: PARTNER, role: "mentor", status: "active",
  } satisfies Row);
  store.rows("mentor_profiles").push({
    user_id: PARTNER, domain: "sdet", verified_title: "ISTQB Advanced",
    display_title: "ISTQB Advanced", bio: "Ten years in test automation.",
    service_status: "serving", kyc_status: "verified",
  } satisfies Row);
});

describe("changing the track a partner leads with", () => {
  it("recognises a track they hold a credential in", async () => {
    credentialIn("sdet", "ISTQB Advanced");
    expect(await verifiedIn("sdet")).toBe(true);
  });

  /** The career change: two credentials, either may lead. */
  it("recognises BOTH tracks after a second verification", async () => {
    credentialIn("sdet", "ISTQB Advanced");
    credentialIn("tech", "Microsoft Certified: .NET Developer");

    expect(await verifiedIn("sdet"), "the original track").toBe(true);
    expect(await verifiedIn("tech"), "the new one").toBe(true);
  });

  /**
   * ⚠️  THE ATTACK THE ROUTE'S RE-CHECK EXISTS FOR. A crafted request naming
   *     a track with no credential must not resolve as verified — otherwise
   *     the route would happily write it as the headline track.
   */
  it("refuses a track they have never evidenced", async () => {
    credentialIn("sdet", "ISTQB Advanced");
    expect(await verifiedIn("bpsc"), "never submitted").toBe(false);
    expect(await verifiedIn("tech"), "never submitted").toBe(false);
  });

  /**
   * `mentor_profiles.domain` is presentation. `mentor_credentials` is
   * evidence. Setting the former must never imply the latter — otherwise
   * "lead with" would become a way to self-certify.
   */
  it("does not treat the profile's own domain as evidence", async () => {
    // Seeded profile already claims `domain: "sdet"`, with NO credential row.
    expect(store.rows("mentor_profiles").find((m) => m.user_id === PARTNER)?.domain)
      .toBe("sdet");
    expect(await verifiedIn("sdet"), "a claim is not a credential").toBe(false);
  });

  /**
   * ⚠️  THIS TEST ONCE ASSERTED A COLUMN THAT DID NOT EXIST — and finding
   *     that out is what produced migration 145.
   *
   *     It set `mentor_credentials.revoked_at` and expected verification to
   *     drop. It did not, and the mock was right: there was no
   *     per-credential revocation anywhere. Suspension was the only lever,
   *     and it was all-or-nothing — a bad SDET credential could only be
   *     handled by killing that partner's BPSC teaching too.
   *
   *     145 added the missing half. Both behaviours are now pinned: the
   *     blunt instrument below, and the precise one further down.
   */
  it("loses every track when the mentor role is suspended", async () => {
    credentialIn("sdet", "ISTQB Advanced");
    credentialIn("tech", "Microsoft Certified: .NET Developer");
    expect(await verifiedIn("sdet")).toBe(true);
    expect(await verifiedIn("tech")).toBe(true);

    const membership = store.rows("role_memberships")
      .find((r) => r.user_id === PARTNER && r.role === "mentor")!;
    membership.status = "suspended";

    expect(await verifiedIn("sdet"), "suspension applies to every track").toBe(false);
    expect(await verifiedIn("tech"), "not just the headline one").toBe(false);
  });
});

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WITHDRAWING ONE TRACK — migration 145
 * ═══════════════════════════════════════════════════════════════════════
 *  The point of the whole migration is proportionality: a reviewer who
 *  finds one bad credential should not have to choose between ignoring it
 *  and cancelling classes in an unrelated track the partner genuinely
 *  proved. If revocation is not surgical, reviewers hesitate, and bad
 *  credentials stay live.
 */
describe("revoking a single credential", () => {
  const ADMIN = "00000000-0000-4000-8000-00000000mb99";

  beforeEach(() => {
    store.rows("profiles").push(
      { id: ADMIN, full_name: "Verification Staff", email: "v@staff.local", is_internal: true } satisfies Row,
    );
    store.rows("role_memberships").push(
      { user_id: ADMIN, role: "admin", status: "active" } satisfies Row,
    );
    store.rows("admin_profiles").push(
      { user_id: ADMIN, scopes: ["verification"], created_at: new Date().toISOString() } satisfies Row,
    );
    credentialIn("sdet", "ISTQB Advanced");
    credentialIn("tech", "Microsoft Certified: .NET Developer");
  });

  const revoke = (domain: string, reason: string, uid: string | null = ADMIN) =>
    callRpc(store, "admin_revoke_credential",
      { p_user_id: PARTNER, p_domain: domain, p_reason: reason }, uid);

  /** THE assertion. One track down, the other untouched. */
  it("takes down one track and leaves the other standing", async () => {
    const r = await revoke("sdet", "Certificate could not be confirmed with the issuer.");
    expect(r.error).toBeNull();

    expect(await verifiedIn("sdet"), "revoked").toBe(false);
    expect(await verifiedIn("tech"), "unrelated track must survive").toBe(true);
  });

  it("revokes rather than deletes, so the record survives", async () => {
    await revoke("sdet", "Certificate could not be confirmed with the issuer.");
    const row = store.rows("mentor_credentials").find((c) => c.domain === "sdet");
    expect(row, "the row was deleted — history is now unanswerable").toBeTruthy();
    expect(row!.revoked_reason).toContain("issuer");
    expect(row!.revoked_by).toBe(ADMIN);
  });

  it("demands a real reason", async () => {
    // All under 10 characters. `"no evidence"` was in this list and it is
    // ELEVEN, so it was accepted, the credential was revoked, and the test
    // failed on the next line instead of the one that looked wrong.
    for (const reason of ["", "bad", "too short"]) {
      const r = await revoke("sdet", reason);
      expect(r.error?.message, JSON.stringify(reason)).toContain("REASON_REQUIRED");
    }
    expect(await verifiedIn("sdet"), "still live after refusals").toBe(true);
  });

  it("requires the verification scope, not merely being an admin", async () => {
    store.rows("admin_profiles").find((a) => a.user_id === ADMIN)!.scopes = ["finance"];
    const r = await revoke("sdet", "A finance admin should not decide credentials.");
    expect(r.error?.message).toContain("SCOPE_REQUIRED");
    expect(await verifiedIn("sdet")).toBe(true);
  });

  it("refuses a second revocation of the same credential", async () => {
    await revoke("sdet", "Certificate could not be confirmed with the issuer.");
    const again = await revoke("sdet", "Trying to revoke the same one twice.");
    expect(again.error?.message).toContain("CONFLICT");
  });

  it("refuses a track the partner never held", async () => {
    const r = await revoke("bpsc", "Revoking something that was never granted.");
    expect(r.error?.message).toContain("NOT_FOUND");
  });

  /**
   * ⚠️  REPORTS, NEVER CANCELS. Cancelling is a money event — refunds and
   *     stranded learners — and whether it is right depends on facts this
   *     function does not have. A forged certificate and a lapsed one
   *     deserve different answers, so the reviewer is told what is standing
   *     and decides.
   */
  it("reports the classes still standing in that track without cancelling them", async () => {
    store.rows("sessions").push({
      id: "sess-sdet-1", mentor_id: PARTNER, title: "Selenium waits",
      vertical_key: "sdet", status: "confirmed", price_paise: 49900,
      scheduled_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
      capacity: 10, timezone: "Asia/Kolkata",
    } satisfies Row);
    store.rows("payment_orders").push({
      id: "order-sdet-1", session_id: "sess-sdet-1", learner_id: "someone",
      amount_paise: 49900, status: "paid_held", refunded_paise: 0,
    } satisfies Row);

    const r = await revoke("sdet", "Certificate could not be confirmed with the issuer.");
    const data = r.data as { upcoming_sessions_in_track: number; of_which_have_paid_seats: number };
    expect(data.upcoming_sessions_in_track).toBe(1);
    expect(data.of_which_have_paid_seats).toBe(1);

    // Still confirmed. The reviewer decides; revocation does not.
    expect(store.rows("sessions").find((s) => s.id === "sess-sdet-1")!.status)
      .toBe("confirmed");
  });

  it("writes an audit row naming the track and the title", async () => {
    await revoke("tech", "Issuer confirmed the certificate ID does not exist.");
    const entry = store.rows("audit_log").find((a) => a.action === "credential.revoked")!;
    expect(entry.entity_id).toBe(`${PARTNER}:tech`);
    expect((entry.metadata as { verified_title?: string }).verified_title)
      .toContain(".NET");
  });
});
