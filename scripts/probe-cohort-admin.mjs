#!/usr/bin/env node
/**
 * The three screens built today, driven for real: cohort editing (153),
 * per-cohort coordinators (154), and the staff visibility control that had
 * an API and no screen.
 *
 * ⚠️  RUN INSIDE A SNAPSHOT — this renames a demo cohort and writes
 *     assignment rows:
 *       node scripts/mock-snapshot.mjs save
 *       node scripts/probe-cohort-admin.mjs
 *       node scripts/mock-snapshot.mjs restore
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const COHORT = "bbbb0037-bbbb-4bbb-8bbb-000000000001";
const SESSION = "11111111-1111-4111-8111-000000000001";

let bad = 0, ok = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  pass ? ok++ : bad++;
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

async function api(as, method, path, body) {
  const cookie = as ? await cookieFor(as) : "";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let j = null; try { j = await res.json(); } catch { /* */ }
  return { status: res.status, ok: j?.ok, code: j?.error?.code, message: j?.error?.message, data: j?.data };
}

async function pageAs(browser, as) {
  const ctx = await browser.newContext();
  await ctx.addCookies(
    (await cookieFor(as)).split("; ").filter(Boolean).map((c) => {
      const [name, ...v] = c.split("=");
      return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
    })
  );
  return ctx.newPage();
}

const settle = async (page, url) => {
  const res = await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1800);
  return res;
};

const browser = await chromium.launch({ channel: "chrome", headless: true });

/** The cohort's name as it was before this probe touched it. See the plant site. */
let originalCohortName = null;

