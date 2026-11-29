/**
 * 235 — server-only glue for the routes: the flag gate, the refusal copy,
 * the pool as the matcher reads it, and the AI dependency.
 */
import { NextResponse } from "next/server";
import { ai } from "@/lib/ai";
import type { AiUnderstanding } from "@/lib/ai/contract";
import { fail, failDisabled, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { understandCampaign, type CampaignUnderstanding, type Synonym } from "./understand";
import { DEMAND_SIGNALS_FLAG } from "./vocabulary";
import { demandVocabulary } from "./vocabularyStore";
import type { Vocabulary } from "./vocabularyModel";

export type DemandGate = { ok: true; userId: string } | { ok: false; response: NextResponse };

/**
 * Signed out is 401 whatever the flag says; signed in with the flag off is
 * the shared "not available". The authority is Postgres, which checks the
 * flag, the organiser rule and the scope again.
 */
export async function demandGate(): Promise<DemandGate> {
  const identity = await getIdentity();
  if (!identity) return { ok: false, response: fail("UNAUTHENTICATED", "Sign in required.", 401) };
  if (!(await isEnabled(DEMAND_SIGNALS_FLAG))) return { ok: false, response: failDisabled() };
  return { ok: true, userId: identity.userId };
}

const COPY: Record<string, { status: number; message: string }> = {
  FORBIDDEN: { status: 403, message: "Only this pool's organiser can see or change who is asking for it." },
  NOT_FOUND: { status: 404, message: "That is no longer available. Reload the page to see the current list." },
  CAMPAIGN_CLOSED: { status: 409, message: "This pool is over, so nothing more can be added to it." },
  CONFLICT: { status: 409, message: "The poster asked not to be contacted, so this cannot be marked as contacted." },
  RATE_LIMITED: { status: 429, message: "That is the limit for today. Try again tomorrow." },
  CONTACT_DETAILS_NOT_ALLOWED: {
    status: 422,
    message: "This post still contains contact details. Delete them and paste the rest — the poster's details are never stored.",
  },
  VALIDATION_FAILED: { status: 422, message: "Check the details and try again." },
  REASON_REQUIRED: { status: 422, message: "A reason is required for this and is recorded in the audit log." },
};

function codeOf(error: unknown): string | null {
  return typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : null;
}

export function demandFail(error: unknown, overrides: Partial<Record<string, string>> = {}): NextResponse {
  const code = codeOf(error);
  const entry = code ? COPY[code] : undefined;
  if (code && entry) return fail(code, overrides[code] ?? entry.message, entry.status);
  return failFromError(error);
}

/**
 * The AI dependency: the shared free-AI layer. It gates itself
 * (`enableAiUnderstanding` + `enableAiDemandUnderstanding`) and answers null
 * whenever it cannot help — null is a complete answer, the vocabulary path
 * runs alone. Tests pass `null` explicitly.
 */
export function demandAi(): AiUnderstanding | null {
  try {
    return ai();
  } catch {
    return null;
  }
}

export type PoolContext = {
  campaignId: string;
  title: string;
  understanding: CampaignUnderstanding;
  vocabulary: Vocabulary;
  synonyms: Synonym[];
};

/** The pool as the matcher reads it: its words, its track, its status. */
export async function poolContext(campaignId: string): Promise<PoolContext | null> {
  const campaign = await store().campaigns.summary(campaignId);
  if (!campaign) return null;
  const [config, { vocabulary, synonyms }] = await Promise.all([getConfig(), demandVocabulary()]);
  const understanding = understandCampaign(
    {
      title: campaign.title,
      description: campaign.description,
      mentorOutline: campaign.mentorOutline,
      verticalKey: campaign.verticalKey,
      verticalLabel: verticalLabel(config.verticals, campaign.verticalKey),
      status: campaign.status,
      mentorId: campaign.mentorId,
    },
    vocabulary,
    { synonyms },
  );
  return { campaignId, title: campaign.title, understanding, vocabulary, synonyms };
}
