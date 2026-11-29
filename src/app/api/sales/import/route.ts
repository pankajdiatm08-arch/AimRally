import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { salesGate } from "@/lib/leadops/gate";
import { importRowsToSignals } from "@/lib/leadops/connectors/inbound";
import { ingestPushedSignals } from "@/lib/leadops/service";
import type {
  LeadAuthMode,
  LeadConnectorKind,
  LeadPersona,
  LeadPlatform,
  LeadSourceConfig,
} from "@/lib/leadops/types";
import { importPayloadSchema } from "@/lib/leadops/validation";

export const dynamic = "force-dynamic";

/**
 * An authorised export.
 *
 * ⚠️  THIS IS THE ONLY PATH WHERE CONTACT DETAILS ARRIVE FOR PEOPLE WHO
 *     NEVER INTERACTED WITH US, so it carries the strictest ceremony in
 *     the module:
 *
 *       · `exportWasAuthorised: true` is a `z.literal(true)`, so the
 *         request is refused unless a human positively asserts it —
 *         the same shape 011 uses for a serving-government
 *         verification acknowledgement.
 *       · Every route is recorded as `authorised_export`, never
 *         `they_told_us`. They told the EXPORTER, who was permitted to
 *         pass it on; that is materially weaker and the score weights
 *         it lower for exactly that reason.
 *       · The source's `authorisation_note` (20 characters minimum,
 *         mandatory in 215) is where somebody has to write down what
 *         made the export lawful.
 *
 * ⚠️  WHAT THIS IS NOT: a way to upload a LinkedIn or Naukri page
 *     scrape, or an exported WhatsApp group transcript, under a
 *     different name. The ceremony above does not launder those — an
 *     export is only authorised if the party who collected the details
 *     had consent to pass them on, and a group chat's members gave
 *     nobody that.
 */
export async function POST(request: Request) {
  const gate = await salesGate();
  if (!gate.ok) {
    // 404 when the door is not configured, 401 when it is and this
    // caller has no cookie. Every route checks for itself: a page
    // guard does not protect an endpoint reachable with curl.
    return gate.reason === "unconfigured"
      ? fail("NOT_FOUND", "No such endpoint.", 404)
      : fail("UNAUTHENTICATED", "Sign in at /sales.", 401);
  }

  const parsed = importPayloadSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  const data = serviceStore();
  try {
    const { sources } = await data.leadops.sources();
    const found = sources.find((s) => s.id === d.sourceId);
    if (!found) return fail("NOT_FOUND", "No such source.", 404);

    if (found.authMode !== "authorized_export") {
      return fail(
        "VALIDATION_FAILED",
        "That source is not an authorised export. Create one, with a note saying what authorises it.",
        422,
        "sourceId"
      );
    }
    if (!found.enabled) {
      return fail("SOURCE_DISABLED", "That source has not been approved to run.", 409, "sourceId");
    }

    const source: LeadSourceConfig = {
      id: found.id,
      platform: found.platform as LeadPlatform,
      connector: found.connector as LeadConnectorKind,
      authMode: found.authMode as LeadAuthMode,
      label: found.label,
      personaHint: found.personaHint as LeadPersona,
      enabled: found.enabled,
      config: found.config,
      secretRef: null,
      cursorToken: found.cursorToken,
    };

    const signals = importRowsToSignals(source.platform, d.rows);
    const outcome = await ingestPushedSignals(
      data,
      source,
      d.targetPersona,
      signals,
      d.reason,
      /**
       * ⚠️  THE ONE PATH WHERE THE OPERATOR NAME MATTERS MOST (218). This
       *     is where contact details arrive for people who never
       *     interacted with us, on somebody's assertion that the export
       *     was authorised. An assertion nobody is named for is not an
       *     assertion.
       */
      gate.operator
    );
    return ok(outcome);
  } catch (e) {
    return failFromError(e);
  }
}
