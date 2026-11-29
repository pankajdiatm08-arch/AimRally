import { fail, failFromError } from "@/lib/api/response";
import { CODE_STATUS } from "@/lib/api/codes";
import { payoutRefusalCopy } from "@/lib/payments/payoutMethods";

/**
 * 283. A refusal from a payout-method function, with the sentence written for
 * it; anything else goes through the ordinary curated envelope. Only known
 * wordings are matched, so no driver text reaches the caller.
 */
export function payoutRefusal(e: unknown) {
  const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : null;
  const message = typeof e === "object" && e !== null && "message" in e ? String((e as { message: unknown }).message) : "";
  const copy = payoutRefusalCopy(message);
  if (code && code !== "INTERNAL_ERROR" && copy && code in CODE_STATUS) {
    return fail(code, copy, CODE_STATUS[code]);
  }
  return failFromError(e);
}