try {
  // ══ Cohort editing, through the UI ═══════════════════════════════════
  console.log("=== editing a cohort (153) ===");
  // Anita owns the demo institution, so she administers its cohorts.
  const owner = await pageAs(browser, "dual");
  await settle(owner, `${BASE}/cohorts/${COHORT}`);

  const editButton = owner.getByRole("button", { name: /edit this cohort/i });
  check("the owner is offered an edit control", (await editButton.count()) > 0);

  if (await editButton.count()) {
    await editButton.first().click();
    await owner.waitForTimeout(600);

    const nameField = owner.locator("#cohort-name");
    check("the form opens with the current name", (await nameField.inputValue()).length > 0,
      `"${await nameField.inputValue()}"`);

    /**
     * ⚠️  CAPTURED BEFORE THE WRITE, RESTORED IN `finally`.
     *
     *     The header above says "run inside a snapshot", and that discipline
     *     failed: `mock-data/cohorts.csv` shipped with the batch called
     *     "2026 BPSC evening batch (renamed by probe)" — harness text
     *     rendered to real visitors as the name of a real batch. An
     *     arrangement that mutates a shared fixture has to undo itself; a
     *     comment asking the operator to remember is not a teardown.
     */
    originalCohortName = await nameField.inputValue();

    const newName = "2026 BPSC evening batch (renamed by probe)";
    await nameField.fill(newName);

    // Wait for the response, never a fixed sleep — that mistake has cost
    // three false "nothing was sent" findings in this project already.
    const waitPatch = owner
      .waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/details"), { timeout: 30_000 })
      .catch(() => null);
    await owner.getByRole("button", { name: /save changes/i }).click();
    const response = await waitPatch;
    let body = null; if (response) { try { body = await response.json(); } catch { /* */ } }
    check("saving sends a PATCH and it succeeds", body?.ok === true,
      response ? `${response.status()} ok=${body?.ok} ${body?.error?.code ?? ""}` : "NO PATCH within 30s");

    const after = await api("dual", "GET", `/api/cohorts/${COHORT}`);
    check("the new name is what the server now reports",
      after.data?.cohort?.name === newName, `"${after.data?.cohort?.name}"`);
  }

  // ══ Validation the server owns ═══════════════════════════════════════
  console.log("\n=== the rules behind the form ===");
  const backwards = await api("dual", "PATCH", `/api/cohorts/${COHORT}/details`,
    { startsOn: "2026-09-01", endsOn: "2026-08-01" });
  check("an end date before the start is refused", backwards.ok === false,
    `${backwards.status} ${backwards.code ?? ""}`);

  const badStatus = await api("dual", "PATCH", `/api/cohorts/${COHORT}/details`, { status: "deleted" });
  check("a status outside the three is refused", badStatus.ok === false,
    `${badStatus.status} ${badStatus.code ?? ""}`);

  const asLearner = await api("learner", "PATCH", `/api/cohorts/${COHORT}/details`, { name: "Renamed by a student" });
  check("a learner cannot rename the batch they are in", asLearner.ok === false,
    `${asLearner.status} ${asLearner.code ?? ""}`);

  const anon = await api(null, "PATCH", `/api/cohorts/${COHORT}/details`, { name: "Nobody" });
  check("anonymous is refused", anon.status === 401, `${anon.status} ${anon.code ?? ""}`);

  // ══ Per-cohort coordinators (154) ════════════════════════════════════
  console.log("\n=== who runs this batch (154) ===");
  await settle(owner, `${BASE}/cohorts/${COHORT}`);
  const panel = await owner.getByText(/who runs this batch/i).count();
  check("the owner sees the coordinators panel", panel > 0);

  /**
   * ⚠️  WAIT FOR THE PANEL, DO NOT SAMPLE IT ONCE. This list is fetched
   *     client-side after mount, so a single count taken 1.8s after
   *     `domcontentloaded` reads whatever is on screen — which is
   *     "Loading…", not the empty-state copy. The first run of this probe
   *     reported the explanation missing for exactly that reason. The same
   *     mistake has now produced a false finding four times in this project:
   *     a bio field, a save button, a chat send, and this.
   */
  const emptyCopy = await owner
    .getByText(/only the institution.s owners can run it/i)
    .first().waitFor({ timeout: 15_000 }).then(() => true).catch(() => false);
  check("an empty list explains that owners run it, rather than looking broken", emptyCopy,
    emptyCopy ? "" : `panel text was: "${(await owner.locator("section", { hasText: /who runs this batch/i }).first().innerText()).replace(/\s+/g, " ").slice(0, 120)}"`);

  const addField = await owner.locator("#cohort-admin-user").count();
  check("the owner is offered the add control", addField > 0);

  const list = await api("dual", "GET", `/api/cohorts/${COHORT}/admins`);
  check("the list reads for an administrator", list.ok === true,
    `${list.status} ${(list.data?.admins ?? []).length} assigned`);

  // A stranger must not be able to appoint themselves.
  const selfAppoint = await api("learner", "POST", `/api/cohorts/${COHORT}/admins`,
    { userId: "00000000-0000-0000-0000-000000000001" });
  check("a learner cannot appoint anybody", selfAppoint.ok === false,
    `${selfAppoint.status} ${selfAppoint.code ?? ""}`);

  // Somebody outside the institution cannot be assigned even by the owner.
  const outsider = await api("dual", "POST", `/api/cohorts/${COHORT}/admins`,
    { userId: "00000000-0000-0000-0000-000000000007" });
  check("an outsider cannot be made a coordinator", outsider.ok === false,
    `${outsider.status} ${outsider.code ?? ""} ${(outsider.message ?? "").slice(0, 60)}`);

  // ══ The staff visibility control that had no screen ══════════════════
  console.log("\n=== staff visibility control ===");
  const admin = await pageAs(browser, "admin");
  await settle(admin, `${BASE}/sessions/${SESSION}`);
  const staffPanel = await admin.getByText(/who can find this class/i).count();
  check("staff see a visibility control on a class", staffPanel > 0);

  const reasonField = await admin.locator(`#visibility-reason-${SESSION}`).count();
  check("it asks for a reason", reasonField > 0);

  const applyDisabled = await admin.getByRole("button", { name: /^apply$/i }).first().isDisabled().catch(() => null);
  check("Apply is disabled until a reason is given", applyDisabled === true, `disabled=${applyDisabled}`);

  const learnerView = await pageAs(browser, "learner");
  await settle(learnerView, `${BASE}/sessions/${SESSION}`);
  const leaked = await learnerView.getByText(/who can find this class/i).count();
  check("a learner never sees the staff control", leaked === 0, `${leaked} found`);

  const shortReason = await api("admin", "POST", "/api/admin/visibility",
    { entityType: "session", entityId: SESSION, visibility: "unlisted", reason: "spam" });
  check("a throwaway reason is refused", shortReason.ok === false,
    `${shortReason.status} ${shortReason.code ?? ""}`);

  const notStaff = await api("learner", "POST", "/api/admin/visibility",
    { entityType: "session", entityId: SESSION, visibility: "unlisted", reason: "Trying it on from a learner account" });
  check("a learner cannot use the staff route", notStaff.ok === false,
    `${notStaff.status} ${notStaff.code ?? ""}`);

  await browser.close();
} catch (e) {
  check("harness", false, e.message.split("\n")[0]);
  await browser.close().catch(() => {});
} finally {
  // Idempotent: restoring a name that is already correct is a no-op write,
  // so re-running the probe never leaves the fixture further from where it
  // started. Reported as a check rather than swallowed — a teardown that
  // can fail silently is the state this probe was already in.
  if (originalCohortName) {
    const restored = await api("dual", "PATCH", `/api/cohorts/${COHORT}/details`,
      { name: originalCohortName }).catch((e) => ({ ok: false, code: e.message }));
    check(`the cohort name is put back to "${originalCohortName}"`, restored.ok === true,
      restored.ok === true ? "" : `${restored.status ?? ""} ${restored.code ?? ""}`);
  }
}

console.log(`\n=== ${bad === 0 ? "all clear" : `${bad} FAILURE(S)`} — ok=${ok} bad=${bad} ===`);
process.exit(bad === 0 ? 0 : 1);
