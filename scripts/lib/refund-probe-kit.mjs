/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ARRANGEMENT THE REFUND PROBES SHARE — REAL POSTGRES, DISPOSABLE
 *  CLASSES, AND EVERYTHING PUT BACK
 * ═══════════════════════════════════════════════════════════════════════
 *  Migration 264 made a learner's refund follow WHAT HAPPENED: non-delivery
 *  only for a class that really did not happen, the amount the policy's,
 *  and `POST /api/payments/refund` (the staff door) FORBIDDEN to the
 *  order's own learner. Four probes failed the day it landed, because each
 *  of them asked, as a learner, for `mentor_cancelled` / `mentor_no_show`
 *  on a class that was going ahead — i.e. they exercised the hole 264
 *  closed. This is what they now use to arrange the truth instead:
 *
 *    1. a class of their OWN, created through `POST /api/sessions` as a
 *       verified partner, so cancelling it touches nobody's fixture;
 *    2. a seat in it bought through the real checkout and captured through
 *       the local aggregator (`/api/dev/payments/simulate` signs a webhook
 *       server-side and hands it to the SAME `handleWebhook` the gateway
 *       route uses), so the order is `paid_held` the way a real one is;
 *    3. the class cancelled through the sanctioned route
 *       (`POST /api/sessions/:id/cancel`, as its partner) when a probe needs
 *       a class that did not happen;
 *    4. every class cancelled again at the end, so nothing is left in the
 *       catalogue for another probe or a screenshot to pick up.
 *
 *  ⚠️  PGLITE ONLY. NOT THE CSV MOCK, NOT A REAL PROJECT.
 *
 *      These probes write refunds, seats, orders and classes. On
 *      `DB_DRIVER=mock` those writes are persisted into `mock-data/*.csv` —
 *      the demo dataset every later run and screenshot starts from (see the
 *      note at the top of `scripts/probe-input-validation.mjs`: a probe once
 *      cancelled a demo class there for real). On PGlite they live in the
 *      server's memory and a restart restores the seed. On Supabase they
 *      would be somebody's real rows. So `requirePglite` refuses anything
 *      but `pglite`, read from `/api/health`, before a single write.
 *
 *  ⚠️  DRY-RUN PAYMENTS ONLY. `buySeat` refuses a checkout that comes back
 *      with `dryRun: false`: these probes must never open a live gateway
 *      order, even locally.
 *
 *  ⚠️  WHAT IS NOT PUT BACK, SAID RATHER THAN HIDDEN.
 *      · The disposable classes stay in the database as CANCELLED rows, and
 *        each cancellation is recorded against the partner who ran it
 *        (`session_schedule_changes`, `audit_log`). The classes are created
 *        with a floor no probe reaches, so none is ever `confirmed` and no
 *        cancellation raises an abandonment flag.
 *      · The orders, refunds and credit they create stay too. They belong
 *        to the probe's own classes, so no fixture order is touched.
 *      All of it lives in PGlite's memory and is gone on restart.
 *
 *  ⚠️  LIMITS. A partner may create 10 classes a day (`sessionCreate`) and
 *      hold only a few in flight (`concurrent_limit`); a learner may open 10
 *      checkouts an hour (`checkout`). The kit rotates over three partners
 *      with headroom (see PARTNERS) and cancels its classes at the end, which
 *      frees their slots; when every partner is spent it reports CANNOT RUN
 *      (exit 2) rather than a failure of the product. A run that crashed
 *      before its clean-up leaves its classes in flight until a restart.
 */
import { flagSwitch } from "./flag-switch.mjs";

/** Not a product failure: the arrangement could not be made. Exit 2. */
export class CannotRun extends Error {}

/**
 * Partners who can actually publish another class, in a track they may
 * publish in (260 → `assert_can_publish_in`).
 *
 * ⚠️  CHOSEN BY HEADROOM, NOT BY FAME. A partner may hold only
 *     `concurrent_limit` classes in flight (030: 2, plus one per two clean
 *     deliveries, at most 10). Anita runs nine seeded classes against a
 *     limit of 2, so she can never publish another on the seed and would
 *     only ever answer TOO_MANY_ACTIVE_SESSIONS; Neha is at her limit too.
 *     Gita and Alex hold no seeded class and a limit of 3; Sanjay has one
 *     free slot. `general` is the open track any active partner may publish
 *     in, which is why it is used for the first two.
 */
const PARTNERS = [
  ["gita", "general"],    // verified partner, no class in flight, limit 3
  ["alex", "general"],    // verified partner, no class in flight, limit 3
  ["mentor3", "bpsc"],    // Sanjay — verified BPSC, one class in flight, limit 2
];

