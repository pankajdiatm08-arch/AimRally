#!/usr/bin/env node
/**
 * With `enableRefunds` ON, does a refund actually complete — and does it
 * reach the gateway?
 *
 * The fail-closed half is settled (probe-refund-fail-closed). This isolates
 * the allowed half, one call at a time, on an order of its own — the first
 * attempt spent a shared order's refundable balance in an earlier step and
 * then blamed the app for refusing the next request.
 *
 * ⚠️  264: THE CLASS HAS TO HAVE REALLY NOT HAPPENED.
 *
 *     Step A used to ask, as the learner, for `mentor_cancelled` on Ravi's
 *     seeded order — a class that was going ahead — and was paid ₹999 for
 *     it. That is the hole 264 closed, so A began failing. Now:
 *
 *       A0. the same request while the class is going ahead: CONFLICT, and
 *           nothing written;
 *       A.  its partner cancels it through the sanctioned route, and the
 *           same request is paid — in full, as non-delivery, at the gateway;
 *       B.  the same request AGAIN is the same refund (`duplicate: true`,
 *           same id), not a second one and not a refusal. Before 264 this
 *           step expected "the balance is now spent"; 264 keys a learner's
 *           refund per order, code and attempt, which is the stronger
 *           property — a double click is answered, not refused.
 *
 * ⚠️  PGLITE ONLY, AND IT NO LONGER READS mock-data/. It used to count rows
 *     in `mock-data/refunds.csv`, which only exists as the CSV mock's
 *     persisted state — i.e. it wrote a refund into the demo dataset to
 *     count it. Evidence now comes from Postgres through the app: the
 *     response, and the order's `room_paise` from the read-only quote.
 *     Its class and order are its own (scripts/lib/refund-probe-kit.mjs);
 *     flags are restored and read back.
 */
import { CannotRun, checker, refundProbeKit, requirePglite } from "./lib/refund-probe-kit.mjs";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
await requirePglite(BASE, "probe-refund-happy-path");

const kit = refundProbeKit(BASE, "isolating the refund happy path");
const result = checker();
const { check } = result;
const LEARNER = "raj"; // learner AND partner (SSC); a learner in a BPSC class here

const put = (orderId, reason) => kit.call(LEARNER, "PUT", "/api/payments/refund-quote",
  { orderId, situation: "mentor_cancelled", reason });

let exitCode = 0;
try {
  await kit.setFlag("enablePayments", true); // checkout, for the arrangement only
  await kit.setFlag("enableRefunds", true);

  const cls = await kit.createClass("happy path");
  const { orderId, amountPaise } = await kit.buySeat(LEARNER, cls.sessionId);
  console.log(`\nan order of its own: ${orderId.slice(0, 8)} · ${amountPaise} paise · paid and seated\n`);

  console.log("A0. PUT /refund-quote mentor_cancelled while the class is still going ahead");
  {
    const before = await kit.room(LEARNER, orderId);
    const r = await put(orderId, "isolating the happy path: not actually cancelled");
    check("refused CONFLICT", !r.ok && r.code === "CONFLICT", `${r.status} ${r.code ?? "ok"}`);
    const after = await kit.room(LEARNER, orderId);
    check("nothing written", before === amountPaise && after === before, `room ${before} -> ${after}`);
    check("the seat is still held", await kit.seated(LEARNER, cls.sessionId));
  }

  console.log("");
  const cancelled = await kit.cancelClass(cls);
  check("its partner cancels it through the sanctioned route", cancelled.ok,
    `${cancelled.status} ${cancelled.code ?? ""}`);

  console.log("\nA. the same request, now that the class did not happen");
  let first = null;
  {
    const r = await put(orderId, "isolating the happy path");
    first = r.data;
    console.log(`   ${r.status} ${JSON.stringify(r.data ?? { code: r.code })}`);
    check("accepted", r.ok, `${r.status} ${r.code ?? ""}`);
    check("as non-delivery", r.data?.reasonCode === "non_delivery", `reasonCode = ${r.data?.reasonCode}`);
    check("in full", r.data?.amountPaise === amountPaise, `${r.data?.amountPaise} of ${amountPaise}`);
    check("a new refund, not a replay", r.data?.duplicate === false, `duplicate = ${r.data?.duplicate}`);
    check("the gateway was asked, not just the ledger", Boolean(r.data?.gatewayRefundId),
      `gatewayRefundId = ${r.data?.gatewayRefundId || "(empty - money never left)"}`);
    check("nothing is left to refund", (await kit.room(LEARNER, orderId)) === 0);
  }

  console.log("\nB. the same call again");
  {
    const r = await put(orderId, "isolating the happy path twice");
    console.log(`   ${r.status} ${JSON.stringify(r.data ?? { code: r.code })}`);
    check("answered, not refused", r.ok, `${r.status} ${r.code ?? ""}`);
    check("it is the SAME refund", r.data?.duplicate === true && r.data?.refundId === first?.refundId,
      `duplicate = ${r.data?.duplicate}, ${r.data?.refundId?.slice?.(0, 8)} vs ${first?.refundId?.slice?.(0, 8)}`);
    check("still nothing left to refund - nothing was paid twice", (await kit.room(LEARNER, orderId)) === 0);
  }
} catch (e) {
  exitCode = e instanceof CannotRun ? 2 : 1;
  console.log(`\n  ${exitCode === 2 ? "CANNOT RUN" : "ERROR"} - ${e instanceof Error ? e.message : String(e)}`);
} finally {
  const flags = await kit.restoreFlags().catch((e) => ({ restored: [], drift: [`(could not restore: ${e.message})`] }));
  const left = await kit.cleanUp().catch((e) => [`(could not clean up: ${e.message})`]);
  console.log("");
  check("every flag is back as found", flags.drift.length === 0,
    flags.drift.length ? `DRIFTED: ${flags.drift.join(", ")}` : `restored ${flags.restored.join(", ")}`);
  check("no probe class is left in the catalogue", left.length === 0, left.join(", ") || "");
}

const bad = result.bad;
console.log(`\n${exitCode === 2 && bad === 0 ? "could not run" : bad === 0 && exitCode === 0 ? "all checks passed" : `${bad} check(s) failed`}\n`);
process.exit(exitCode === 2 && bad === 0 ? 2 : bad === 0 && exitCode === 0 ? 0 : 1);
