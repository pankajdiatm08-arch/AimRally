#!/usr/bin/env node
/**
 * The situation-driven refund must fail closed, and when it is allowed it
 * must actually reach the gateway.
 *
 * Before the fix, `PUT /api/payments/refund-quote` — the endpoint behind the
 * learner's "Withdraw and get ₹999 back" button — wrote a refund row and
 * issued a credit note with every money flag off, and never submitted
 * anything to the gateway, because it called the repository directly instead
 * of the guarded service wrapper of the same name.
 *
 * "Refused" and "refused but wrote anyway" look identical from the outside,
 * so every refusal here is paired with evidence that nothing was written:
 * the order's `room_paise`, read from Postgres through the read-only quote,
 * moves the moment ANY refund is pending or paid on it.
 *
 * ⚠️  264 CHANGED TWO THINGS THIS PROBE ASSERTED, AND BOTH ARE TIGHTER NOW.
 *
 *     · A learner's `POST /api/payments/refund` — the amount-driven door —
 *       is staff-only: the order's own learner is FORBIDDEN, whatever the
 *       amount. This probe used to treat it as the learner's "amount-driven
 *       refund". It now asserts the door refuses the learner, with refunds
 *       on, before and after a refund is genuinely owed. The learner's
 *       refund goes through the learner path, `PUT /api/payments/refund-quote`
 *       — the request the withdrawal screen sends.
 *     · The allowed path used to ask for `mentor_cancelled` on Ravi's seeded
 *       order, a class that was going ahead, and was paid ₹999. That is the
 *       hole 264 closed. The probe now asks it while its own class is going
 *       ahead (CONFLICT, nothing written), has the partner cancel the class
 *       through the sanctioned route, and only then expects it paid — at
 *       the gateway, as non-delivery.
 *
 * ⚠️  AND THE WITHDRAWAL SWITCH. With `enableLearnerWithdrawalRefunds` off a
 *     withdrawal is refused and the seat is KEPT — the withdrawal screen now
 *     says exactly that, so the probe checks the seat really is kept. And
 *     non-delivery is never behind that switch: leaving a class that did not
 *     go ahead is refunded as non-delivery with the switch off (refundPolicy
 *     `withdrawalBlockedBySwitch`), and is the SAME refund as the cancellation
 *     claim, not a second one.
 *
 * ⚠️  PGLITE ONLY, AND IT NO LONGER READS mock-data/. It used to count rows
 *     in `mock-data/refunds.csv` — which only exists because the CSV mock
 *     persists every write into the demo dataset. Its class and order are
 *     its own (scripts/lib/refund-probe-kit.mjs); flags are restored and
 *     read back.
 */
import { CannotRun, checker, refundProbeKit, requirePglite } from "./lib/refund-probe-kit.mjs";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
await requirePglite(BASE, "probe-refund-fail-closed");

const kit = refundProbeKit(BASE, "refund fail-closed check");
const result = checker();
const { check } = result;
const LEARNER = "learner"; // Ravi

const put = (orderId, situation, reason) =>
  kit.call(LEARNER, "PUT", "/api/payments/refund-quote", { orderId, situation, reason });
const staffDoor = (orderId) =>
  kit.call(LEARNER, "POST", "/api/payments/refund", { orderId, amountPaise: 9900, reason: "fail-closed check: an amount the learner chose" });
const line = (label, r) =>
  console.log(`  ${label} -> ${r.status} ok=${r.ok} ${r.code ?? ""} ${JSON.stringify(r.data ?? {}).slice(0, 150)}`);