const AUDIENCES = [
  ["learner", "learnerEnabled"],
  ["mentor", "mentorEnabled"],
  ["anonymous", "anonymousEnabled"],
];

/** Refuse anything but PGlite, before a single write. */
export async function requirePglite(base, probeName) {
  const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(120_000) })
    .then((r) => r.json()).catch(() => null);
  const driver = health?.data?.driver ?? null;
  if (driver !== "pglite") {
    console.error(
      `\n  refused: ${probeName} really writes orders, refunds, seats and classes. ` +
      `The driver at ${base} is ${JSON.stringify(driver)}.\n` +
      `  Run it against DB_DRIVER=pglite (npm run dev:pglite), whose writes vanish on restart. ` +
      `The CSV mock would persist them into mock-data/, and a real project would hold them for good.\n`
    );
    process.exit(2);
  }
}

export function refundProbeKit(base, label) {
  const jar = new Map();

  async function cookieFor(who) {
    if (jar.has(who)) return jar.get(who);
    const r = await fetch(`${base}/api/dev/mock-signin`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ as: who }),
    });
    if (!r.ok) throw new CannotRun(`persona sign-in as ${who} answered ${r.status}`);
    // The PAIR mock_uid + mock_boot: one without the other 401s next request.
    const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
    jar.set(who, c);
    return c;
  }

  /** `who` null = signed out. Never throws on an HTTP refusal; returns it. */
  async function call(who, method, path, body) {
    const cookie = who ? await cookieFor(who) : "";
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    let j = null;
    try { j = await res.json(); } catch { /* HTML or empty */ }
    return {
      status: res.status, ok: j?.ok === true,
      code: j?.error?.code ?? null, message: j?.error?.message ?? null,
      data: j?.data ?? null,
    };
  }

  async function pageHtml(who, path) {
    const cookie = who ? await cookieFor(who) : "";
    const res = await fetch(`${base}${path}`, { headers: cookie ? { cookie } : {}, cache: "no-store" });
    return { status: res.status, html: await res.text() };
  }

  // ── Flags: switched for the probe, put back exactly, and CHECKED back ──
  const switchboard = flagSwitch(base, cookieFor, label);
  const flagsBefore = new Map();

  async function readFlag(key) {
    const r = await call("admin", "GET", "/api/admin/flags");
    const rows = r.data?.flags ?? [];
    return Array.isArray(rows) ? rows.find((f) => f.key === key) : undefined;
  }

  async function waitForFlag(key, expected, as = "learner", timeoutMs = 60_000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const r = await call(as, "GET", "/api/config");
      if (r.data?.flags?.[key] === expected) return true;
      await new Promise((res) => setTimeout(res, 700));
    }
    return false;
  }

  async function setFlag(key, on) {
    if (!flagsBefore.has(key)) {
      const row = await readFlag(key);
      if (!row) throw new CannotRun(`there is no flag called ${key}`);
      flagsBefore.set(key, row);
    }
    await switchboard.set(key, on);
    if (!(await waitForFlag(key, on))) {
      throw new CannotRun(`${key} would not settle ${on ? "on" : "off"} for a learner within 60s (a cold server? warm /api/config first)`);
    }
  }

  /** Put every flag back and READ it back. Returns the keys that did not match. */
  async function restoreFlags() {
    await switchboard.restore();
    const drift = [];
    for (const [key, before] of flagsBefore) {
      const now = await readFlag(key).catch(() => undefined);
      const same = now && now.rollout === before.rollout &&
        AUDIENCES.every(([, field]) => (now[field] ?? null) === (before[field] ?? null));
      if (!same) drift.push(key);
    }
    return { restored: [...flagsBefore.keys()], drift };
  }

  // ── Disposable classes ──────────────────────────────────────────────
  const classes = [];
  let slot = 0;

  /**
   * A paid class nobody else is in. Floor 50 so it is never `confirmed`
   * (a cancellation of a confirmed class raises an abandonment flag against
   * the partner). A different day and hour per attempt, because a partner
   * cannot hold two classes inside each other's buffer (SCHEDULE_CONFLICT).
   */
  async function createClass(tag, pricePaise = 99900) {
    const refusals = [];
    for (const [partner, verticalKey] of PARTNERS) {
      for (let attempt = 0; attempt < 6; attempt++) {
        slot += 1;
        // Ten days out or more: inside every tier's most generous band, so a
        // withdrawal is owed something and the rail has money to carry.
        const days = 10 + Math.floor(Math.random() * 30);
        const at = new Date(Date.now() + days * 86_400_000);
        at.setUTCHours(2 + ((slot * 3 + attempt * 5) % 14), [0, 15, 30, 45][slot % 4], 0, 0);
        const r = await call(partner, "POST", "/api/sessions", {
          title: `Refund probe class, ${tag} (safe to ignore)`,
          verticalKey,
          description: "A disposable class a refund probe creates, uses and cancels. It is not a real class.",
          pricePaise,
          scheduledAt: at.toISOString(),
          durationMinutes: 60,
          timezone: "Asia/Kolkata",
          floorLearners: 50,
          capacity: 60,
        });
        const id = r.data?.session?.id;
        if (r.ok && id) {
          const made = { sessionId: id, partner, pricePaise, scheduledAt: at.toISOString() };
          classes.push(made);
          return made;
        }
        if (r.code === "SCHEDULE_CONFLICT") continue;
        // Anything else this partner cannot get past: the next partner.
        refusals.push(`${partner}: ${r.status} ${r.code ?? ""}`);
        break;
      }
    }
    throw new CannotRun(
      `no probe partner could publish a class (${refusals.join("; ")}). RATE_LIMITED is 10 a day each and ` +
      "TOO_MANY_ACTIVE_SESSIONS their in-flight cap: restart the PGlite server, or run again tomorrow."
    );
  }

  /** Buy one seat as `learner` and capture it through the local aggregator. */
  async function buySeat(learner, sessionId) {
    const co = await call(learner, "POST", "/api/payments/checkout", { sessionId });
    if (co.code === "RATE_LIMITED") throw new CannotRun(`${learner} has opened too many checkouts this hour`);
    if (!co.ok || !co.data?.orderId) {
      throw new CannotRun(`checkout as ${learner}: ${co.status} ${co.code ?? ""} ${co.message ?? ""}`);
    }
    if (co.data.dryRun !== true) {
      throw new CannotRun("payments on this server are NOT in dry run; a refund probe will not touch a live gateway");
    }
    const cap = await call(learner, "POST", "/api/dev/payments/simulate", { orderId: co.data.orderId, outcome: "captured" });
    if (!cap.ok) throw new CannotRun(`capture as ${learner}: ${cap.status} ${cap.code ?? ""} ${cap.message ?? ""}`);
    // Paid AND seated, or the probe is asserting against an order that is
    // not the shape a real purchase leaves behind.
    if (!(await seated(learner, sessionId))) {
      throw new CannotRun(`${learner} paid but holds no confirmed seat in ${sessionId}`);
    }
    return { orderId: co.data.orderId, amountPaise: co.data.amountPaise };
  }

  /** The partner cancels their own class — the sanctioned way a class does not happen. */
  async function cancelClass(made, reason = "Refund probe: this class is cancelled so it did not happen") {
    const r = await call(made.partner, "POST", `/api/sessions/${made.sessionId}/cancel`, { reason });
    if (r.ok) made.cancelled = true;
    return r;
  }

  /**
   * What may still go back on an order, from Postgres, through the app. A
   * READ (`POST /refund-quote` writes nothing), and `learner_withdrawal` is
   * always a true situation for the order's learner. 264's `room_paise`
   * moves whenever any refund is pending or paid on the order, of any kind,
   * so "unchanged" means "no refund was written".
   */
  async function room(learner, orderId) {
    const q = await call(learner, "POST", "/api/payments/refund-quote", { orderId, situation: "learner_withdrawal" });
    return q.ok ? q.data?.roomPaise ?? null : null;
  }

  /** Is `learner` still holding a seat in the class? */
  async function seated(learner, sessionId) {
    const r = await call(learner, "GET", `/api/sessions/${sessionId}`);
    return r.data?.enrolled === true;
  }

  /** Cancel every class this run made that is not cancelled already. */
  async function cleanUp() {
    const left = [];
    for (const made of classes) {
      if (made.cancelled) continue;
      const r = await cancelClass(made, "Refund probe clean-up: a disposable class is withdrawn from the catalogue");
      if (!r.ok && r.code !== "SESSION_CANCELLED") left.push(`${made.sessionId} (${r.status} ${r.code ?? ""})`);
    }
    return left;
  }

  return { call, pageHtml, cookieFor, setFlag, waitForFlag, restoreFlags, createClass, buySeat, cancelClass, room, seated, cleanUp };
}

/** One PASS/FAIL line per check, and a count. */
export function checker() {
  let bad = 0;
  let good = 0;
  const check = (label, pass, detail) => {
    console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` - ${detail}` : ""}`);
    if (pass) good++; else bad++;
    return pass;
  };
  return { check, get bad() { return bad; }, get good() { return good; } };
}
