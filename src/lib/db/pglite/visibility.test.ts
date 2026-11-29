/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHO CAN SEE IT, WHO CANNOT, AND WHO CAN CREATE IT
 * ═══════════════════════════════════════════════════════════════════════
 *  The one class of question the mock driver can never answer honestly.
 *  `mock/rls.ts` SIMULATES policies — I wrote the simulator, so a test
 *  against it proves my reading of the policy, not the policy. Here
 *  Postgres answers.
 *
 *  ⚠️  EVERY POSITIVE ASSERTION IS PAIRED WITH A NEGATIVE ONE.
 *
 *      "Bob sees no rows" is worthless on its own — an empty table
 *      satisfies it. So each case first proves the row EXISTS (read it as
 *      `service_role`, which bypasses RLS) and only then proves the wrong
 *      person cannot see it. One row, two assertions, and the pair is what
 *      makes either meaningful. This is the same discipline that caught
 *      the grant-layer false green in the cucumber suite: absence proves
 *      nothing against an empty set.
 *
 *  ⚠️  THE POLICIES BEING TESTED, QUOTED SO A DRIFT IS OBVIOUS:
 *
 *      campaigns_public_read (010) — select using
 *        status in ('gathering_learners','open_to_mentors','mentor_accepted')
 *        or originator_id = auth.uid() or mentor_id = auth.uid()
 *        or is_admin()
 *
 *      campaigns_originator_insert (010) — insert with check
 *        originator_id = auth.uid()
 *
 *      advisory_requests_read (052) — select using
 *        learner_id = auth.uid() or preferred_partner_id = auth.uid()
 *        or accepted_by = auth.uid()
 *        or (visibility = 'verified_partners' and status = 'open'
 *            and is_verified_mentor(auth.uid()))
 *        or is_admin()
 *
 *      The interesting consequence, and the reason this file exists: a
 *      CANCELLED or EXPIRED campaign is NOT public. It is visible only to
 *      its originator, its mentor and staff. An unrelated learner must get
 *      nothing — including through search, because search reads the same
 *      table through the same policy.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";
import { PgBridgeQuery } from "./query";

const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const service: SessionContext = { role: "service_role", userId: null };
const anon: SessionContext = { role: "anon", userId: null };
const as = (userId: string): SessionContext => ({ role: "authenticated", userId });

const q = (table: string, ctx: SessionContext) => new PgBridgeQuery(table, async () => ctx);

const BOOT_MS = 240_000;

/** Row count a caller can actually see, or -1 if the read was refused. */
async function visibleCount(table: string, ctx: SessionContext, id: string): Promise<number> {
  const { data, error } = await q(table, ctx).select("id").eq("id", id);
  if (error) return -1;
  return (data as unknown[]).length;
}

let publicCampaignId = "";
let cancelledCampaignId = "";
let advisoryId = "";
let vertical = "";

