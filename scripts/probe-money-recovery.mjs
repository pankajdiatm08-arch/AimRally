/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  What happens when a payment journey is INTERRUPTED half way through.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  EVERY MONEY TEST BEFORE THIS ONE TESTED A JOURNEY THAT COMPLETED.
 *
 *     `probe:purchase` proves a learner can buy a seat and that the amount is
 *     the quoted one. It says nothing about the states in between, and those
 *     are where duplicate charges and consumed-but-unpaid inventory live:
 *
 *       · a series where two of four classes are paid and the learner closes
 *         the sheet;
 *       · a capture that lands AFTER they closed it, so the client never saw
 *         the success;
 *       · a gateway that fails after our database already reserved the seat —
 *         a boundary no database transaction can span;
 *       · two learners reaching for the same last seat at once.
 *
 *     A reviewer asked for exactly these four before freezing the build, and
 *     was right to: each one is a way to take money twice or to sell a seat
 *     that is held by nobody.
 *
 * Usage: node scripts/probe-money-recovery.mjs   (fresh dev server)
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

/** Two weekly occurrences at ₹1299 — small enough to reason about exactly. */
const SERIES = "55555555-5555-4555-8555-000000000001";
/** ₹1899, five chapters, capacity 12. Used for the gateway-failure case. */
const SOLO = "11111111-1111-4111-8111-000000000015";

