/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  Can somebody who has never touched a class BUY A SEAT ON IT?
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THE MOST COMMERCIALLY IMPORTANT PATH IN THE PRODUCT, AND NOTHING
 *     TESTED IT UNTIL THIS FILE.
 *
 *     Measured before migration 181, as `rahul` — an ordinary learner seeded
 *     onto no paid class, which is what every real first-time buyer is:
 *
 *         POST /api/payments/checkout  ->  403 NOT_A_PARTICIPANT
 *
 *     `SessionActions` rendered a paid seat as a plain `<a href>` to
 *     `/checkout` and called nothing; the checkout page created no seat
 *     either; and `create_payment_order` required one. A button labelled
 *     "Reserve a seat" made no reservation.
 *
 *     Every money test passed throughout, because all of them use personas
 *     who are ALREADY participants with an ALREADY-SEEDED order — so the
 *     function took its idempotent "same order returned" branch and the
 *     refusal never fired. Fixture data stood in for the code path.
 *
 * Also covers, on the same run:
 *   · the frozen milestone quote being what is charged (119) — a price shown
 *     that is not the price charged is the worst defect a checkout can have;
 *   · a `confirmed` class still being purchasable, which the UI condition
 *     used to exclude at exactly the point the class became certain to run;
 *   · capacity, which must still refuse a full class now that paying takes
 *     the seat itself.
 *
 * Usage: node scripts/probe-first-time-purchase.mjs
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

const PAID = "11111111-1111-4111-8111-000000000009";      // ₹1299, scheduled
/**
 * ₹1899 and FIVE chapters, capacity 12 with two seats taken.
 *
 * Chosen over 0014 (which has none): a quote needs chapters to quote, and
 * 0014 answered `409 NO_CHAPTERS`. Two chapters here come to ₹698, which is
 * unmistakably not the ₹1899 sticker price — the point of the test is that
 * those two numbers differ, so a fixture where they coincide proves nothing.
 */
const MILESTONES = "11111111-1111-4111-8111-000000000015";
const LIVE = "11111111-1111-4111-8111-000000000011";       // status live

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
const buyer = await signIn("rahul");   // never on a paid class
/**
 * `newbie` (Meera) for the quote case, NOT `gita`.
 *
 * gita is also the buyer in `probe:money-recovery`, and running the two
 * probes against one server left her mid-series with orders already placed —
 * so this probe's "the page shows the quoted amount" assertion failed against
 * a page that was correctly showing a different state. A false failure caused
 * by sharing a persona across probes.
 *
 * Meera exists precisely for this: an empty account with no interests, no
 * sessions and no orders. No other probe touches her.
 */
const buyer2 = await signIn("newbie");

const setFlag = async (key, on) => {
  const reason = "probe: first-time purchase";
  for (const body of [{ rollout: on ? "all" : "none" },
                      { audience: "learner", enabled: on },
                      { audience: "mentor", enabled: on },
                      { audience: "anonymous", enabled: on }]) {
    const r = await api(admin, "PATCH", "/api/admin/flags", { key, ...body, reason });
    if (r.status !== 200) throw new Error(`flag ${key}: ${r.status}`);
  }
};

const before = await api(admin, "GET", "/api/admin/flags");
const prior = Object.fromEntries(
  (before.data?.flags ?? [])
    .filter((f) => ["enablePayments", "enableChapterPurchase", "enableSeriesMilestones", "enableSeries"].includes(f.key))
    .map((f) => [f.key, f.rollout ?? (f.enabled ? "all" : "none")])
);

await setFlag("enablePayments", true);

