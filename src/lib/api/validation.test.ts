import { describe, expect, it } from "vitest";
import {
  answerQuestionSchema, createCampaignSchema, refundBySituationSchema, requestRefundSchema,
  reviewVerificationSchema, setFlagAudienceSchema, submitVerificationSchema,
} from "./validation";

const documents = [
  { kind: "result" as const, storagePath: "u/1/result.pdf" },
  { kind: "government_id" as const, storagePath: "u/1/government_id.pdf" },
];

describe("createCampaignSchema", () => {
  const base = {
    title: "Forward Deployment Engineer",
    verticalKey: "tech",
    perLearnerPaise: 100_000,
    viabilityPaise: 700_000,
  };

  it("accepts integer paise", () => {
    expect(createCampaignSchema.safeParse(base).success).toBe(true);
  });

  it("rejects a rupee float — money is integer paise, always", () => {
    const parsed = createCampaignSchema.safeParse({ ...base, perLearnerPaise: 1000.5 });
    expect(parsed.success).toBe(false);
  });

  it("rejects a campaign with no viability marker", () => {
    expect(createCampaignSchema.safeParse({ ...base, viabilityPaise: 0 }).success).toBe(false);
  });
});

describe("setFlagAudienceSchema", () => {
  const base = { key: "enableCohorts", audience: "learner" as const, reason: "pilot cohort rollout" };

  it("accepts an explicit boolean pin", () => {
    expect(setFlagAudienceSchema.safeParse({ ...base, enabled: true }).success).toBe(true);
  });

  it("accepts null — reset to follow the master switch", () => {
    expect(setFlagAudienceSchema.safeParse({ ...base, enabled: null }).success).toBe(true);
  });

  it("refuses null for the global (master) audience — it has nothing to follow", () => {
    const parsed = setFlagAudienceSchema.safeParse({ ...base, audience: "global", enabled: null });
    expect(parsed.success).toBe(false);
  });

  it("still accepts an explicit boolean for the global audience", () => {
    const parsed = setFlagAudienceSchema.safeParse({ ...base, audience: "global", enabled: false });
    expect(parsed.success).toBe(true);
  });
});

describe("submitVerificationSchema", () => {
  const base = {
    claimedTitle: "BPSC 2024 Mains Qualifier",
    exam: "BPSC",
    stage: "Mains",
    verticalKey: "bpsc",
    serviceStatus: "selected_not_joined" as const,
  };

  // 306: which documents are REQUIRED depends on the joining mode, so it is
  // `verificationDocumentsRefusal` (documentRules.test.ts); the schema only
  // insists on at least one real document.
  it("needs at least one document to check, and a sanction letter alone is not one", () => {
    expect(submitVerificationSchema.safeParse({ ...base, documents }).success).toBe(true);
    expect(submitVerificationSchema.safeParse({ ...base, documents: [documents[0]] }).success).toBe(true);
    expect(submitVerificationSchema.safeParse({
      ...base, documents: [{ kind: "sanction_letter", storagePath: "u/1/s.pdf" }],
    }).success).toBe(false);
    expect(submitVerificationSchema.safeParse({ ...base, documents: [] }).success).toBe(false);
  });

  it("refuses a URL where a storage path belongs", () => {
    const parsed = submitVerificationSchema.safeParse({
      ...base,
      documents: [
        { kind: "result", storagePath: "https://example.com/leaked.pdf" },
        documents[1],
      ],
    });
    expect(parsed.success).toBe(false);
  });
});

describe("reviewVerificationSchema", () => {
  const submissionId = "11111111-1111-4111-8111-111111111111";

  it("requires a note to reject, because the applicant is shown it", () => {
    expect(
      reviewVerificationSchema.safeParse({ submissionId, decision: "reject" }).success
    ).toBe(false);
    expect(
      reviewVerificationSchema.safeParse({
        submissionId, decision: "reject", note: "result document unreadable",
      }).success
    ).toBe(true);
  });

  it("defaults the conduct acknowledgement to false, never to true", () => {
    const parsed = reviewVerificationSchema.parse({ submissionId, decision: "approve" });
    expect(parsed.conductAcknowledged).toBe(false);
  });
});


describe("answerQuestionSchema", () => {
  const questionId = "11111111-1111-4111-8111-111111111111";

  it("matches the database content floor of five trimmed characters", () => {
    expect(answerQuestionSchema.safeParse({ questionId, answer: "yes" }).success).toBe(false);
    expect(answerQuestionSchema.safeParse({ questionId, answer: "Yes, with examples." }).success).toBe(true);
  });
});

/**
 * 263 — a learner's refund reason is optional ("never block someone getting
 * their money back"); a staff refund's is not (rule 6). The database makes
 * the same split; this is the boundary half.
 */
describe("refundBySituationSchema — the learner's withdrawal (263)", () => {
  const base = { orderId: "22222222-2222-4222-8222-000000000263", situation: "learner_withdrawal" as const };

  it("accepts a withdrawal with no reason at all", () => {
    const parsed = refundBySituationSchema.safeParse(base);
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.reason).toBeUndefined();
  });

  it("reads null, empty and whitespace-only as no reason, not as a reason", () => {
    for (const reason of [null, "", "   ", "\n\t"]) {
      const parsed = refundBySituationSchema.safeParse({ ...base, reason });
      expect(parsed.success, JSON.stringify(reason)).toBe(true);
      expect(parsed.success && parsed.data.reason, JSON.stringify(reason)).toBeUndefined();
    }
  });

  it("keeps a reason that was given, trimmed", () => {
    const parsed = refundBySituationSchema.parse({ ...base, reason: "  The date no longer works for me  " });
    expect(parsed.reason).toBe("The date no longer works for me");
  });

  it("does not demand three characters any more — the database fills a short one", () => {
    expect(refundBySituationSchema.parse({ ...base, reason: "no" }).reason).toBe("no");
  });

  it("still caps a reason at 1000 characters", () => {
    expect(refundBySituationSchema.safeParse({ ...base, reason: "x".repeat(1000) }).success).toBe(true);
    expect(refundBySituationSchema.safeParse({ ...base, reason: "x".repeat(1001) }).success).toBe(false);
  });

  it("still refuses a non-string reason rather than coercing it", () => {
    expect(refundBySituationSchema.safeParse({ ...base, reason: 42 }).success).toBe(false);
  });
});

describe("requestRefundSchema — the amount-driven refund staff use, unchanged by 263", () => {
  const base = { orderId: "22222222-2222-4222-8222-000000000263", amountPaise: 10000 };

  it("still refuses a refund with no reason, or one under three characters", () => {
    expect(requestRefundSchema.safeParse(base).success).toBe(false);
    expect(requestRefundSchema.safeParse({ ...base, reason: "" }).success).toBe(false);
    expect(requestRefundSchema.safeParse({ ...base, reason: "no" }).success).toBe(false);
    expect(requestRefundSchema.safeParse({ ...base, reason: "Goodwill after a complaint" }).success).toBe(true);
  });
});
