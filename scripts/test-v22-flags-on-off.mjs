#!/usr/bin/env node
/** Dependency-free OFF -> ON -> OFF behavioral model for V22. */
import assert from "node:assert/strict";

const results = [];
async function test(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, ok: false }); console.log(`FAIL ${name}: ${error?.message ?? error}`); }
}
const disabled = () => { throw new Error("FEATURE_DISABLED"); };
const forbidden = () => { throw new Error("FORBIDDEN"); };

function harness() {
  const flags = {
    enableQuickMatch: false,
    enableInstantPartnerAvailability: false,
    enableAvailabilityQueue: false,
    enableSharedSessionScratchpad: false,
    enableSessionActionPlans: false,
  };
  const money = { paidPaise: 50000, refundedPaise: 0, payoutPaise: 0 };
  const inventory = [
    { id: "ssc-math", vertical: "ssc", topic: "geometry", language: "hi", pricePaise: 29900, startsInHours: 1, score: 92 },
    { id: "tech-system", vertical: "tech", topic: "system design", language: "en", pricePaise: 90000, startsInHours: 6, score: 88 },
    { id: "wellness", vertical: "wellness", topic: "mobility", language: "en", pricePaise: 19900, startsInHours: 2, score: 75 },
  ];
  const availability = new Map();
  const queue = [];
  const notifications = new Set();
  const scratch = { body: "", version: 0 };
  const actions = [];

  return {
    flags, money, queue, notifications, scratch, actions,
    quickMatch(input) {
      if (!flags.enableQuickMatch) disabled();
      return inventory.filter((row) =>
        (!input.vertical || row.vertical === input.vertical) &&
        (!input.topic || row.topic.includes(input.topic)) &&
        (!input.language || row.language === input.language) &&
        (!input.maxPaise || row.pricePaise <= input.maxPaise) &&
        (!input.maxHours || row.startsInHours <= input.maxHours)
      ).sort((a, b) => b.score - a.score);
    },
    setAvailable(uid, on) {
      if (!flags.enableInstantPartnerAvailability) disabled();
      if (on) availability.set(uid, { until: Date.now() + 30 * 60_000, heartbeat: Date.now() });
      else availability.delete(uid);
    },
    enqueue(learner, mentor) {
      if (!flags.enableAvailabilityQueue) disabled();
      queue.push({ learner, mentor, status: "waiting" });
    },
    heartbeat(mentor) {
      if (!flags.enableInstantPartnerAvailability) disabled();
      const row = availability.get(mentor); if (!row) return;
      row.heartbeat = Date.now();
      for (const q of queue.filter((r) => r.mentor === mentor && r.status === "waiting")) {
        q.status = "notified";
        notifications.add(`${q.learner}:${mentor}`);
      }
    },
    saveScratch(uid, body, expected) {
      if (!flags.enableSharedSessionScratchpad) disabled();
      if (!uid) forbidden();
      if (scratch.version !== expected) throw new Error("VERSION_CONFLICT");
      scratch.body = body; scratch.version += 1; return { ...scratch, editable: true };
    },
    readScratch() { return { ...scratch, editable: flags.enableSharedSessionScratchpad }; },
    assign(title, learners) {
      if (!flags.enableSessionActionPlans) disabled();
      for (const learner of learners) actions.push({ id: `a-${actions.length + 1}`, learner, title, done: false });
    },
    complete(learner, id) {
      if (!flags.enableSessionActionPlans) disabled();
      const item = actions.find((x) => x.id === id && x.learner === learner); if (!item) forbidden(); item.done = true;
    },
    myActions(learner) { return actions.filter((x) => x.learner === learner).map((x) => ({ ...x })); },
  };
}

await test("all V22 flags default OFF and existing money state is untouched", () => {
  const h = harness();
  assert.ok(Object.values(h.flags).every((v) => v === false));
  const before = JSON.stringify(h.money);
  assert.throws(() => h.quickMatch({ vertical: "ssc" }), /FEATURE_DISABLED/);
  assert.throws(() => h.setAvailable("mentor", true), /FEATURE_DISABLED/);
  assert.throws(() => h.saveScratch("learner", "x", 0), /FEATURE_DISABLED/);
  assert.throws(() => h.assign("task", ["learner"]), /FEATURE_DISABLED/);
  assert.equal(JSON.stringify(h.money), before);
});

await test("Quick Match ON respects explicit intent and does not fill with unrelated inventory", () => {
  const h = harness(); h.flags.enableQuickMatch = true;
  const exact = h.quickMatch({ vertical: "ssc", topic: "geometry", language: "hi", maxPaise: 50000, maxHours: 2 });
  assert.deepEqual(exact.map((x) => x.id), ["ssc-math"]);
  const none = h.quickMatch({ vertical: "ssc", topic: "system design", language: "hi", maxPaise: 50000, maxHours: 2 });
  assert.deepEqual(none, []);
});

await test("availability and notify-when-free ON are opt-in and notification-idempotent", () => {
  const h = harness(); h.flags.enableInstantPartnerAvailability = true; h.flags.enableAvailabilityQueue = true;
  h.enqueue("learner", "mentor"); h.setAvailable("mentor", true); h.heartbeat("mentor"); h.heartbeat("mentor");
  assert.equal(h.queue[0].status, "notified");
  assert.equal(h.notifications.size, 1);
});

await test("scratchpad ON prevents stale overwrites; OFF preserves read-only history", () => {
  const h = harness(); h.flags.enableSharedSessionScratchpad = true;
  assert.equal(h.saveScratch("learner", "Review cache invalidation", 0).version, 1);
  assert.throws(() => h.saveScratch("mentor", "stale", 0), /VERSION_CONFLICT/);
  h.flags.enableSharedSessionScratchpad = false;
  assert.equal(h.readScratch().body, "Review cache invalidation");
  assert.equal(h.readScratch().editable, false);
  assert.throws(() => h.saveScratch("learner", "new", 1), /FEATURE_DISABLED/);
});

await test("action plans ON are per learner; OFF freezes writes without erasing history", () => {
  const h = harness(); h.flags.enableSessionActionPlans = true;
  h.assign("Solve 20 PYQs", ["l1", "l2"]);
  assert.equal(h.myActions("l1").length, 1); assert.equal(h.myActions("l2").length, 1);
  h.complete("l1", h.myActions("l1")[0].id); assert.equal(h.myActions("l1")[0].done, true); assert.equal(h.myActions("l2")[0].done, false);
  h.flags.enableSessionActionPlans = false;
  assert.equal(h.myActions("l1").length, 1);
  assert.throws(() => h.complete("l1", h.myActions("l1")[0].id), /FEATURE_DISABLED/);
});

await test("turning every V22 flag OFF again leaves legacy money state identical", () => {
  const h = harness(); const before = JSON.stringify(h.money);
  for (const key of Object.keys(h.flags)) h.flags[key] = true;
  h.flags.enableQuickMatch = true; h.quickMatch({ vertical: "tech" });
  h.flags.enableSharedSessionScratchpad = true; h.saveScratch("learner", "notes", 0);
  for (const key of Object.keys(h.flags)) h.flags[key] = false;
  assert.equal(JSON.stringify(h.money), before);
});

const failed = results.filter((r) => !r.ok);
console.log(`\nV22 OFF/ON/OFF behavioral model: ${results.length - failed.length}/${results.length}`);
if (failed.length) process.exit(1);
