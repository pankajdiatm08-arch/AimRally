import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MIGRATION 223 — THE INVITE PAGE WORKS FOR A SIGNED-OUT RECIPIENT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS IS THE CASE THE FUNCTION SWEEP STRUCTURALLY CANNOT JUDGE.
 *
 *      CLAUDE.md records that `npm run test:bridge`'s sweep runs
 *      unauthenticated, and treats that as a LIMITATION — anything behind
 *      an `auth.uid()` branch is never compiled, which is how 117 hid.
 *      Here being unauthenticated IS THE FEATURE. The sweep would call
 *      `invite_preview` as nobody, get a payload, and file it as working
 *      whether or not `anon` had been granted execute and whether or not
 *      the projection returned the pool. It cannot tell a fixed function
 *      from the broken one.
 *
 *      So this file is the only evidence. It asserts the exact measurement
 *      that found the defect, before and after:
 *
 *          service_role sees 4 campaign_invites row(s)
 *          anon         sees 0          <- the bug
 *
 *      and proves the count an ANON caller can resolve through the
 *      projection goes 0 -> 1 for a valid token while staying 0 for an
 *      invalid one.
 *
 *  ⚠️  THE DIRECT-TABLE HALF IS ASSERTED TOO, AND IT MUST STAY 0.
 *
 *      223 does NOT widen `campaign_invites_party_read`, on purpose: the
 *      row carries `invitee_contact`, a raw phone number or email, and RLS
 *      cannot restrict columns (012's lesson). If a later change ever
 *      "fixes" this by loosening the policy instead, `anon sees 0 rows
 *      directly` fails and says why — which is the regression worth
 *      catching, because it would look like an improvement.
 */

const INVITER = "00000000-0000-4000-8000-000000022301";
const CAMPAIGN = "22222222-2222-4222-8222-000000022301";

const LIVE = "bridge223live0000000000000000001";
const ACCEPTED = "bridge223accepted000000000000002";
const DECLINED = "bridge223declined000000000000003";
const STALE = "bridge223stale000000000000000004";
const UNKNOWN = "bridge223nosuchtoken000000000099";

/** A real phone number on the live invite. Nothing may echo it. */
const CONTACT = "9876501234";

const service: SessionContext = { role: "service_role", userId: null };
/** The recipient of an invite link. No account, no session, no cookie. */
const anon: SessionContext = { role: "anon", userId: null };

/** 223 migrations against a WASM Postgres is not a millisecond operation. */
const BOOT_MS = 240_000;

/** 261's shape: four keys. */
type Preview = { verdict: string; campaignId: string | null; poolOpen: boolean; inviterFirstName: string | null };

/** Call the projection as whoever `ctx` is. */
async function preview(ctx: SessionContext, token: string | null): Promise<Preview> {
  return withSession(ctx, async (sql) => {
    const { rows } = await sql.query<{ p: Preview }>(
      "select public.invite_preview($1) as p",
      [token],
    );
    return rows[0]!.p;
  });
}

beforeAll(async () => {
  await withSession(service, async (sql) => {
    const { rows } = await sql.query<{ key: string }>(
      "select key from public.verticals where enabled order by key limit 1",
    );
    const vertical = rows[0]?.key;
    if (!vertical) throw new Error("223 test: no enabled vertical to hang a pool from");

    await sql.query("insert into auth.users (id) values ($1) on conflict (id) do nothing", [INVITER]);
    // `do update`, not `do nothing`: 005's on_auth_user_created has already
    // made this profile, with a NULL name, and 261 reads the name.
    await sql.query(
      "insert into public.profiles (id, full_name) values ($1, $2) on conflict (id) do update set full_name = excluded.full_name",
      [INVITER, "Invite 223 bridge inviter"],
    );
    await sql.query(
      `insert into public.role_memberships (user_id, role, status)
       values ($1, 'learner', 'active') on conflict (user_id, role) do nothing`,
      [INVITER],
    );
    await sql.query(
      `insert into public.campaigns
         (id, originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
       values ($1, $2, 'Invite 223 bridge pool', $3, 0, 0, now() + interval '30 days')
       on conflict (id) do nothing`,
      [CAMPAIGN, INVITER, vertical],
    );

    /*
     * Four invites, one per branch. `invitee_contact` is populated on the
     * live one deliberately — it is the column that makes a wider RLS
     * policy unacceptable, so a test that never stores one could not show
     * the projection withholding it.
     */
    await sql.query(
      `insert into public.campaign_invites
         (campaign_id, token, inviter_id, invitee_contact, status, expires_at)
       values
         ($1, $2, $6, $7,   'sent',     now() + interval '14 days'),
         ($1, $3, $6, null, 'accepted', now() + interval '14 days'),
         ($1, $4, $6, null, 'declined', now() + interval '14 days'),
         ($1, $5, $6, null, 'sent',     now() - interval '1 day')
       on conflict (token) do nothing`,
      [CAMPAIGN, LIVE, ACCEPTED, DECLINED, STALE, INVITER, CONTACT],
    );
  });
}, BOOT_MS);

describe("223 — an invited stranger can read their own invite, against real Postgres", () => {
  /**
   * ⚠️  THE DEFECT, RESTATED AS A TEST. This is the exact pair of numbers
   *     that found it. The first must stay 0 forever (the policy must NOT
   *     be widened); the second is what 223 changed from 0 to 1.
   */
  it("anon still sees ZERO campaign_invites rows directly — the policy was not widened", async () => {
    const direct = await withSession(anon, async (sql) => {
      const { rows } = await sql.query<{ n: number }>(
        "select count(*)::int as n from public.campaign_invites",
      );
      return Number(rows[0]?.n);
    });
    expect(direct).toBe(0);
  }, BOOT_MS);

  it("service_role sees the rows, so they exist and the 0 above is RLS and not an empty table", async () => {
    const all = await withSession(service, async (sql) => {
      const { rows } = await sql.query<{ n: number }>(
        "select count(*)::int as n from public.campaign_invites where campaign_id = $1",
        [CAMPAIGN],
      );
      return Number(rows[0]?.n);
    });
    expect(all).toBe(4);
  });

  it("anon CAN now resolve a valid token to its pool — 0 → 1, which is the whole fix", async () => {
    const p = await preview(anon, LIVE);
    expect(p.verdict).toBe("valid");
    expect(p.campaignId).toBe(CAMPAIGN);
    expect(p.poolOpen).toBe(true);
    // 261: the first word of "Invite 223 bridge inviter", and nothing after it.
    expect(p.inviterFirstName).toBe("Invite");
  });

  it("and an unknown token still resolves to nothing — stays 0", async () => {
    const p = await preview(anon, UNKNOWN);
    expect(p).toEqual({ verdict: "not_found", campaignId: null, poolOpen: false, inviterFirstName: null });
  });

  /**
   * ⚠️  THE REASON THIS IS A PROJECTION AND NOT A POLICY. `invitee_contact`
   *     is a raw phone number for somebody not yet on the platform. Exactly
   *     FOUR keys since 261, and none is an identity — so a future widening
   *     that adds `inviterId` fails here.
   */
  it("discloses exactly four keys and no identity or contact detail", async () => {
    const p = await preview(anon, LIVE);
    expect(Object.keys(p).sort()).toEqual(["campaignId", "inviterFirstName", "poolOpen", "verdict"]);
    expect(JSON.stringify(p)).not.toContain(CONTACT);
    expect(JSON.stringify(p)).not.toContain(INVITER);
    expect(JSON.stringify(p)).not.toContain(LIVE);
    expect(JSON.stringify(p)).not.toContain("bridge inviter");
  });

  /** 261: an already-used link is not reported as fresh to the next viewer. */
  it("reports an already-accepted invite as accepted, still naming its pool", async () => {
    const p = await preview(anon, ACCEPTED);
    expect(p.verdict).toBe("accepted");
    expect(p.campaignId).toBe(CAMPAIGN);
  });

  /** 261: a declined invite still leads to its (public) pool. */
  it("reports a declined invite as declined, and names its pool", async () => {
    const p = await preview(anon, DECLINED);
    expect(p.verdict).toBe("declined");
    expect(p.campaignId).toBe(CAMPAIGN);
  });

  /**
   * `now()` is the authority — the stored status lags until redemption.
   * 261: the pool outlived the invite, so the page can still offer it.
   */
  it("reports a still-'sent' invite past its date as expired, and offers its open pool", async () => {
    const p = await preview(anon, STALE);
    expect(p.verdict).toBe("expired");
    expect(p.campaignId).toBe(CAMPAIGN);
    expect(p.poolOpen).toBe(true);
  });

  it("answers for an empty and a null token rather than returning null", async () => {
    expect((await preview(anon, "")).verdict).toBe("not_found");
    expect((await preview(anon, null)).verdict).toBe("not_found");
  });

  /** A signed-in stranger is no worse off than anon, and no better. */
  it("gives a signed-in caller who is neither party the same answer", async () => {
    const stranger: SessionContext = {
      role: "authenticated",
      userId: "00000000-0000-4000-8000-0000000223ff",
    };
    const p = await preview(stranger, LIVE);
    expect(p.verdict).toBe("valid");
    expect(p.campaignId).toBe(CAMPAIGN);
  });
});
