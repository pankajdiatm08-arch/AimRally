#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  What did the missing gateway binding orphan? (the operational half of 182)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  182 FIXES TOMORROW'S PAYMENTS AND REPAIRS NONE OF YESTERDAY'S.
 *
 *     `attachGatewayOrder` was a direct `.update()` on a table with no UPDATE
 *     policy, so RLS dropped the write silently and `gateway_order_id` stayed
 *     NULL on every order the application created. A signed webhook binds by
 *     exactly that column, so any real capture landed in `payment_events`
 *     with `error = 'no matching order'` and changed nothing.
 *
 *     If this code has ever faced a real gateway, that is money taken with no
 *     internal record: no `paid_held`, no confirmed seat, no invoice, no
 *     notification, and a learner who paid and cannot see it.
 *
 *     Forward correctness cannot find any of that. Somebody has to go and
 *     look, which is what this does.
 *
 * ⚠️  IT READS AND REPORTS. IT REPAIRS NOTHING, ON PURPOSE.
 *
 *     Every candidate repair here moves money or grants access: marking an
 *     order `paid_held`, confirming a seat, issuing an invoice. Doing that
 *     from a script, in bulk, from inferred evidence, is how a reconciliation
 *     becomes a second incident. The output is a worklist for a human who can
 *     check each case against the aggregator's own dashboard — which is the
 *     authority here, not us.
 *
 * Usage:
 *   node scripts/reconcile-gateway-bindings.mjs            (against a dev server)
 *   node scripts/reconcile-gateway-bindings.mjs --json     (machine-readable)
 *
 * Needs an admin session, because every read below is deliberately
 * admin-only: unbound orders and gateway payloads are not learner-visible.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";
const AS_JSON = process.argv.includes("--json");

const signIn = async (as) => {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as }),
  });
  if (!r.ok) throw new Error(`mock-signin ${as}: ${r.status} — this needs a lower environment`);
  return (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
};
const api = async (cookie, path) => {
  const r = await fetch(`${B}${path}`, { headers: { cookie } });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, data: j?.data ?? null, error: j?.error ?? null };
};

const admin = await signIn("admin");

/**
 * The four questions, in the order an operator needs them answered.
 *
 * Deliberately phrased as questions rather than as "checks": each one can be
 * legitimately non-zero on a healthy database (an order created seconds ago
 * is briefly unbound), so the output is a worklist and not a pass/fail.
 */
const QUESTIONS = [
  {
    id: "unbound-orders",
    ask: "Orders with NO aggregator binding",
    why: "Unreachable by any webhook. Every one is a payment that cannot be recorded.",
    path: "/api/admin/reconciliation/unbound",
  },
  {
    id: "unmatched-captures",
    ask: "Signed capture events that matched no order",
    why: "Money moved at the aggregator and we filed it as an error. The most urgent list.",
    path: "/api/admin/reconciliation/unmatched-events",
  },
  {
    id: "stuck-orders",
    ask: "Orders still 'created' or 'attempted' beyond a day",
    why: "Either abandoned, or paid at the gateway and never bound. Only the aggregator can say which.",
    path: "/api/admin/reconciliation/stale-orders",
  },
  {
    id: "reserved-unpaid",
    ask: "Seats reserved against an unpaid order",
    why: "Inventory held with no payment. Nothing releases these — see the abandoned-reservation policy question.",
    path: "/api/admin/reconciliation/reserved-unpaid",
  },
];

const results = [];
for (const q of QUESTIONS) {
  const res = await api(admin, q.path);
  results.push({ ...q, status: res.status, rows: res.data?.rows ?? null, error: res.error });
}

if (AS_JSON) {
  console.log(JSON.stringify({ base: B, checkedAt: new Date().toISOString(), results }, null, 2));
} else {
  console.log(`\n  Gateway-binding reconciliation — ${B}`);
  console.log(`  ${new Date().toISOString()}\n`);
  for (const r of results) {
    const count = Array.isArray(r.rows) ? r.rows.length : null;
    const verdict = r.status !== 200
      ? `endpoint answered ${r.status}${r.error?.code ? ` (${r.error.code})` : ""}`
      : count === null ? "no rows field in the response"
      : count === 0 ? "none"
      : `${count} to review`;
    console.log(`  ${r.ask}`);
    console.log(`    ${verdict}`);
    console.log(`    why: ${r.why}`);
    if (count) {
      for (const row of r.rows.slice(0, 5)) {
        console.log(`      · ${JSON.stringify(row).slice(0, 150)}`);
      }
      if (count > 5) console.log(`      … and ${count - 5} more`);
    }
    console.log("");
  }

  const missing = results.filter((r) => r.status !== 200);
  if (missing.length) {
    console.log(`  ⚠  ${missing.length} of ${results.length} endpoints are not implemented yet.`);
    console.log(`     The view \`public.unbound_payment_orders\` (183) answers the first`);
    console.log(`     question directly from SQL in the meantime:\n`);
    console.log(`       select * from public.unbound_payment_orders order by created_at;\n`);
    console.log(`     And the second, which matters most:\n`);
    console.log(`       select id, external_event_id, event_type, amount_paise, created_at`);
    console.log(`         from public.payment_events`);
    console.log(`        where error = 'no matching order'`);
    console.log(`          and event_type in ('payment.captured','order.paid')`);
    console.log(`        order by created_at;\n`);
  }

  console.log(`  ⚠  THIS REPAIRS NOTHING. Each row is a case for a human to check`);
  console.log(`     against the aggregator's dashboard, which is the authority on`);
  console.log(`     whether money actually moved. Bulk-marking orders paid from`);
  console.log(`     inferred evidence would be a second incident.\n`);
}

// Always exit 0: a non-empty worklist is information, not a build failure, and
// this is meant to be run during an incident rather than in CI.
process.exit(0);
