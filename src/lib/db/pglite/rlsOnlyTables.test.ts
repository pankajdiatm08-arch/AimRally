/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE TABLES WITH RLS ON AND NO POLICY — DELIBERATE, NAMED, AND LOCKED
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `verify:migrations` reports 11 tables that have RLS
 *      enabled and NO policy, which means every direct read and write is
 *      denied. That is a legitimate pattern — access goes through
 *      `security definer` RPCs instead — but it is indistinguishable, from
 *      the outside, from "somebody enabled RLS and forgot the policy".
 *
 *      A reviewer asked for the list to be documented rather than assumed
 *      safe, and they were right: 11 warnings that are always present are
 *      11 warnings nobody reads, which is exactly how the twelfth — an
 *      accident — would arrive unnoticed.
 *
 *  ⚠️  THIS TEST IS A LEDGER, NOT A SECURITY PROOF. It asserts the set has
 *      not changed. It does NOT prove the RPCs guarding these tables are
 *      correct — that is what `functions.test.ts` (every function called as
 *      four roles) and the cucumber visibility suite are for.
 *
 *      What it buys: a new deny-all table cannot appear silently. Adding
 *      one means editing this file, which means saying why.
 *
 *  ⚠️  DENY-ALL IS THE SAFE DIRECTION, WHICH IS WHY THE RISK IS SUBTLE.
 *      A missing policy fails CLOSED — the feature breaks loudly rather
 *      than leaking. The danger is the opposite mistake: somebody "fixes"
 *      the warning by adding a permissive policy to silence it, and turns
 *      an RPC-only table into a readable one. If you are here because a
 *      table on this list started refusing something, add the access to its
 *      RPC — do not add a policy to the table.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Each entry says WHY direct access is denied and which surface reaches the
 * table instead. Keep the reason specific enough to argue with.
 */
const RPC_ONLY_TABLES: Record<string, string> = {
  phone_signin_challenges:
    "One-time codes and attempt counters. A readable challenge row is a " +
    "readable OTP, and the caller is unauthenticated by definition — " +
    "there is no `auth.uid()` to scope a policy to. Reached only by " +
    "send/complete phone-signin RPCs (041).",
  campaign_waiting_resources:
    "The private waiting room of a pool. Membership decides visibility and " +
    "RLS grants whole rows, so a policy would expose the room to anyone " +
    "who can name the campaign.",
  campaign_waiting_questions:
    "As above — questions asked inside a pool's waiting room, visible to " +
    "members only.",
  campaign_waiting_votes:
    "Votes are aggregated deliberately. A direct read would reveal WHO " +
    "upvoted a question, which the product never shows.",
  campaign_creator_view_events:
    "A short-lived de-duplication ledger for creator reach. Direct rows " +
    "would reveal who viewed a campaign, so creators receive only the " +
    "privacy-thresholded aggregate through campaign_creator_reach (292).",
  partner_live_availability:
    "A partner's real-time availability. Readable only through the " +
    "matching path, not by learners browsing.",
  partner_availability_queue:
    "The matching queue itself. Exposing position and ordering would let a " +
    "partner infer other partners' standing.",
  session_scratchpads:
    "Shared in-class notes. Access follows enrolment in that session, " +
    "which is a join RLS cannot express without exposing the row first.",
  session_scratchpad_revisions:
    "Revision history of the above; same rule, and a revision is a " +
    "point-in-time copy of content that may since have been removed.",
  session_action_items:
    "Per-learner actions from a class. Scoped by enrolment, same reasoning.",
  external_entities:
    "Wider-network records from outside our own supply. Projected through " +
    "`externalDiscovery.search`, which applies visibility rules the raw " +
    "table does not carry.",
  external_evidence:
    "The evidence backing an external entity. Shown only alongside its " +
    "entity, never enumerable on its own.",
  ai_answer_cache:
    "241. AI answers keyed by a hash of the question. Written and read for " +
    "signed-out searches and background sweeps, so there is no user to scope " +
    "a policy to: service role only, through ai_cache_get / ai_record_outcome.",
  ai_usage_daily:
    "241. The day's AI call budget as spent, and the fallback counts. A row a " +
    "session could write is a budget a session could reset. Service role only; " +
    "staff read it through admin_ai_status (platform scope).",
  ai_settings:
    "241. The daily call budget. Changed only through admin_set_ai_settings, " +
    "which checks the platform scope and writes the audit row a direct UPDATE " +
    "would skip.",
  promotion_place_facts:
    "246. What staff checked about a Promote place. Organisers read it only " +
    "through promote_insights, which applies the organiser rule and both flags; " +
    "staff write it through promote_admin_save_place_facts, which audits.",
  promotion_place_topics:
    "246. A place's topics. Same rule as promotion_place_facts — read through " +
    "promote_insights, written by the same audited staff function.",
  promotion_insight_settings:
    "246. The fit score's thresholds, including the minimum number of people " +
    "below which a repeat buyer's spending is withheld from organisers — a " +
    "direct write could lower it to one. Read inside promote_insights only.",
  session_external_deliveries:
    "293. External classroom bearer URLs. Mentors manage them through the " +
    "validated delivery RPCs, while only the server-side, enrolled-seat " +
    "resolver may receive a join URL.",
  session_external_delivery_parts:
    "302. Continuation meeting bearer URLs. They are managed with the same " +
    "mentor-owned RPC as the primary delivery and released only by the " +
    "server-side seat/window resolver.",
  recording_download_settings:
    "294. Platform-owned default price and licence settings. Admin RPCs " +
    "validate, audit and expose only the safe configuration shape.",
  recording_download_offers:
    "294. Mentor rights statements and admin review state. The offer RPCs " +
    "apply role, recording and feature-flag checks before returning a view.",
  recording_download_orders:
    "294. A personal digital-product order ledger. Creation, buyer status " +
    "and provider binding go through narrowly scoped RPCs, never table reads.",
  recording_download_grants:
    "294. Personal download entitlements. Grant status and the service-only " +
    "storage-path resolver prove the buyer and revocation state without " +
    "enumerating grants.",
  recording_download_gateway_events:
    "294. Append-only payment-provider event ledger. Only the verified, " +
    "service-side webhook recorder may write or inspect these events.",
  recording_retention_settings:
    "301. Platform-owned recording lifetime policy. The platform-scoped " +
    "settings RPC validates and audits every read or change.",
  recording_storage_cleanup_jobs:
    "301. Service-only storage-deletion queue. Claim and finish functions " +
    "own retry tokens and deletion state; direct access could alter retention.",
  partner_onboarding_settings:
    "306. How a new tutor joins (documents / approval / instant). Read through " +
    "partner_onboarding_state(); set only by the platform-scoped, audited " +
    "admin_set_partner_onboarding_mode.",
};

