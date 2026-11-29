#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  RAZORPAY ROUTE — CAN WE ACTUALLY CREATE A LINKED ACCOUNT?
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Route is how this product keeps its regulatory promise: the aggregator
 *  holds and splits the money, and it never lands in our bank account
 *  (CLAUDE.md rule 10). A payout is a TRANSFER to a partner's LINKED
 *  ACCOUNT, so no linked account means no payout — the entire partner side
 *  of the product is unproven until one can be created.
 *
 *  A previous attempt got a bare `400` and stopped there. `400` from
 *  Razorpay is never bare: the body names the field. This asks properly and
 *  prints what comes back, so the answer is "here is the field they want"
 *  rather than "it does not work".
 *
 *  ⚠️  IT CREATES NOTHING BY DEFAULT. Route accounts on a test key are real
 *      objects that persist, so the default is a DRY probe: it checks
 *      whether the endpoint is reachable and whether the key is entitled,
 *      and only attempts a creation with `--create`.
 *
 *  Usage: node scripts/probe-razorpay-route.mjs [--create]
 */
import { readFileSync } from "node:fs";

const env = readFileSync(".env.local", "utf8");
const envOf = (k) => {
  const m = env.match(new RegExp(`^${k}=(.*)$`, "m"));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
};
const KEY_ID = process.env.RAZORPAY_KEY_ID ?? envOf("RAZORPAY_KEY_ID");
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET ?? envOf("RAZORPAY_KEY_SECRET");
if (!KEY_ID || !KEY_SECRET) { console.error("\n  Razorpay keys not found in .env.local\n"); process.exit(1); }

const CREATE = process.argv.includes("--create");
const auth = "Basic " + Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString("base64");

async function rz(path, init = {}) {
  const res = await fetch(`https://api.razorpay.com${path}`, {
    ...init,
    headers: { Authorization: auth, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, ok: res.ok, body };
}

const show = (label, r) => {
  console.log(`\n  ${label}`);
  console.log(`    HTTP ${r.status}`);
  const b = typeof r.body === "string" ? r.body.slice(0, 300) : JSON.stringify(r.body, null, 2);
  console.log(`    ${String(b).split("\n").join("\n    ").slice(0, 900)}`);
};

console.log(`\n  RAZORPAY ROUTE PROBE — key ${KEY_ID}\n`);

// ── 1. Is the account entitled to Route at all? ───────────────────────────
// Listing is read-only and is the cheapest way to tell "not enabled" from
// "your payload was wrong" — two very different problems that both show up
// as 400 on a create.
show("GET /v2/accounts  (is Route enabled on this key?)", await rz("/v2/accounts?count=1"));

// The v1 surface still exists and reports a different error for the same
// entitlement problem, which helps disambiguate.
show("GET /v1/transfers (is the transfer surface reachable?)", await rz("/v1/transfers?count=1"));

if (!CREATE) {
  console.log(`
  Nothing was created. Re-run with --create to attempt a linked account.

  Reading the result:
    · 400 with "The api key/secret provided is invalid"  -> wrong key
    · 400/403 mentioning "not activated" / "not enabled" -> Route is not
      enabled on the Razorpay account. This is a DASHBOARD setting and no
      payload will fix it: Razorpay must switch Route on for the account,
      which for a live account needs the business to be activated first.
    · 200 with an items array                            -> Route is on and
      the earlier 400 was the PAYLOAD, not the entitlement.
`);
  process.exit(0);
}

// ── 2. Attempt a creation, with the full documented payload ───────────────
/*
 * The minimum Razorpay documents for a Route linked account. The earlier
 * attempt almost certainly omitted `legal_business_name`, `business_type`,
 * `profile.category` or the address block — each is required and each is
 * reported one at a time, so a partial payload yields a 400 per missing
 * field rather than a list.
 */
const stamp = Date.now();
const payload = {
  email: `partner.probe.${stamp}@example.invalid`,
  phone: "9000090000",
  type: "route",
  reference_id: `probe_${stamp}`,
  legal_business_name: "Probe Tutoring Services",
  business_type: "individual",
  contact_name: "Probe Partner",
  profile: {
    category: "education",
    subcategory: "coaching",
    addresses: {
      registered: {
        street1: "12 Probe Lane",
        street2: "Boring Road",
        city: "Patna",
        state: "Bihar",
        postal_code: "800001",
        country: "IN",
      },
    },
  },
  legal_info: { pan: "AAACL1234C" },
};

show("POST /v2/accounts (create a linked account)", await rz("/v2/accounts", {
  method: "POST", body: JSON.stringify(payload),
}));

console.log(`
  If this returned 400, the body above names the field. Fix it in the
  payload and re-run — that is the loop this probe exists to make cheap.
`);
