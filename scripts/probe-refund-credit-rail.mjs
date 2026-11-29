#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DOES A REFUND EVER ACTUALLY TAKE THE CREDIT RAIL?
 * ═══════════════════════════════════════════════════════════════════════
 *  159 built `resolve_refund_rail` and `settle_refund_as_credit` and neither
 *  had a caller. Every refund went to the gateway as cash; credit could only
 *  be created by an admin hand-adjusting a balance. The rail existed and was
 *  not a rail.
 *
 *  Four things have to be true, and the last two are the ones that would
 *  quietly not be:
 *
 *    1. with the rail OFF, nothing changes — refunds are cash
 *    2. with a credit default, a withdrawal lands as credit and NO gateway
 *       refund id is issued, because no money moved through Razorpay
 *    3. non-delivery is still CASH whatever the platform default says
 *    4. unless the learner asks for credit themselves
 *
 *  ⚠️  264: "THE CLASS DID NOT HAPPEN" HAS TO BE TRUE NOW, SO §3 AND §4
 *      ARRANGE IT.
 *
 *      Both phases used to ask, as the learner, for `mentor_no_show` on a
 *      class that was going ahead, and were paid in full for it. That was
 *      the hole migration 264 closed (a learner naming any situation), so
 *      both phases began failing — correctly. They now ask on their own
 *      class while it is still going ahead and require CONFLICT with nothing
 *      written; then its partner cancels it through the sanctioned route
 *      (`POST /api/sessions/:id/cancel`), and the learner asks for
 *      `mentor_cancelled`, which is what really happened.
 *
 *  ⚠️  ITS OWN CLASSES AND SEATS, NOT THE TEST LAB, AND NOT THE MOCK.
 *
 *      A withdrawal refunds an order, so every phase needs an order of its
 *      own — a second phase against a spent order fails for a reason that
 *      has nothing to do with the rail (a first version of this script
 *      reported four failures of its own making that way). It used to mint a
 *      fresh learner per phase through the Test Lab persona factory. That
 *      factory is mock-only and persists into `mock-data/*.csv`, and the
 *      probe could not cancel the shared fixture class those personas were
 *      seated in without cancelling a demo class for real.
 *
 *      So: two disposable classes of its own (scripts/lib/refund-probe-kit),
 *      one seat each for five ordinary personas, bought and captured
 *      through the real checkout. Balances are compared before and after
 *      rather than assumed to start at zero, so a rerun is still exact.
 *
 *  ⚠️  THE RAIL IS SET ON THE PARTNER'S OWN GRANT, NOT THE PLATFORM'S.
 *
 *      This used to POST `scope: "platform"` three times. On real Postgres
 *      only the first can succeed: `set_refund_grant` (158) upserts with
 *      `on conflict (scope, subject_id) where subject_id is not null`, which
 *      is not the index a platform row conflicts on
 *      (`refund_grants_platform_unique`), so a second platform write is a
 *      unique violation — answered 409 — and the platform row could neither
 *      be switched between phases nor put back. A mentor grant is the tier
 *      `resolve_refund_rail` reads FIRST, it upserts cleanly, and it is
 *      restored to exactly what that partner resolved to before. The rail
 *      under test (`resolve_refund_rail` → `settle_refund_as_credit`) is the
 *      same either way.
 *
 *  ⚠️  PGLITE ONLY. Writes orders, refunds, credit and classes; refuses any
 *      other driver before the first write. Flags and rails are restored
 *      and READ BACK; anything that did not match is printed and fails the
 *      run.
 */
import { CannotRun, checker, refundProbeKit, requirePglite } from "./lib/refund-probe-kit.mjs";

const BASE = process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:3000";
await requirePglite(BASE, "probe-refund-credit-rail");

const kit = refundProbeKit(BASE, "credit rail probe");
const result = checker();
const { check } = result;

const RUPEE = String.fromCharCode(0x20b9);
async function balancePaise(who) {
  const { html } = await kit.pageHtml(who, "/credit");
  const m = html.match(new RegExp(`tracking-tight[^>]*>${RUPEE}([\\d,]+(?:\\.\\d+)?)<`));
  return m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null;
}

