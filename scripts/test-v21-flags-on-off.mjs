#!/usr/bin/env node
/**
 * Dependency-free behavioural model for the V21 beta features.
 *
 * This intentionally does NOT pretend to be Postgres/Next E2E. It exercises
 * the product contracts in both kill-switch states while the source verifier
 * separately pins those contracts to the SQL/API/UI implementation.
 */
import assert from "node:assert/strict";

const tests = [];
async function test(name, fn) {
  try {
    await fn();
    tests.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    tests.push({ name, ok: false, error });
    console.log(`FAIL ${name}: ${error?.message ?? error}`);
  }
}

function featureDisabled() {
  const error = new Error("FEATURE_DISABLED");
  error.code = "FEATURE_DISABLED";
  throw error;
}
function forbidden() {
  const error = new Error("FORBIDDEN");
  error.code = "FORBIDDEN";
  throw error;
}
function invalid(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}

function makeHarness() {
  const flags = {
    enableCampaignWaitingRoom: false,
    enableCampaignSocialCards: false,
    enableSkillCredentials: false,
    enableSkillCredentialOpenBadgePreview: false,
  };
  const campaign = {
    id: "campaign-1",
    originatorId: "learner-owner",
    mentorId: "mentor-1",
    learnerCount: 18,
    floorLearners: 25,
    pricePaise: 39900,
    status: "gathering_learners",
    members: new Set(["learner-owner", "learner-2"]),
  };
  const resources = [];
  const questions = [];
  const votes = new Set();
  const credentials = new Map();

  const party = (uid) => uid === campaign.originatorId || uid === campaign.mentorId || campaign.members.has(uid);
  const manager = (uid) => uid === campaign.originatorId || uid === campaign.mentorId;

  return {
    flags,
    campaign,
    state: { resources, questions, votes, credentials },
    addResource(uid, input) {
      if (!flags.enableCampaignWaitingRoom) featureDisabled();
      if (!manager(uid)) forbidden();
      const id = `resource-${resources.length + 1}`;
      resources.push({ id, createdBy: uid, ...input });
      return id;
    },
    ask(uid, body) {
      if (!flags.enableCampaignWaitingRoom) featureDisabled();
      if (!party(uid)) forbidden();
      const id = `question-${questions.length + 1}`;
      questions.push({ id, askedBy: uid, body, hidden: false });
      return id;
    },
    vote(uid, questionId, voted = true) {
      if (!flags.enableCampaignWaitingRoom) featureDisabled();
      if (!party(uid)) forbidden();
      const key = `${questionId}:${uid}`;
      if (voted) votes.add(key); else votes.delete(key);
    },
    room(uid) {
      if (!flags.enableCampaignWaitingRoom) featureDisabled();
      if (!party(uid)) forbidden();
      return {
        resources: resources.map(({ createdBy: _private, ...r }) => r),
        questions: questions.filter((q) => !q.hidden).map(({ askedBy: _private, hidden: _hidden, ...q }) => ({
          ...q,
          votes: [...votes].filter((v) => v.startsWith(`${q.id}:`)).length,
          voted: votes.has(`${q.id}:${uid}`),
        })),
      };
    },
    socialProgress() {
      if (!flags.enableCampaignSocialCards) featureDisabled();
      const remaining = Math.max(0, campaign.floorLearners - campaign.learnerCount);
      const progress = Math.min(100, Math.round((campaign.learnerCount / Math.max(1, campaign.floorLearners)) * 100));
      return { committed: campaign.learnerCount, threshold: campaign.floorLearners, remaining, progress };
    },
    issueSkillCredential(input) {
      if (!flags.enableSkillCredentials) featureDisabled();
      if (input.actorId !== input.mentorId && input.actorRole !== "admin") forbidden();
      if (input.sessionStatus !== "completed") invalid("SESSION_NOT_COMPLETED");
      if (!input.attended) invalid("ATTENDANCE_REQUIRED");
      if (input.attemptStatus !== "graded" || input.passed !== true) invalid("ASSESSMENT_NOT_PASSED");
      if (!input.evidenceUrl?.startsWith("https://")) invalid("VALIDATION_FAILED");
      if (!input.criteriaText || input.criteriaText.length < 10) invalid("VALIDATION_FAILED");
      if (!input.mentorEndorsement || input.mentorEndorsement.length < 10) invalid("VALIDATION_FAILED");
      const existing = [...credentials.values()].find((c) => c.attemptId === input.attemptId);
      if (existing) return existing;
      const credential = {
        code: `LR-${credentials.size + 1}`,
        attemptId: input.attemptId,
        skillName: input.skillName,
        learnerName: input.learnerName,
        scoreBps: input.scoreBps,
        evidenceUrl: input.evidenceUrl,
        revoked: false,
      };
      credentials.set(credential.code, credential);
      return credential;
    },
    verifyCredential(code) {
      const credential = credentials.get(code);
      return credential ? { ...credential, valid: !credential.revoked } : null;
    },
    openBadgePreview(code) {
      if (!flags.enableSkillCredentialOpenBadgePreview) featureDisabled();
      const credential = this.verifyCredential(code);
      if (!credential?.valid) invalid("NOT_FOUND");
      return {
        preview: true,
        warning: "Metadata mapping only; unsigned and not certified.",
        credential: { type: ["VerifiableCredential", "OpenBadgeCredential"], name: credential.skillName },
      };
    },
  };
}

