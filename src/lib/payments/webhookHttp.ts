/**
 * How a webhook outcome is answered over HTTP — shared by every provider's
 * route so the guarantees cannot drift between them:
 *
 *   200  anything well-formed, INCLUDING a duplicate or an unmatched order:
 *        a gateway that receives a 500 retries forever, and the retry storm
 *        is worse than the missed event;
 *   400  a signature that does not verify — a hostile or misconfigured
 *        caller; it moves nothing and does not invite a retry;
 *   409  an amount mismatch — a real problem a retry will not fix;
 *   500  only an internal failure, so the gateway retries.
 *
 * Returns plain data (no `next/server`), so it is unit-testable.
 */
export async function webhookOutcome(
  run: () => Promise<{ duplicate: boolean; movedMoney: boolean }>,
  label = "webhook",
): Promise<{ status: number; body: Record<string, unknown> }> {
  try {
    const result = await run();
    return { status: 200, body: { ok: true, duplicate: result.duplicate, movedMoney: result.movedMoney } };
  } catch (e) {
    const code =
      typeof e === "object" && e !== null && "code" in e
        ? String((e as { code: unknown }).code)
        : "INTERNAL_ERROR";
    if (code === "FORBIDDEN") {
      return { status: 400, body: { ok: false, error: "invalid signature" } };
    }
    if (code === "CONFLICT") {
      console.error(`[payments] ${label} amount mismatch`, e);
      return { status: 409, body: { ok: false, error: "amount mismatch" } };
    }
    console.error(`[payments] ${label} failed`, e);
    return { status: 500, body: { ok: false } };
  }
}
