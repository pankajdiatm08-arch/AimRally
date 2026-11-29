/**
 * The in-app call routes' error envelope.
 *
 * Postgres refuses with an existing code plus a detail —
 * `FORBIDDEN: in_app_call=seat_not_confirmed` — so the HTTP status comes
 * from the shared code table (no new codes were added to it) and the
 * sentence comes from `messages.ts`. The detail travels as `reason`, which
 * is what the class page and the probe key on; the sentence is for people.
 *
 * Same envelope as `src/lib/api/response.ts` (`{ ok, error: { code, message } }`)
 * with one extra field, so every existing client helper still reads it.
 */
import { NextResponse } from "next/server";
import { brand } from "@/config/brand";
import { terms } from "@/config/terminology";
import { CODE_STATUS } from "@/lib/api/codes";
import { failFromError, UNAVAILABLE_MESSAGE } from "@/lib/api/response";
import { resolveBrand } from "@/lib/branding/runtime";
import { getConfig } from "@/lib/config/flags";
import { refusalMessage, type CopyContext } from "./messages";
import { CALL_SETTINGS_DEFAULTS } from "./stateMachine";
import type { CallSide } from "./types";

const DETAIL = /in_app_call=([a-z_]+)/;

/** The `in_app_call=` detail Postgres (or the mock) put in a refusal, if any. */
export function refusalDetail(e: unknown): string | null {
  const message = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return DETAIL.exec(message)?.[1] ?? null;
}

function codeOf(e: unknown): string | null {
  return typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : null;
}

/** Brand name and partner label for the request — never a literal (CLAUDE.md). */
export async function copyContext(): Promise<CopyContext> {
  const config = await getConfig();
  return {
    brandName: resolveBrand(config.branding).name,
    partner: config.terms.partner,
    eligibleDays: CALL_SETTINGS_DEFAULTS.eligibleDaysAfterClass,
  };
}

export function callFail(code: string, message: string, status: number, reason?: string | null) {
  return NextResponse.json(
    { ok: false, error: { code, message, ...(reason ? { reason } : {}) } },
    { status },
  );
}

function messageFor(code: string, reason: string | null, ctx: CopyContext, side: CallSide | null): string {
  switch (code) {
    case "UNAUTHENTICATED": return "Sign in required.";
    case "FEATURE_DISABLED": return UNAVAILABLE_MESSAGE;
    case "ROLE_NOT_HELD": return `Only a ${ctx.partner} can change this.`;
    case "NOT_FOUND": return "That call isn't available.";
    case "VALIDATION_FAILED":
      return reason === "callee_required" ? "Choose who to call." : "That request was not valid.";
    case "CONFLICT":
      if (reason === "call_over") return "This call has already ended.";
      if (reason === "answer_before_accept") return "The call hasn't been answered yet.";
      return refusalMessage(reason, ctx, side);
    default:
      return refusalMessage(reason, ctx, side);
  }
}

/**
 * Map anything a call service throws onto a response. A refusal with a code
 * the shared table knows gets its curated sentence; anything else is the
 * standard 500 with a correlation id (and nothing from the driver leaks).
 */
export async function callFailure(e: unknown, side: CallSide | null = null) {
  const code = codeOf(e);
  if (code && code in CODE_STATUS && code !== "INTERNAL_ERROR") {
    const reason = refusalDetail(e);
    const ctx = await copyContext().catch((): CopyContext => ({ brandName: brand.name, partner: terms.partner }));
    const message = messageFor(code, reason, ctx, side);
    return callFail(code, message, CODE_STATUS[code] ?? 400, reason);
  }
  return failFromError(e);
}