let exitCode = 0;
try {
  await kit.setFlag("enablePayments", true); // checkout, for the arrangement only
  const cls = await kit.createClass("fail closed");
  const { orderId, amountPaise } = await kit.buySeat(LEARNER, cls.sessionId);
  const unchanged = async (label) => {
    const room = await kit.room(LEARNER, orderId);
    check(label, room === amountPaise, `room ${room} of ${amountPaise}`);
  };
  console.log(`\nan order of its own: ${orderId.slice(0, 8)} · ${amountPaise} paise · paid and seated`);

  console.log("\n=== enableRefunds OFF: nothing may be written ===");
  await kit.setFlag("enableRefunds", false);
  {
    const withdraw = await put(orderId, "learner_withdrawal", "fail-closed check: the learner withdrew");
    line("PUT /refund-quote learner_withdrawal", withdraw);
    check("the learner's withdrawal is refused", !withdraw.ok && withdraw.code === "FEATURE_DISABLED",
      `${withdraw.status} ${withdraw.code}`);
    const claim = await put(orderId, "mentor_cancelled", "fail-closed check: a claimed cancellation");
    check("a non-delivery claim is refused too, before anything is priced", !claim.ok && claim.code === "FEATURE_DISABLED",
      `${claim.status} ${claim.code}`);
    const staff = await staffDoor(orderId);
    check("the staff door is refused as well", !staff.ok && staff.code === "FEATURE_DISABLED",
      `${staff.status} ${staff.code}`);
    await unchanged("no refund was written");
    check("the seat is still held", await kit.seated(LEARNER, cls.sessionId));
  }

  console.log("\n=== enableRefunds ON, enableLearnerWithdrawalRefunds OFF ===");
  await kit.setFlag("enableRefunds", true);
  await kit.setFlag("enableLearnerWithdrawalRefunds", false);
  {
    const withdraw = await put(orderId, "learner_withdrawal", "fail-closed check: withdrawing while withdrawals are paused");
    line("PUT /refund-quote learner_withdrawal", withdraw);
    check("a withdrawal from a class going ahead is refused", !withdraw.ok && withdraw.code === "FEATURE_DISABLED",
      `${withdraw.status} ${withdraw.code}`);
    await unchanged("no refund was written");
    check("the seat is KEPT, which is what the withdrawal screen now says", await kit.seated(LEARNER, cls.sessionId),
      "it used to promise 'you can still give up your seat' and could not");
  }

  console.log("\n=== enableRefunds ON: who may refund, and only for what happened ===");
  {
    const staff = await staffDoor(orderId);
    line("POST /refund as the order's learner", staff);
    check("the staff-only door refuses the learner", !staff.ok && staff.code === "FORBIDDEN",
      `${staff.status} ${staff.code} - a learner's refund is the policy's, never an amount they choose (264)`);
    const claim = await put(orderId, "mentor_cancelled", "fail-closed check: the class is in fact going ahead");
    line("PUT /refund-quote mentor_cancelled, class going ahead", claim);
    check("non-delivery on a class going ahead is refused", !claim.ok && claim.code === "CONFLICT",
      `${claim.status} ${claim.code}`);
    await unchanged("no refund was written");
  }

  const cancelled = await kit.cancelClass(cls);
  check("its partner cancels the class through the sanctioned route", cancelled.ok,
    `${cancelled.status} ${cancelled.code ?? ""}`);

  let claimed = null;
  {
    const allowed = await put(orderId, "mentor_cancelled", "fail-closed check: the partner cancelled");
    claimed = allowed.data;
    line("PUT /refund-quote mentor_cancelled, class cancelled", allowed);
    check("the refund goes through", allowed.ok === true, `${allowed.status} ${allowed.code ?? ""}`);
    check("as non-delivery, in full", allowed.data?.reasonCode === "non_delivery" && allowed.data?.amountPaise === amountPaise,
      `reasonCode=${allowed.data?.reasonCode} amount=${allowed.data?.amountPaise}`);
    check("with the withdrawal switch still off - non-delivery is never behind it", allowed.ok === true);
    /**
     * The point of routing through the service: the gateway is actually
     * asked. Read from THIS response, not from the last row in a table —
     * the first version of this check read `.at(-1)` of a CSV and blamed a
     * row an earlier drive had left behind.
     */
    check("the gateway was asked, not just the ledger", Boolean(allowed.data?.gatewayRefundId),
      `gatewayRefundId=${allowed.data?.gatewayRefundId || "(empty - money never left)"}`);
  }
  {
    const leave = await put(orderId, "learner_withdrawal", "fail-closed check: leaving a class that did not go ahead");
    line("PUT /refund-quote learner_withdrawal, class cancelled, switch off", leave);
    check("leaving a class that did not go ahead is not behind the withdrawal switch", leave.ok === true,
      `${leave.status} ${leave.code ?? ""}`);
    check("…and it is the SAME refund, not a second one",
      leave.data?.duplicate === true && leave.data?.refundId === claimed?.refundId,
      `duplicate=${leave.data?.duplicate}`);
    check("nothing is left to refund - nothing was paid twice", (await kit.room(LEARNER, orderId)) === 0);
  }
  {
    const staff = await staffDoor(orderId);
    check("the staff door still refuses the learner once a refund is genuinely owed", !staff.ok && staff.code === "FORBIDDEN",
      `${staff.status} ${staff.code}`);
    const bogus = await kit.call(LEARNER, "PUT", "/api/payments/refund-quote",
      { orderId: "33333333-3333-4333-8333-999999999999", situation: "mentor_cancelled", reason: "an order that does not exist" });
    check("an unknown order is refused", !bogus.ok && bogus.status < 500, `${bogus.status} ${bogus.code}`);
  }
} catch (e) {
  exitCode = e instanceof CannotRun ? 2 : 1;
  console.log(`\n  ${exitCode === 2 ? "CANNOT RUN" : "ERROR"} - ${e instanceof Error ? e.message : String(e)}`);
} finally {
  console.log("");
  const flags = await kit.restoreFlags().catch((e) => ({ restored: [], drift: [`(could not restore: ${e.message})`] }));
  const left = await kit.cleanUp().catch((e) => [`(could not clean up: ${e.message})`]);
  check("every flag is back as found", flags.drift.length === 0,
    flags.drift.length ? `DRIFTED: ${flags.drift.join(", ")}` : `restored ${flags.restored.join(", ")}`);
  check("no probe class is left in the catalogue", left.length === 0, left.join(", ") || "");
}

const bad = result.bad;
console.log(`\n=== ${exitCode === 2 && bad === 0 ? "could not run" : bad === 0 && exitCode === 0 ? "all clear" : `${bad} FAILURES`} ===`);
process.exit(exitCode === 2 && bad === 0 ? 2 : bad === 0 && exitCode === 0 ? 0 : 1);
