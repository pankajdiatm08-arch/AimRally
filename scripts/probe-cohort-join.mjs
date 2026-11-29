#!/usr/bin/env node
/**
 * A college admitting a batch by code (156), driven through the real UI and
 * the real API.
 *
 * ⚠️  RUN INSIDE A SNAPSHOT — this writes roster rows.
 */
import { chromium } from "playwright";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const FDE_BATCH = "bbbb0037-bbbb-4bbb-8bbb-000000000002";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!pass) bad++;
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

const browser = await chromium.launch({ channel: "chrome", headless: true });

async function pageAs(as) {
  const ctx = await browser.newContext();
  await ctx.addCookies(
    (await cookieFor(as)).split("; ").filter(Boolean).map((c) => {
      const [name, ...v] = c.split("=");
      return { name, value: v.join("=").split(";")[0], domain: "127.0.0.1", path: "/" };
    })
  );
  return ctx.newPage();
}

console.log("=== the registrar creates a student code, through the UI ===");
const owner = await pageAs("college");
await owner.goto(`${BASE}/cohorts/${FDE_BATCH}`, { waitUntil: "domcontentloaded" });
await owner.waitForTimeout(2500);

check("the join panel is on the cohort page",
  (await owner.getByText(/how people join this batch/i).count()) > 0);

const capField = owner.locator("#join-cap");
if (await capField.count()) {
  await capField.fill("2");
  const wait = owner
    .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/join-policies"), { timeout: 30_000 })
    .catch(() => null);
  await owner.getByRole("button", { name: /^create$/i }).first().click();
  const res = await wait;
  let body = null; if (res) { try { body = await res.json(); } catch { /* */ } }
  check("creating a code succeeds", body?.ok === true,
    res ? `${res.status()} ${body?.error?.code ?? ""}` : "no request sent");
  await owner.waitForTimeout(2000);
}

const listed = await api("college", "GET", `/api/cohorts/${FDE_BATCH}/join-policies`);
const policy = (listed.data?.policies ?? [])[0];
check("the code is listed for the registrar", Boolean(policy?.code), policy?.code);
check("it carries the role it admits", policy?.memberRole === "learner", policy?.memberRole);
check("the cap is recorded", policy?.maxUses === 2, `maxUses=${policy?.maxUses}`);

const CODE = policy?.code;
if (!CODE) { console.log("\nno code to test with"); await browser.close(); process.exit(1); }

console.log("\n=== a student joins with it, through the UI ===");
const student = await pageAs("newbie");
await student.goto(`${BASE}/join/cohort?code=${CODE}`, { waitUntil: "domcontentloaded" });
await student.waitForTimeout(2000);

const prefilled = await student.locator("#join-code").inputValue().catch(() => "");
check("the code arrives pre-filled from the link", prefilled === CODE, `"${prefilled}"`);

const joinWait = student
  .waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/api/cohorts/join"), { timeout: 30_000 })
  .catch(() => null);
await student.getByRole("button", { name: /^join$/i }).first().click();
const joinRes = await joinWait;
let joinBody = null; if (joinRes) { try { joinBody = await joinRes.json(); } catch { /* */ } }
check("the join succeeds", joinBody?.ok === true,
  joinRes ? `${joinRes.status()} ${joinBody?.error?.code ?? ""}` : "no request");
check("they land on the roster as a student",
  joinBody?.data?.outcome === "joined" && joinBody?.data?.memberRole === "learner",
  `${joinBody?.data?.outcome} / ${joinBody?.data?.memberRole}`);

await student.waitForTimeout(1500);
check("the page confirms it in plain words",
  (await student.getByText(/you are on the group/i).count()) > 0);

console.log("\n=== the rules that stop a code becoming a hole ===");
const secondUse = await api("learner", "POST", "/api/cohorts/join", { code: CODE });
check("a second person uses the last of the cap", secondUse.ok === true,
  `${secondUse.status} ${secondUse.code ?? ""}`);

const thirdUse = await api("learner2", "POST", "/api/cohorts/join", { code: CODE });
check("the third is refused — the cap is real", thirdUse.ok === false,
  `${thirdUse.status} ${thirdUse.code ?? ""}`);

const nonsense = await api("learner2", "POST", "/api/cohorts/join", { code: "NEVEREXI" });
check("a code that never existed gives the SAME refusal",
  nonsense.code === thirdUse.code && nonsense.message === thirdUse.message,
  `"${(nonsense.message ?? "").slice(0, 55)}"`);

const anon = await api(null, "POST", "/api/cohorts/join", { code: CODE });
check("anonymous cannot be put on a roster", anon.status === 401, `${anon.status}`);

const peek = await api("newbie", "GET", `/api/cohorts/${FDE_BATCH}/join-policies`);
check("a member who holds a code cannot enumerate the others",
  (peek.data?.policies ?? []).length === 0, `${(peek.data?.policies ?? []).length} visible`);

console.log("\n=== rotation ===");
const rotated = await api("college", "PATCH", `/api/cohorts/${FDE_BATCH}/join-policies`,
  { policyId: policy.policyId, action: "rotate" });
check("the registrar can rotate", rotated.ok === true, rotated.data?.code);
const oldCode = await api("learner3", "POST", "/api/cohorts/join", { code: CODE });
check("the old code stops working at once", oldCode.ok === false, `${oldCode.status} ${oldCode.code ?? ""}`);

await browser.close();
console.log(`\n=== ${bad === 0 ? "a college can admit a batch by code" : `${bad} FAILURE(S)`} ===`);
process.exit(bad === 0 ? 0 : 1);