/** Parse the migrations the same way `verify:migrations` does. */
function rlsOnlyTablesInTree(): string[] {
  const dir = join(process.cwd(), "supabase", "migrations");
  const sql = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(join(dir, f), "utf8"))
    .join("\n");

  const rlsOn = new Set<string>();
  for (const m of sql.matchAll(/alter\s+table\s+(?:public\.)?"?(\w+)"?\s+enable\s+row\s+level\s+security/gi)) {
    rlsOn.add(m[1]!);
  }
  const withPolicy = new Set<string>();
  for (const m of sql.matchAll(/create\s+policy\s+[\s\S]{0,200}?\son\s+(?:public\.)?"?(\w+)"?/gi)) {
    withPolicy.add(m[1]!);
  }
  return [...rlsOn].filter((t) => !withPolicy.has(t)).sort();
}

describe("tables that deny all direct access are a documented, closed set", () => {
  it("is actually reading the migrations", () => {
    // Non-vacuity: a wrong path or a broken regex would return [] and pass.
    const dir = join(process.cwd(), "supabase", "migrations");
    expect(readdirSync(dir).filter((f) => f.endsWith(".sql")).length).toBeGreaterThan(190);
  });

  it("every RPC-only table is documented, and every documented table is real", () => {
    const found = rlsOnlyTablesInTree();
    const documented = Object.keys(RPC_ONLY_TABLES).sort();

    const undocumented = found.filter((t) => !(t in RPC_ONLY_TABLES));
    expect(
      undocumented,
      undocumented.length
        ? `A table has RLS enabled and no policy, and nobody has said why:\n  ` +
          `${undocumented.join("\n  ")}\n\n` +
          `Deny-all fails CLOSED, so this will surface as a broken feature, not a leak. ` +
          `Add it to RPC_ONLY_TABLES with the reason — or, if it should be readable, ` +
          `add the policy. Do NOT add a permissive policy just to silence the warning.`
        : "",
    ).toEqual([]);

    const stale = documented.filter((t) => !found.includes(t));
    expect(
      stale,
      stale.length ? `Documented but no longer deny-all (policy added, or table gone): ${stale.join(", ")}` : "",
    ).toEqual([]);
  });

  /*
   * The count is asserted separately so the failure message can say which
   * direction it moved. `verify:migrations` reports the same number.
   */
  it("holds the count `verify:migrations` reports", () => {
    expect(rlsOnlyTablesInTree()).toHaveLength(28);
  });
});