describe("visibility: who sees what", () => {
  beforeAll(async () => {
    await withSession(service, async (sql) => {
      for (const [id, email, name] of [
        [ALICE, "alice@example.test", "Alice"],
        [BOB, "bob@example.test", "Bob"],
      ]) {
        await sql.query(
          `insert into auth.users (id, email, raw_user_meta_data)
           values ($1::uuid, $2::text, jsonb_build_object('full_name', $3::text))
           on conflict (id) do nothing`,
          [id, email, name],
        );
      }

      // Whatever vertical the migrations seeded; picking one rather than
      // inventing a key, because `vertical_key` is a foreign key.
      // ENABLED and ORDERED (14 Oct): an unordered `limit 1` returned whatever
      // row Postgres stored first, and 282's update of the exam tracks moved
      // them to the end of the heap, so it began returning the dormant `tech`.
      const v = await sql.query<{ key: string }>("select key from public.verticals where enabled and key <> 'general' order by sort_order, key limit 1");
      vertical = v.rows[0]?.key ?? "";

      const mk = async (status: string) => {
        const { rows } = await sql.query<{ id: string }>(
          `insert into public.campaigns
             (originator_id, title, vertical_key, per_learner_paise, viability_paise, status, expires_at)
           values ($1::uuid, $2::text, $3::text, 49900, 250000, $4::text, now() + interval '30 days')
           returning id`,
          [ALICE, `Alice ${status} pool`, vertical, status],
        );
        return rows[0]?.id ?? "";
      };
      publicCampaignId = await mk("gathering_learners");
      cancelledCampaignId = await mk("cancelled");

      /**
       * `confidentiality_acknowledged_at` is NOT NULL with no default, and
       * the first version of this fixture omitted it and was refused with
       * 23502. That is the schema insisting an advisory request cannot
       * exist without an explicit confidentiality acknowledgement — a
       * compliance rule, not a formality, and one the mock driver would
       * have let straight through.
       */
      const adv = await sql.query<{ id: string }>(
        `insert into public.advisory_requests
           (learner_id, title, goal, confidentiality_acknowledged_at)
         values ($1::uuid, $2::text, $3::text, now())
         returning id`,
        [ALICE, "Alice career advisory", "Understand which government exam suits my background best."],
      );
      advisoryId = adv.rows[0]?.id ?? "";
    });
  }, BOOT_MS);

  it("arranged the fixtures (so every negative below means something)", () => {
    expect(vertical).not.toBe("");
    expect(publicCampaignId).not.toBe("");
    expect(cancelledCampaignId).not.toBe("");
    expect(advisoryId).not.toBe("");
  });

  /* ── campaigns ─────────────────────────────────────────────────────── */

  it("a gathering pool IS public - anyone signed in can find it", async () => {
    expect(await visibleCount("campaigns", service, publicCampaignId)).toBe(1);
    expect(await visibleCount("campaigns", as(ALICE), publicCampaignId)).toBe(1);
    expect(await visibleCount("campaigns", as(BOB), publicCampaignId)).toBe(1);
  });

  it("a CANCELLED pool is visible to its originator and to NOBODY ELSE", async () => {
    // Positive first: the row is really there.
    expect(await visibleCount("campaigns", service, cancelledCampaignId)).toBe(1);
    expect(await visibleCount("campaigns", as(ALICE), cancelledCampaignId)).toBe(1);
    // The assertion that matters. Bob is a perfectly valid signed-in
    // learner; he is simply not a party to this pool.
    expect(await visibleCount("campaigns", as(BOB), cancelledCampaignId)).toBe(0);
  });

  it("an anonymous visitor cannot read a cancelled pool either", async () => {
    const seen = await visibleCount("campaigns", anon, cancelledCampaignId);
    // -1 (grant layer refused) and 0 (policy filtered) are both correct.
    // What must never happen is 1.
    expect(seen).toBeLessThanOrEqual(0);
  });

  it("SEARCH CANNOT LEAK WHAT READ CANNOT - it is the same policy", async () => {
    // The product's search reads `campaigns` through the same RLS, so a
    // title match on a cancelled pool must still return nothing to Bob.
    // Asserted explicitly because "search" feels like a different door and
    // is not one.
    const { data, error } = await q("campaigns", as(BOB))
      .select("id, title")
      .eq("originator_id", ALICE)
      .eq("status", "cancelled");
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBe(0);
  });

  it("a learner cannot create a pool in somebody else's name", async () => {
    // campaigns_originator_insert: with check (originator_id = auth.uid()).
    // Bob attempting to originate as Alice must be REFUSED, not silently
    // dropped - Postgres raises on a WITH CHECK violation.
    const { error } = await q("campaigns", as(BOB)).insert({
      originator_id: ALICE,
      title: "Bob forging a pool for Alice",
      vertical_key: vertical,
      per_learner_paise: 10000,
      viability_paise: 50000,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(error).not.toBeNull();
    expect(error?.code).toBe("42501");
  });

  it("but a learner CAN create their own pool", async () => {
    // The paired positive: the policy must not simply refuse everything.
    const { data, error } = await q("campaigns", as(BOB)).insert({
      originator_id: BOB,
      title: "Bob's own pool",
      vertical_key: vertical,
      per_learner_paise: 10000,
      viability_paise: 50000,
      expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(error).toBeNull();
    expect((data as unknown[]).length).toBe(1);
  });

  /* ── advisory ──────────────────────────────────────────────────────── */

  it("an advisory request is visible to its author", async () => {
    expect(await visibleCount("advisory_requests", service, advisoryId)).toBe(1);
    expect(await visibleCount("advisory_requests", as(ALICE), advisoryId)).toBe(1);
  });

  it("an advisory request is NOT visible to an unrelated learner", async () => {
    // Bob is not the learner, not the preferred partner, not the acceptor,
    // and not a verified mentor. Every branch of advisory_requests_read
    // fails for him, so he must see nothing.
    expect(await visibleCount("advisory_requests", as(BOB), advisoryId)).toBe(0);
  });

  it("an advisory request is NOT visible to an anonymous visitor", async () => {
    expect(await visibleCount("advisory_requests", anon, advisoryId)).toBeLessThanOrEqual(0);
  });

  it("an unverified learner cannot see a partners-only open request", async () => {
    // The `verified_partners` branch requires is_verified_mentor(), not
    // merely "signed in". Being a learner is not most of the way there.
    await withSession(service, async (sql) => {
      await sql.query(
        `update public.advisory_requests set visibility = 'verified_partners', status = 'open' where id = $1::uuid`,
        [advisoryId],
      );
    });
    expect(await visibleCount("advisory_requests", service, advisoryId)).toBe(1);
    expect(await visibleCount("advisory_requests", as(BOB), advisoryId)).toBe(0);
    // And the author still sees their own, whatever the visibility says.
    expect(await visibleCount("advisory_requests", as(ALICE), advisoryId)).toBe(1);
  });
});