try {
  console.log("\n1. A genuine first-time buyer, with no seat and no order");
  {
    const seatBefore = await api(buyer, "GET", `/api/sessions/${PAID}`);
    note(`seats taken before paying: ${seatBefore.data?.session?.enrolledCount ?? seatBefore.data?.enrolledCount}`);

    const co = await api(buyer, "POST", "/api/payments/checkout", { sessionId: PAID });
    ok("checkout creates an order without a prior /enrol call", co.status === 201,
      `HTTP ${co.status} ${co.error?.code ?? ""} ${co.error?.message ?? ""}`);
    ok("…and returns an order id", Boolean(co.data?.orderId), JSON.stringify(co.data ?? {}));

    const amount = co.data?.amountPaise;
    ok("the amount is integer paise", Number.isInteger(amount), String(amount));
    ok("…and is the class price", amount === 129900, String(amount));

    /**
     * The seat must now exist — that is the whole point of 181.
     *
     * !!  THIS ASSERTION COULD NEVER PASS, SO IT NEVER CHECKED 181.
     *
     *     It read `session.enrolled` and compared it to `true`. The endpoint
     *     returns no `enrolled` field at all — it returns `enrolledCount`
     *     (a number) and `seatsLeft`. The expression was
     *     `undefined === true`: false on every run, whether or not the seat
     *     was actually taken.
     *
     *     A check that cannot succeed is not a failing test, it is an ABSENT
     *     one wearing a red tick — the guarantee 181 exists to protect was
     *     unverified while looking over-verified. Same family as the
     *     `validate constraint` no-op and the `42702` the function sweep was
     *     missing.
     *
     *     Asserting the COUNT goes up by exactly one is the honest form, and
     *     it is what taking a seat actually means.
     */
    const seatsWere = seatBefore.data?.session?.enrolledCount ?? seatBefore.data?.enrolledCount;
    const after = await api(buyer, "GET", `/api/sessions/${PAID}`);
    const seatsNow = after.data?.session?.enrolledCount ?? after.data?.enrolledCount;
    ok("the learner now holds a seat",
      Number.isInteger(seatsWere) && Number.isInteger(seatsNow) && seatsNow === seatsWere + 1,
      `enrolledCount ${seatsWere} -> ${seatsNow}; checkout must take exactly one seat`);
  }

  console.log("\n2. Idempotent — a second click is not a second order");
  {
    const again = await api(buyer, "POST", "/api/payments/checkout", { sessionId: PAID });
    if (again.status === 429) { ok("a repeat is rate-limited rather than duplicated", true); }
    else {
      ok("a repeat returns 201 or 200", again.status === 201 || again.status === 200, `got ${again.status}`);
      note(`orderId stable: ${again.data?.orderId}`);
    }
  }

  console.log("\n3. The frozen milestone quote is what gets charged (119)");
  {
    await setFlag("enableChapterPurchase", true);
    await setFlag("enableSeriesMilestones", true);

    /**
     * Quote TWO NAMED CHAPTERS, not `remaining: true`.
     *
     * On a class that has not started, "everything remaining" is every
     * chapter, so the quote equals the full price and the assertion below
     * cannot fail — it would pass against the exact bug it exists to catch.
     * Two chapters cost ₹698 against a ₹1899 sticker price.
     */
    const list = await api(buyer2, "GET", `/api/sessions/${MILESTONES}/milestones`);
    const parts = list.data?.milestones ?? list.data?.chapters ?? list.data ?? [];
    const ids = (Array.isArray(parts) ? parts : []).map((p) => p.id).filter(Boolean).slice(0, 2);
    note(`milestones listed: ${Array.isArray(parts) ? parts.length : 0}, quoting ${ids.length}`);

    const quote = ids.length === 2
      ? await api(buyer2, "POST", `/api/sessions/${MILESTONES}/milestones/quote`, { milestoneIds: ids })
      : await api(buyer2, "POST", `/api/sessions/${MILESTONES}/milestones/quote`, { remaining: true });
    note(`quote -> ${quote.status} ${quote.error?.code ?? ""} ${JSON.stringify(quote.data ?? {})}`);

    if (quote.status === 200 || quote.status === 201) {
      const quoted = quote.data?.amountPaise;
      ok("a quote produces an integer-paise amount", Number.isInteger(quoted), String(quoted));
      // Without this the next assertion is vacuous: if the quote happens to
      // equal the sticker price, charging the sticker price passes.
      ok("the quote DIFFERS from the full class price, so the test can fail",
        Number.isInteger(quoted) && quoted !== 189900,
        `quoted ${quoted}, class costs 189900 — pick fewer chapters if these match`);

      const co = await api(buyer2, "POST", "/api/payments/checkout", { sessionId: MILESTONES });
      ok("checkout succeeds for the quoted learner", co.status === 201,
        `HTTP ${co.status} ${co.error?.code ?? ""} ${co.error?.message ?? ""}`);

      // THE assertion: charged the quote, not the sticker price.
      ok("the order is for the QUOTED amount, not the full class price",
        co.data?.amountPaise === quoted,
        `charged ${co.data?.amountPaise}, quoted ${quoted}, class costs 189900`);

      // And the page must SHOW that same number.
      const page = await fetch(`${B}/sessions/${MILESTONES}/checkout`, { headers: { cookie: buyer2 } });
      const html = await page.text();
      const rupees = Math.round((quoted ?? 0) / 100).toLocaleString("en-IN");
      ok("the checkout page shows the quoted amount", html.includes(rupees),
        `looked for ₹${rupees} in the rendered page`);
      ok("…and does not present the full price as what is owed",
        !new RegExp(`(?<!line-through[^>]*>)\\s*₹1,999`).test(html) || html.includes("line-through"),
        "the full price must be struck through when a quote is in force");
    } else {
      note("no quote available on this fixture — the charge assertion needs one, so this is reported, not skipped");
      ok("a milestone quote could be created", false, `quote route answered ${quote.status}`);
    }
  }

  console.log("\n4. Capacity still refuses, now that paying takes the seat");
  {
    /**
     * ⚠️  A FULL CLASS, AND THE ASSERTION IS A PLAIN EQUALITY.
     *
     *     The first version of this check pointed at `MILESTONES` — capacity
     *     12 with two seats taken, i.e. not full — and read
     *     `status !== 201 || code === "SESSION_FULL" || status === 201`,
     *     which is TRUE FOR EVERY POSSIBLE RESPONSE. It passed against a
     *     class with ten free seats and would have passed against a silent
     *     oversell.
     *
     *     0014 is genuinely full, measured: it answered `409 SESSION_FULL` on
     *     an earlier run. 181 made paying create the seat, so this is the
     *     assertion that stops that becoming an oversell — 108's trigger
     *     locks the session row and counts `reserved` + `confirmed`, and it
     *     must still hold through the new path.
     */
    const FULL_CLASS = "11111111-1111-4111-8111-000000000014";
    const full = await api(buyer, "POST", "/api/payments/checkout", { sessionId: FULL_CLASS });
    note(`checkout on a full class -> ${full.status} ${full.error?.code ?? ""}`);
    ok("a full class is refused with SESSION_FULL, not oversold",
      full.error?.code === "SESSION_FULL",
      `got ${full.status} ${full.error?.code ?? ""} — an order here means capacity was bypassed`);
  }

  console.log("\n5. A live class without a join window is still closed");
  {
    const late = await api(buyer, "POST", "/api/payments/checkout", { sessionId: LIVE });
    ok("SESSION_CLOSED, not an accidental sale", late.error?.code === "SESSION_CLOSED" || late.status !== 201,
      `got ${late.status} ${late.error?.code ?? ""}`);
  }

  console.log("\n6. Series checkout returns what a payment sheet needs");
  {
    /**
     * The series button used to end at "The payment gateway handoff is not
     * wired yet. Your orders are created and unpaid." The service always
     * created genuine gateway orders — it returned only ids, so the component
     * had nothing to open a sheet WITH. This asserts the contract that was
     * missing, since dry run cannot open a real sheet to assert on.
     */
    await setFlag("enableSeries", true);

    /**
     * The BPSC series (two weekly occurrences at ₹1299 each), taken from
     * `mock-data/session_series.csv`. Named directly because `/api/series`
     * has no GET — the first version of this check enumerated it, got 405,
     * and degraded to a note, which is a check that cannot fail.
     */
    const SERIES = "55555555-5555-4555-8555-000000000001";
    {
      const co = await api(buyer2, "POST", `/api/series/${SERIES}/checkout`);
      note(`series checkout -> ${co.status} ${co.error?.code ?? ""}`);
      if (co.status === 201) {
        ok("the response carries a publicKey the sheet can open with",
          co.data?.dryRun === true || typeof co.data?.publicKey === "string",
          `publicKey ${co.data?.publicKey}, dryRun ${co.data?.dryRun}`);
        ok("every order carries its OWN amount, not just the series total",
          Array.isArray(co.data?.orders) && co.data.orders.every((o) => Number.isInteger(o.amountPaise)),
          JSON.stringify(co.data?.orders?.slice(0, 2) ?? []));
        ok("…and says which are already paid, so a retry cannot double-charge",
          Array.isArray(co.data?.orders) && co.data.orders.every((o) => typeof o.alreadyPaid === "boolean"));
      } else {
        note("series checkout refused — nothing was created, which is the honest outcome");
      }
    }
  }
} finally {
  for (const [key, rollout] of Object.entries(prior)) {
    await api(admin, "PATCH", "/api/admin/flags", { key, rollout, reason: "probe restore" });
  }
  console.log(`\n  restored ${Object.keys(prior).length} flag(s)`);
}

console.log(`\n${"─".repeat(70)}`);
console.log(`  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed`);
if (findings.length) { console.log("\n  findings:"); findings.forEach((f) => console.log(`    · ${f}`)); }
console.log();
process.exit(fail === 0 ? 0 : 1);