await test("all new beta flags default OFF", () => {
  const h = makeHarness();
  assert.deepEqual(Object.values(h.flags), [false, false, false, false]);
});

await test("waiting-room OFF blocks reads and leaves existing campaign state untouched", () => {
  const h = makeHarness();
  const before = JSON.stringify({ campaign: { ...h.campaign, members: [...h.campaign.members] }, resources: h.state.resources, questions: h.state.questions });
  assert.throws(() => h.room("learner-2"), /FEATURE_DISABLED/);
  assert.throws(() => h.addResource("mentor-1", { kind: "resource", title: "Prep" }), /FEATURE_DISABLED/);
  const after = JSON.stringify({ campaign: { ...h.campaign, members: [...h.campaign.members] }, resources: h.state.resources, questions: h.state.questions });
  assert.equal(after, before);
});

await test("social-card OFF blocks generation without changing campaign counts", () => {
  const h = makeHarness();
  const before = h.campaign.learnerCount;
  assert.throws(() => h.socialProgress(), /FEATURE_DISABLED/);
  assert.equal(h.campaign.learnerCount, before);
});

await test("skill-credential OFF blocks issuance but public verification semantics remain independent", () => {
  const h = makeHarness();
  assert.throws(() => h.issueSkillCredential({ actorId: "mentor-1", mentorId: "mentor-1" }), /FEATURE_DISABLED/);
  assert.equal(h.verifyCredential("missing"), null);
});

await test("waiting-room ON lets organiser add resources and member ask/vote", () => {
  const h = makeHarness();
  h.flags.enableCampaignWaitingRoom = true;
  h.addResource("mentor-1", { kind: "checklist", title: "Pre-session checklist", url: "/checklist" });
  const q = h.ask("learner-2", "Please cover the highest-weightage topic first?");
  h.vote("learner-owner", q, true);
  h.vote("learner-2", q, true);
  const room = h.room("learner-2");
  assert.equal(room.resources.length, 1);
  assert.equal(room.questions[0].votes, 2);
  assert.equal(room.questions[0].voted, true);
});

await test("waiting-room ON denies outsiders and hides author identities from projection", () => {
  const h = makeHarness();
  h.flags.enableCampaignWaitingRoom = true;
  const q = h.ask("learner-2", "Can we review the mock test mistakes together?");
  assert.throws(() => h.ask("outsider", "I should not be able to ask this"), /FORBIDDEN/);
  const room = h.room("learner-owner");
  assert.equal(room.questions[0].id, q);
  assert.equal("askedBy" in room.questions[0], false);
  h.addResource("mentor-1", { kind: "link", title: "Reading", url: "https://example.test/read" });
  assert.equal("createdBy" in h.room("learner-2").resources[0], false);
});

