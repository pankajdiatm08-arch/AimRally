import { beforeEach, describe, expect, it } from "vitest";
import { callRpc } from "./rpc";
import { MockStore } from "./store";

/**
 * 261 — the pool invite preview says what it knows, and nothing more.
 *
 * The mock half. Postgres is pinned by 261's own proof and by
 * `pglite/invitePreviewForAnon.test.ts` (called AS `anon`). These keep the
 * mock returning the SAME four keys with the SAME verdict order, so the
 * invite page cannot work offline and break in production.
 */
const INVITER = "00000000-0000-4000-8000-000000026101";
const POOL = "22222222-2222-4222-8222-000000026101";
const SHUT = "22222222-2222-4222-8222-000000026102";
const DAY = 86_400_000;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

let store: MockStore;

beforeEach(() => {
  store = new MockStore(false, true);
  store.rows("profiles").push({ id: INVITER, full_name: "  Asha   Verma ", email: "asha@example.com", phone: "+919876543210" });
  store.rows("role_memberships").push({ user_id: INVITER, role: "learner", status: "active" });
  store.rows("campaigns").push(
    { id: POOL, originator_id: INVITER, title: "Open pool", status: "gathering_learners", expires_at: at(30 * DAY) },
    { id: SHUT, originator_id: INVITER, title: "Cancelled pool", status: "cancelled", expires_at: at(30 * DAY) },
  );
  store.rows("campaign_invites").push(
    { id: "i1", campaign_id: POOL, token: "live", inviter_id: INVITER, invitee_contact: "9876501234", status: "sent", expires_at: at(14 * DAY) },
    { id: "i2", campaign_id: POOL, token: "used", inviter_id: INVITER, status: "accepted", expires_at: at(-DAY) },
    { id: "i3", campaign_id: POOL, token: "no", inviter_id: INVITER, status: "declined", expires_at: at(14 * DAY) },
    { id: "i4", campaign_id: POOL, token: "stale", inviter_id: INVITER, status: "sent", expires_at: at(-DAY) },
    { id: "i5", campaign_id: SHUT, token: "shut", inviter_id: INVITER, status: "sent", expires_at: at(14 * DAY) },
  );
});

const preview = async (token: string | null) =>
  (await callRpc(store, "invite_preview", { p_token: token }, null)).data as Record<string, unknown>;

describe("261 — invite_preview, mock", () => {
  it("returns exactly four keys and no identity or contact", async () => {
    const p = await preview("live");
    expect(Object.keys(p).sort()).toEqual(["campaignId", "inviterFirstName", "poolOpen", "verdict"]);
    const text = JSON.stringify(p);
    for (const leak of [INVITER, "9876501234", "Verma", "asha@example.com", "+919876543210", "i1", "live"]) {
      expect(text, leak).not.toContain(leak);
    }
  });

  it("a live invite: valid, its pool, open, and the first name only", async () => {
    expect(await preview("live")).toEqual({ verdict: "valid", campaignId: POOL, poolOpen: true, inviterFirstName: "Asha" });
  });

  it("an accepted invite says accepted, even past its date — not fresh, not expired", async () => {
    expect(await preview("used")).toMatchObject({ verdict: "accepted", campaignId: POOL, poolOpen: true });
  });

  it("an expired invite still offers a pool that is open — the growth loop's last step", async () => {
    expect(await preview("stale")).toMatchObject({ verdict: "expired", campaignId: POOL, poolOpen: true });
  });

  it("a declined invite names its pool too", async () => {
    expect(await preview("no")).toMatchObject({ verdict: "declined", campaignId: POOL });
  });

  it("a pool that stopped taking joiners reads closed", async () => {
    expect(await preview("shut")).toMatchObject({ verdict: "valid", campaignId: SHUT, poolOpen: false });
  });

  it("an unknown, empty or null token discloses nothing", async () => {
    for (const t of ["nope", "", null]) {
      expect(await preview(t)).toEqual({ verdict: "not_found", campaignId: null, poolOpen: false, inviterFirstName: null });
    }
  });

  it("withholds the name whenever 254 would: suspended, leaving, or a name that is a contact", async () => {
    store.rows("role_memberships")[0]!.status = "suspended";
    expect((await preview("live")).inviterFirstName).toBeNull();
    store.rows("role_memberships")[0]!.status = "active";

    store.rows("deletion_requests").push({ user_id: INVITER, status: "pending" });
    expect((await preview("live")).inviterFirstName).toBeNull();
    store.rows("deletion_requests")[0]!.status = "cancelled";
    expect((await preview("live")).inviterFirstName).toBe("Asha");

    store.rows("profiles")[0]!.full_name = "asha@example.com Verma";
    expect((await preview("live")).inviterFirstName).toBeNull();
    store.rows("profiles")[0]!.full_name = "98765 43210";
    expect((await preview("live")).inviterFirstName).toBeNull();
    store.rows("profiles")[0]!.full_name = "Asha Verma";
    expect((await preview("live")).inviterFirstName).toBe("Asha");
  });
});
