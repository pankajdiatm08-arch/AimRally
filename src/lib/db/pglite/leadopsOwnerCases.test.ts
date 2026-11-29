import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * Two of the owner's LeadOps cases, on real Postgres.
 *
 * S6 #44 — "Imported learner lead creates no fake profile". Every import
 * (`/api/sales/import` → `ingestPushedSignals`) and every connector run lands
 * through `leadops_ingest_signal`; called here with a learner-shaped lead that
 * carries a name, a handle and a profile URL, it must create the lead and
 * NOTHING in identity: no auth user, profile, role, learner profile or partner
 * profile. (searchIsolation B/F assert the same over every deployed function
 * and the LeadOps code; this drives the real write.)
 *
 * S3 #127 — "Source removed → historical evidence intact" — for
 * LeadOps. (The demand-signals half — a connector removed
 * from the registry — is `S3-127` in src/lib/demandSignals/demandSignals.test.ts
 * and the campaign-demand-signals probe.)
 *
 * The product has no "delete source" action (a source is switched off); a
 * source row can still go, by hand or by a future cleanup. Whatever happens,
 * the lead it found and the evidence it recorded — the post, its URL, when
 * it was seen — must survive. 215 declares `lead_activities.source_id ...
 * on delete set null` for exactly this; this file proves it behaves, because
 * an append-only trigger on the evidence would turn that SET NULL into an
 * error (211's lesson), and then the delete must be refused, not half-done.
 */
const service: SessionContext = { role: "service_role", userId: null };
const BOOT_MS = 240_000;
type Json = Record<string, unknown>;

async function one<T>(text: string, params: unknown[] = []): Promise<T | undefined> {
  return withSession(service, async (sql) => (await sql.query<T>(text, params)).rows[0]);
}

const IDENTITY_COUNTS = `select (select count(*) from auth.users)::int users, (select count(*) from public.profiles)::int profiles,
  (select count(*) from public.role_memberships)::int roles, (select count(*) from public.learner_profiles)::int learners,
  (select count(*) from public.mentor_profiles)::int partners`;

describe("S6 #44 and S3 #127 — LeadOps leads, identities and evidence", () => {
  let source = "";
  let lead = "";
  let identityBefore: Json | undefined;
  beforeAll(async () => {
    identityBefore = await one<Json>(IDENTITY_COUNTS);
    const s = await one<{ v: Json }>(
      `select public.leadops_upsert_source(
         null::uuid, 'youtube', 'youtube_comments', 'public_api', 's127-source', 'learner',
         'Test fixture for owner case S3 #127. Never reaches a real API.',
         '{}'::jsonb, null::text, 30, true, 'owner case S3 #127 fixture', 's127-fixture') as v`);
    source = String(s?.v?.sourceId ?? "");
    const l = await one<{ v: Json }>(
      `select public.leadops_ingest_signal(
         null::uuid, $1::uuid, 's127-signal-0000001', 's127-identity-0000001', now() - interval '2 days',
         'Need a BPSC mains answer-writing mentor this month.',
         'S127 Person', 's127handle', 'https://www.youtube.com/@s127person', 'https://www.youtube.com/watch?v=s127', 'learner',
         '[]'::jsonb, '[]'::jsonb, '{}'::jsonb) as v`, [source]);
    lead = String(l?.v?.leadId ?? "");
  }, BOOT_MS);

  it("S6-44 an imported learner lead (name, handle, profile URL) is a lead only: no account, profile, role, learner profile or partner profile is created", async () => {
    expect(lead).toMatch(/^[0-9a-f-]{36}$/);
    const after = await one<Json>(IDENTITY_COUNTS);
    expect(after).toEqual(identityBefore);
    // …and nothing in identity carries the lead's name.
    const named = await one<{ n: number }>(`select count(*)::int n from public.profiles where full_name = 'S127 Person'`);
    expect(named?.n).toBe(0);
    const leadRow = await one<{ n: number }>(`select count(*)::int n from public.crm_leads where id = $1::uuid`, [lead]);
    expect(leadRow?.n).toBe(1);
  }, BOOT_MS);

  it("S3-127 removing the source keeps the lead and its evidence (the post, its URL, when it was seen); only the link to the source is cleared", async () => {
    expect(source).toMatch(/^[0-9a-f-]{36}$/);
    expect(lead).toMatch(/^[0-9a-f-]{36}$/);
    const before = await one<{ n: number; excerpt: string; url: string | null; observed: string }>(
      `select count(*) over ()::int n, text_excerpt excerpt, source_url url, observed_at::text observed
         from public.lead_activities where lead_id = $1::uuid and source_id = $2::uuid`, [lead, source]);
    expect(before?.n).toBe(1);

    let refused: string | null = null;
    try {
      await withSession(service, async (sql) => {
        await sql.exec("reset role");
        await sql.query(`delete from public.lead_sources where id = $1::uuid`, [source]);
      });
    } catch (e) {
      refused = e instanceof Error ? e.message : String(e);
    }

    const leadRow = await one<{ n: number }>(`select count(*)::int n from public.crm_leads where id = $1::uuid`, [lead]);
    const after = await one<{ n: number; excerpt: string; url: string | null; observed: string; source_id: string | null }>(
      `select count(*) over ()::int n, text_excerpt excerpt, source_url url, observed_at::text observed, source_id::text
         from public.lead_activities where lead_id = $1::uuid`, [lead]);
    const sourceLeft = await one<{ n: number }>(`select count(*)::int n from public.lead_sources where id = $1::uuid`, [source]);

    expect(leadRow?.n, "the lead survives").toBe(1);
    expect(after?.n, "its evidence survives").toBe(1);
    expect(after?.excerpt).toBe(before?.excerpt);
    expect(after?.url).toBe(before?.url);
    expect(after?.observed).toBe(before?.observed);
    if (refused === null) {
      // Deleted: the evidence no longer points at a source that is gone.
      expect(sourceLeft?.n).toBe(0);
      expect(after?.source_id).toBeNull();
    } else {
      // Refused (an append-only rule on the evidence): nothing half-done.
      expect(sourceLeft?.n).toBe(1);
      expect(after?.source_id).toBe(source);
    }
  }, BOOT_MS);
});