await test("social-card ON reports genuine threshold progress and never negative remaining", () => {
  const h = makeHarness();
  h.flags.enableCampaignSocialCards = true;
  assert.deepEqual(h.socialProgress(), { committed: 18, threshold: 25, remaining: 7, progress: 72 });
  h.campaign.learnerCount = 30;
  assert.deepEqual(h.socialProgress(), { committed: 30, threshold: 25, remaining: 0, progress: 100 });
});

const validCredentialInput = {
  actorId: "mentor-1",
  actorRole: "mentor",
  mentorId: "mentor-1",
  learnerName: "Test Learner",
  attemptId: "attempt-1",
  attemptStatus: "graded",
  passed: true,
  scoreBps: 8400,
  sessionStatus: "completed",
  attended: true,
  skillName: "Deployment Architecture",
  evidenceUrl: "https://example.test/project",
  criteriaText: "Completed the architecture assessment and project evidence.",
  mentorEndorsement: "Demonstrated sound deployment reasoning in the assessed project.",
};

await test("skill-credential ON rejects failed/incomplete/non-attended claims", () => {
  const h = makeHarness();
  h.flags.enableSkillCredentials = true;
  assert.throws(() => h.issueSkillCredential({ ...validCredentialInput, passed: false }), /ASSESSMENT_NOT_PASSED/);
  assert.throws(() => h.issueSkillCredential({ ...validCredentialInput, sessionStatus: "scheduled" }), /SESSION_NOT_COMPLETED/);
  assert.throws(() => h.issueSkillCredential({ ...validCredentialInput, attended: false }), /ATTENDANCE_REQUIRED/);
});

await test("skill-credential ON requires evidence, criteria and mentor endorsement", () => {
  const h = makeHarness();
  h.flags.enableSkillCredentials = true;
  assert.throws(() => h.issueSkillCredential({ ...validCredentialInput, evidenceUrl: "http://unsafe.test" }), /VALIDATION_FAILED/);
  assert.throws(() => h.issueSkillCredential({ ...validCredentialInput, criteriaText: "too short" }), /VALIDATION_FAILED/);
  assert.throws(() => h.issueSkillCredential({ ...validCredentialInput, mentorEndorsement: "tiny" }), /VALIDATION_FAILED/);
});

await test("skill-credential ON issues idempotently for one passed assessment attempt", () => {
  const h = makeHarness();
  h.flags.enableSkillCredentials = true;
  const a = h.issueSkillCredential(validCredentialInput);
  const b = h.issueSkillCredential(validCredentialInput);
  assert.equal(a.code, b.code);
  assert.equal(h.state.credentials.size, 1);
  assert.equal(h.verifyCredential(a.code).valid, true);
});

await test("credential remains verifiable after issuance flag is switched OFF", () => {
  const h = makeHarness();
  h.flags.enableSkillCredentials = true;
  const c = h.issueSkillCredential(validCredentialInput);
  h.flags.enableSkillCredentials = false;
  assert.equal(h.verifyCredential(c.code).valid, true);
});

await test("Open Badge preview has an independent flag and explicit non-certification warning", () => {
  const h = makeHarness();
  h.flags.enableSkillCredentials = true;
  const c = h.issueSkillCredential(validCredentialInput);
  assert.throws(() => h.openBadgePreview(c.code), /FEATURE_DISABLED/);
  h.flags.enableSkillCredentialOpenBadgePreview = true;
  const preview = h.openBadgePreview(c.code);
  assert.equal(preview.preview, true);
  assert.match(preview.warning, /unsigned|not certified/i);
  assert.deepEqual(preview.credential.type, ["VerifiableCredential", "OpenBadgeCredential"]);
});

const failed = tests.filter((t) => !t.ok);
console.log(`\nV21 ON/OFF behavioural model: ${tests.length - failed.length}/${tests.length}`);
if (failed.length) process.exit(1);