const act = (who, orderId, situation, reason, railPreference) =>
  kit.call(who, "PUT", "/api/payments/refund-quote", {
    orderId, situation, reason,
    ...(railPreference ? { railPreference } : {}),
  });

// ── Rails, at the partner's own grant, put back as found ───────────────
async function grants() {
  const r = await kit.call("admin", "GET", "/api/admin/refund-grants");
  if (!r.ok) throw new CannotRun(`could not read the refund grants: ${r.status} ${r.code ?? ""}`);
  return r.data?.grants ?? [];
}
async function userIdOf(who) {
  const r = await kit.call(who, "GET", "/api/me");
  const id = r.data?.user?.id;
  if (!id) throw new CannotRun(`could not resolve ${who}'s user id`);
  return id;
}

const railBefore = new Map(); // mentor id -> their grant as found, or null
/** What a partner with NO row of their own resolves to: the platform row, else 158's defaults. */
const inherited = (platform) => ({
  canInitiate: platform ? platform.canInitiate : true,
  canSetPolicy: platform ? platform.canSetPolicy : false,
  allowedTiers: platform?.allowedTiers ?? null,
});

async function setRail(mentorIds, rail, mayChoose) {
  const all = await grants();
  const platform = all.find((g) => g.scope === "platform") ?? null;
  for (const mentorId of mentorIds) {
    if (!railBefore.has(mentorId)) {
      // A group grant sits between a partner's own row and the platform's,
      // so with one present "put back what they inherited" cannot be proved.
      if (all.some((g) => g.scope === "mentor_group")) {
        throw new CannotRun("a mentor-group refund grant exists, so this probe cannot prove it would leave the partner's grant equivalent to before");
      }
      railBefore.set(mentorId, all.find((g) => g.scope === "mentor" && g.subjectId === mentorId) ?? null);
    }
    const before = railBefore.get(mentorId);
    const capability = before
      ? { canInitiate: before.canInitiate, canSetPolicy: before.canSetPolicy, allowedTiers: before.allowedTiers }
      : inherited(platform);
    const r = await kit.call("admin", "POST", "/api/admin/refund-grants", {
      scope: "mentor", subjectId: mentorId, ...capability,
      defaultRefundRail: rail, allowLearnerRailChoice: mayChoose,
      reason: `credit rail probe: this partner's refunds default to ${rail}`,
    });
    if (!r.ok) throw new Error(`could not set the rail for ${mentorId}: ${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
  }
}

/** Back to the row as found; with no row before, a row that resolves exactly as no row did. */
async function restoreRails() {
  const drift = [];
  const platform = (await grants()).find((g) => g.scope === "platform") ?? null;
  for (const [mentorId, before] of railBefore) {
    const body = before
      ? { canInitiate: before.canInitiate, canSetPolicy: before.canSetPolicy, allowedTiers: before.allowedTiers,
          defaultRefundRail: before.defaultRefundRail, allowLearnerRailChoice: before.allowLearnerRailChoice }
      : { ...inherited(platform), defaultRefundRail: null, allowLearnerRailChoice: null };
    const r = await kit.call("admin", "POST", "/api/admin/refund-grants", {
      scope: "mentor", subjectId: mentorId, ...body,
      reason: "credit rail probe: putting this partner's refund grant back as it was found",
    });
    const now = (await grants()).find((g) => g.scope === "mentor" && g.subjectId === mentorId);
    const same = r.ok && now && now.defaultRefundRail === body.defaultRefundRail &&
      now.allowLearnerRailChoice === body.allowLearnerRailChoice &&
      now.canInitiate === body.canInitiate && now.canSetPolicy === body.canSetPolicy;
    if (!same) drift.push(`${mentorId} (${r.status} ${r.code ?? ""})`);
    else if (!before) {
      console.log(`  note: ${mentorId} had no grant of their own; one now exists with no rail and the capability they inherited, which resolves exactly as no row did (gone on restart)`);
    }
  }
  return drift;
}

/** What the policy owes for a withdrawal right now, read without acting. */
async function owed(who, orderId) {
  const q = await kit.call(who, "POST", "/api/payments/refund-quote", { orderId, situation: "learner_withdrawal" });
  return q.ok ? q.data?.refundPaise ?? 0 : 0;
}

/** The request 264 must refuse: non-delivery on a class that is going ahead. */
async function refusedWhileItIsGoingAhead(who, orderId) {
  const before = await kit.room(who, orderId);
  const r = await act(who, orderId, "mentor_cancelled", "probe: claiming a cancellation that did not happen");
  check(
    "asked while the class is still going ahead, it is refused CONFLICT",
    !r.ok && r.code === "CONFLICT",
    `${r.status} ${r.code ?? "ok"} - a learner may not name a situation that is not true (264)`
  );
  const after = await kit.room(who, orderId);
  check("…and nothing was written", before !== null && after === before, `room ${before} -> ${after}`);
}

console.log(`\nRefund credit rail - ${BASE}\n`);

let exitCode = 0;
try {
  // ── Arrange: flags, two classes of our own, five seats ──────────────────
  await kit.setFlag("enablePayments", true);   // checkout, for the arrangement only
  await kit.setFlag("enableRefunds", true);
  await kit.setFlag("enableLearnerWithdrawalRefunds", true);
  await kit.setFlag("enableRefundPolicies", true);

  const W = await kit.createClass("credit rail, withdrawals");
  const N = await kit.createClass("credit rail, non-delivery");
  const seat = {};
  for (const [who, cls] of [["learner", W], ["learner2", W], ["newbie", W], ["rahul", N], ["learner4", N]]) {
    seat[who] = (await kit.buySeat(who, cls.sessionId)).orderId;
  }
  const partnerIds = [...new Set([await userIdOf(W.partner), await userIdOf(N.partner)])];
  for (const who of ["learner", "learner2", "newbie"]) {
    if ((await owed(who, seat[who])) <= 0) {
      throw new CannotRun("the default refund tier owes nothing for a withdrawal this far ahead, so the rail has nothing to carry");
    }
  }

  // ── 1. Rail OFF: a withdrawal is cash, exactly as before 159 ────────────
  await setRail(partnerIds, "credit", true);
  await kit.setFlag("enableStoreCreditRail", false);

  console.log("Rail OFF, the partner's default set to credit anyway:");
  {
    const r = await act("learner", seat.learner, "learner_withdrawal", "probe: withdrawing well before the class");
    check("the withdrawal is accepted", r.ok, `${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
    check("money is actually coming back", (r.data?.amountPaise ?? 0) > 0, `amountPaise = ${r.data?.amountPaise}`);
    check("it did NOT take the credit rail", r.data?.rail !== "credit", `rail = ${r.data?.rail ?? "cash (absent)"}`);
    check("the balance page is not even reachable", (await balancePaise("learner")) === null, "the rail is off");
  }

  // ── 2. Rail ON with a credit default ────────────────────────────────────
  await kit.setFlag("enableStoreCreditRail", true);

  console.log("\nRail ON, the partner's default credit:");
  {
    const before = (await balancePaise("learner2")) ?? 0;
    const r = await act("learner2", seat.learner2, "learner_withdrawal", "probe: withdrawing well before the class");

    check("the withdrawal is accepted", r.ok, `${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
    check("it settled as CREDIT", r.data?.rail === "credit", `rail = ${r.data?.rail ?? "cash"}`);
    check(
      "no gateway refund was issued",
      !r.data?.gatewayRefundId,
      `gatewayRefundId = ${JSON.stringify(r.data?.gatewayRefundId)} - the point of the rail is that Razorpay is never touched`
    );
    check("it is recorded as processed, not pending", r.data?.status === "processed", `status = ${r.data?.status}`);
    check(
      "the rail is attributed to the DEFAULT, not to the learner",
      r.data?.railChosenBy === "default",
      `railChosenBy = ${r.data?.railChosenBy} - "they chose this" and "we chose for them" are different facts in a dispute`
    );
    check("the balance went up", ((await balancePaise("learner2")) ?? 0) > before, `from ${before}`);
  }

  // ── 3. Non-delivery is cash whatever the default says ───────────────────
  console.log("\nNon-delivery, with the partner's default still credit:");
  console.log("  (first, the same request while the class is still going ahead)");
  await refusedWhileItIsGoingAhead("rahul", seat.rahul);
  await refusedWhileItIsGoingAhead("learner4", seat.learner4);

  const cancelled = await kit.cancelClass(N);
  check("its partner cancels the class through the sanctioned route", cancelled.ok,
    `${cancelled.status} ${cancelled.code ?? ""} - now it really did not happen`);
  {
    const before = (await balancePaise("rahul")) ?? 0;
    const r = await act("rahul", seat.rahul, "mentor_cancelled", "probe: the partner cancelled the class");

    check("the refund is accepted", r.ok, `${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
    check("…as non-delivery", r.data?.reasonCode === "non_delivery", `reasonCode = ${r.data?.reasonCode}`);
    check(
      "a class that did not happen is NOT settled as credit",
      r.data?.rail !== "credit",
      `rail = ${r.data?.rail ?? "cash"} - no partner or platform setting may turn this into a voucher`
    );
    check(
      "the balance did not move",
      ((await balancePaise("rahul")) ?? 0) === before,
      "money for a class that never happened goes back as money"
    );
  }

  // ── 4. Unless the learner asks for it themselves ────────────────────────
  await setRail(partnerIds, "cash", true);

  console.log("\nNon-delivery, but the learner asks for credit:");
  {
    const before = (await balancePaise("learner4")) ?? 0;
    const r = await act(
      "learner4", seat.learner4, "mentor_cancelled",
      "probe: it did not happen, but I would rather keep the balance", "credit"
    );

    check("the refund is accepted", r.ok, `${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
    check(
      "they get the credit they asked for",
      r.data?.rail === "credit",
      `rail = ${r.data?.rail ?? "cash"} - refusing somebody who WANTS credit is paternalism about their own money`
    );
    check(
      "and it is attributed to THEM",
      r.data?.railChosenBy === "learner",
      `railChosenBy = ${r.data?.railChosenBy}`
    );
    check("the balance went up", ((await balancePaise("learner4")) ?? 0) > before, `from ${before}`);
  }

  // ── 5. An explicit request for cash beats a credit default ──────────────
  await setRail(partnerIds, "credit", true);

  console.log("\nCredit default, but the learner asks for cash:");
  {
    const before = (await balancePaise("newbie")) ?? 0;
    const r = await act(
      "newbie", seat.newbie, "learner_withdrawal",
      "probe: I would rather have the money back", "cash"
    );

    check("the withdrawal is accepted", r.ok, `${r.status} ${r.code ?? ""} ${r.message ?? ""}`);
    check("it went to the gateway, not to credit", r.data?.rail !== "credit", `rail = ${r.data?.rail ?? "cash"}`);
    check("the balance did not move", ((await balancePaise("newbie")) ?? 0) === before, `stayed at ${before}`);
  }
} catch (e) {
  if (e instanceof CannotRun) {
    console.log(`\n  CANNOT RUN - ${e.message}`);
    exitCode = 2;
  } else {
    console.log(`\n  ERROR - ${e instanceof Error ? e.message : String(e)}`);
    exitCode = 1;
  }
} finally {
  console.log("\nPutting things back:");
  const railDrift = await restoreRails().catch((e) => [`(could not restore: ${e.message})`]);
  const flags = await kit.restoreFlags().catch((e) => ({ restored: [], drift: [`(could not restore: ${e.message})`] }));
  const left = await kit.cleanUp().catch((e) => [`(could not clean up: ${e.message})`]);
  check("every partner grant is back as found", railDrift.length === 0, railDrift.join(", ") || "");
  check("every flag is back as found", flags.drift.length === 0,
    flags.drift.length ? `DRIFTED: ${flags.drift.join(", ")}` : `restored ${flags.restored.join(", ")}`);
  check("no probe class is left in the catalogue", left.length === 0, left.join(", ") || "");
}

const bad = result.bad;
console.log(`\n${exitCode === 2 ? "could not run" : bad === 0 && exitCode === 0 ? "all checks passed" : `${bad} check(s) failed`}\n`);
process.exit(exitCode === 2 && bad === 0 ? 2 : bad === 0 && exitCode === 0 ? 0 : 1);