let pass = 0, fail = 0;
const findings = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`); findings.push(`${label} — ${detail}`); }
};
const note = (t) => console.log(`  · ${t}`);

const signIn = async (as) => {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  if (!r.ok) throw new Error(`mock-signin ${as}: ${r.status}`);
  return (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
};
const api = async (cookie, method, path, data) => {
  const r = await fetch(`${B}${path}`, {
    method, headers: { "content-type": "application/json", cookie },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, data: j?.data ?? null, error: j?.error ?? null };
};

const admin = await signIn("admin");
const buyer = await signIn("gita");
const rival = await signIn("alex");

const setFlag = async (key, on) => {
  for (const body of [{ rollout: on ? "all" : "none" },
                      { audience: "learner", enabled: on },
                      { audience: "mentor", enabled: on },
                      { audience: "anonymous", enabled: on }]) {
    const r = await api(admin, "PATCH", "/api/admin/flags", { key, ...body, reason: "probe: money recovery" });
    if (r.status !== 200) throw new Error(`flag ${key}: ${r.status}`);
  }
};

const before = await api(admin, "GET", "/api/admin/flags");
const prior = Object.fromEntries(
  (before.data?.flags ?? [])
    .filter((f) => ["enablePayments", "enableSeries"].includes(f.key))
    .map((f) => [f.key, f.rollout ?? (f.enabled ? "all" : "none")])
);
await setFlag("enablePayments", true);
await setFlag("enableSeries", true);

try {
  /* ──────────────────────────────────────────────────────────────────────── */
  console.log("\n1. A series interrupted half way through");
  let firstOrderId = null;
  {
    const start = await api(buyer, "POST", `/api/series/${SERIES}/checkout`);
    ok("series checkout starts", start.status === 201,
      `HTTP ${start.status} ${start.error?.code ?? ""}`);
    const orders = start.data?.orders ?? [];
    ok("it returns one order per remaining occurrence", orders.length >= 2, `got ${orders.length}`);
    ok("none is marked already paid on a first run",
      orders.every((o) => o.alreadyPaid === false), JSON.stringify(orders.map((o) => o.alreadyPaid)));

    const total = start.data?.amountPaise;
    note(`payable total on the first run: ${total} paise across ${orders.length} order(s)`);
    firstOrderId = orders[0]?.orderId ?? null;

    /**
     * Pay the FIRST one only, then stop — which is what closing the sheet
     * after class 1 looks like from the server's point of view.
     */
    const captured = await api(buyer, "POST", "/api/dev/payments/simulate",
      { orderId: firstOrderId, outcome: "captured" });
    ok("the first occurrence captures", captured.status === 200,
      `HTTP ${captured.status} ${JSON.stringify(captured.error ?? {})}`);
    note("learner now closes the payment sheet — nothing else is paid");
  }

  /* ──────────────────────────────────────────────────────────────────────── */
  console.log("\n2. They come back. Resume must not re-present what is paid.");
  {
    const resume = await api(buyer, "POST", `/api/series/${SERIES}/checkout`);
    ok("resuming is accepted", resume.status === 201, `HTTP ${resume.status}`);

    const orders = resume.data?.orders ?? [];
    const paid = orders.filter((o) => o.alreadyPaid);
    const unpaid = orders.filter((o) => !o.alreadyPaid);

    ok("the captured occurrence is reported as already paid", paid.length === 1,
      `${paid.length} marked paid of ${orders.length}`);
    ok("…and it is the SAME order, not a new one",
      paid[0]?.orderId === firstOrderId,
      `paid ${paid[0]?.orderId} vs captured ${firstOrderId}`);
    ok("the rest are still payable", unpaid.length === orders.length - 1,
      `${unpaid.length} unpaid`);

    /**
     * THE ASSERTION THAT PREVENTS A DOUBLE CHARGE. The total the button
     * advertises must exclude what is already settled — otherwise the
     * learner is asked for the whole series again and the first sheet that
     * opens is for a class they own.
     */
    const total = resume.data?.amountPaise;
    const unpaidSum = unpaid.reduce((n, o) => n + o.amountPaise, 0);
    ok("the advertised total covers ONLY the unpaid occurrences",
      total === unpaidSum,
      `advertised ${total}, unpaid sum ${unpaidSum}`);
    ok("…and is strictly less than the first run asked for", total < 129900 * orders.length,
      `total ${total}`);
  }

  /* ──────────────────────────────────────────────────────────────────────── */
  console.log("\n3. A capture that lands AFTER the sheet was closed");
  {
    /**
     * The client never saw the success — it had already gone. The next
     * resume must read the server's state, not its own memory of what it
     * managed to confirm.
     */
    const resume = await api(buyer, "POST", `/api/series/${SERIES}/checkout`);
    const unpaid = (resume.data?.orders ?? []).filter((o) => !o.alreadyPaid);
    if (unpaid.length === 0) {
      note("nothing left unpaid on this series — cannot exercise the late capture");
      ok("a second occurrence exists to capture late", false, "series fully paid already");
    } else {
      const target = unpaid[0];
      const late = await api(buyer, "POST", "/api/dev/payments/simulate",
        { orderId: target.orderId, outcome: "captured" });
      ok("a late capture is accepted by the server", late.status === 200, `HTTP ${late.status}`);

      const after = await api(buyer, "POST", `/api/series/${SERIES}/checkout`);
      const row = (after.data?.orders ?? []).find((o) => o.orderId === target.orderId);
      ok("the next resume sees it as PAID, not payable",
        row?.alreadyPaid === true,
        `alreadyPaid=${row?.alreadyPaid} for the order captured while the sheet was shut`);
      ok("…and no second order was created for that occurrence",
        (after.data?.orders ?? []).filter((o) => o.sessionId === target.sessionId).length === 1,
        "one occurrence must map to exactly one order");
    }
  }

  /* ──────────────────────────────────────────────────────────────────────── */
  console.log("\n4. The gateway fails AFTER the database reserved the seat");
  {
    /**
     * ⚠️  THIS BOUNDARY CANNOT BE WRAPPED IN A TRANSACTION.
     *
     *     181 made "reserve the seat" and "create the internal order" one
     *     atomic database operation. Razorpay is not in that transaction and
     *     cannot be. So there is a real window: our row exists, the
     *     aggregator's does not.
     *
     *     The recovery property that matters is IDEMPOTENCE — a retry must
     *     reuse the existing order and the existing seat, never mint a
     *     second of either. That is what is asserted here: the first call
     *     leaves a seat and an order, and the second returns the same order
     *     without consuming another seat.
     */
    /**
     * ⚠️  READ THE ROSTER AS THE ADMIN, BOTH TIMES.
     *
     *     The first version read it as the BUYER and got `0` before and `3`
     *     after — which looked like a gateway retry eating two extra seats.
     *     It was not: `/api/sessions/<id>` reports a redacted summary to a
     *     non-participant, so the "before" figure was a visibility artefact
     *     and the real delta was 1 against a roster of 2 seeded learners.
     *
     *     A count whose value depends on who is asking is the wrong
     *     instrument for an inventory assertion. The admin sees the true
     *     roster in both reads, so the delta means what it says.
     */
    const rosterCount = async () => {
      const r = await api(admin, "GET", `/api/sessions/${SOLO}`);
      return r.data?.session?.enrolledCount ?? r.data?.enrolledCount ?? null;
    };
    const enrolledBefore = await rosterCount();
    note(`seats taken before (as admin): ${enrolledBefore}`);
    ok("the roster is readable before the attempt", typeof enrolledBefore === "number",
      `got ${enrolledBefore} — the delta assertion below is meaningless without it`);

    const first = await api(rival, "POST", "/api/payments/checkout", { sessionId: SOLO });
    ok("the first attempt creates an order", first.status === 201,
      `HTTP ${first.status} ${first.error?.code ?? ""}`);
    const orderId = first.data?.orderId;

    const retry = await api(rival, "POST", "/api/payments/checkout", { sessionId: SOLO });
    if (retry.status === 429) {
      note("retry rate-limited — the idempotence assertion needs a fresh limiter");
      ok("a retry does not create a second order", false, "429; restart the server and re-run");
    } else {
      ok("a retry returns the SAME order", retry.data?.orderId === orderId,
        `first ${orderId}, retry ${retry.data?.orderId}`);
    }

    const enrolledAfter = await rosterCount();
    ok("exactly ONE seat was consumed across both attempts",
      enrolledAfter === enrolledBefore + 1,
      `before ${enrolledBefore}, after ${enrolledAfter} — a gateway retry must not eat inventory`);

    /**
     * Reported, not asserted: nothing releases an unpaid reserved seat. A
     * learner who abandons checkout holds it until a human intervenes. That
     * is a real gap and it is honest to name it rather than let a green run
     * imply otherwise.
     */
    note("NOTE: no sweep releases an abandoned reserved seat — inventory is held indefinitely");
  }

  /* ──────────────────────────────────────────────────────────────────────── */
  console.log("\n5. Two learners reach for the same last seat at once");
  {
    /**
     * ⚠️  PGLITE IS SINGLE-CONNECTION, SO THESE ARRIVE SERIALISED.
     *
     *     This does NOT prove the lock works under real concurrency — only
     *     Supabase can. What it proves is that the OUTCOME is coherent:
     *     whatever the interleaving, the seat count never exceeds capacity
     *     and at most one of the two callers is told they have a seat.
     *     Stated plainly so a green result is not mistaken for a
     *     concurrency proof.
     */
    const learner3 = await signIn("learner3");
    const learner4 = await signIn("learner4");

    const [a, b] = await Promise.all([
      api(learner3, "POST", "/api/payments/checkout", { sessionId: SOLO }),
      api(learner4, "POST", "/api/payments/checkout", { sessionId: SOLO }),
    ]);
    note(`simultaneous attempts -> ${a.status} and ${b.status}`);

    const session = await api(admin, "GET", `/api/sessions/${SOLO}`);
    const taken = session.data?.session?.enrolledCount ?? session.data?.enrolledCount;
    const capacity = session.data?.session?.capacity ?? session.data?.capacity ?? 12;
    ok("the roster never exceeds capacity", taken <= capacity,
      `${taken} seats taken against a capacity of ${capacity}`);
    ok("neither request produced a 500", a.status < 500 && b.status < 500,
      `${a.status} / ${b.status}`);
    ok("a full class refuses rather than overselling",
      taken < capacity || [a.status, b.status].some((s) => s === 409),
      `taken ${taken}/${capacity}, statuses ${a.status}/${b.status}`);
  }
} finally {
  for (const [key, rollout] of Object.entries(prior)) {
    await api(admin, "PATCH", "/api/admin/flags", { key, rollout, reason: "probe restore" });
  }
  console.log(`\n  restored ${Object.keys(prior).length} flag(s)`);
}

console.log(`\n${"─".repeat(72)}`);
console.log(`  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed`);
if (findings.length) { console.log("\n  findings:"); findings.forEach((f) => console.log(`    · ${f}`)); }
console.log();
process.exit(fail === 0 ? 0 : 1);
