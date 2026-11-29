/**
 * 246 — Promote insights. Server-only glue: the flag gate and the one read.
 * Nothing here is imported by a client component.
 */
import type { NextResponse } from "next/server";
import { fail, failDisabled } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { demandVocabulary } from "@/lib/demandSignals/vocabularyStore";
import { PROMOTE_FLAG } from "@/lib/promote/vocabulary";
import { buildInsights } from "./service";
import type { PromoteInsights } from "./types";
import { PROMOTE_INSIGHTS_FLAG } from "./vocabulary";

/** Both flags, as resolved for the caller. Fails closed: an unreadable config reads as off. */
export async function insightsEnabled(): Promise<boolean> {
  const config = await getConfig();
  return config.flags[PROMOTE_FLAG] === true && config.flags[PROMOTE_INSIGHTS_FLAG] === true;
}

export type InsightsGate = { ok: true; userId: string } | { ok: false; response: NextResponse };

/**
 * The early, readable refusal — 401 signed out, the shared "not available"
 * with either flag off. The authority is `promote_insights`, which checks the
 * flags, the organiser rule and the scope again in Postgres.
 */
export async function insightsGate(): Promise<InsightsGate> {
  const identity = await getIdentity();
  if (!identity) return { ok: false, response: fail("UNAUTHENTICATED", "Sign in required.", 401) };
  if (!(await insightsEnabled())) return { ok: false, response: failDisabled() };
  return { ok: true, userId: identity.userId };
}

/** One pool's insights. Throws what the database raises; callers map it. */
export async function promoteInsightsFor(campaignId: string): Promise<PromoteInsights> {
  const [raw, { vocabulary, synonyms }] = await Promise.all([store().promote.insights(campaignId), demandVocabulary()]);
  return buildInsights(raw, vocabulary, synonyms);
}
