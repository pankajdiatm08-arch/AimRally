import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CODE_STATUS } from "@/lib/api/codes";
import {
  MAX_FAQ_ENTRIES,
  faqAuthorLabel,
  isMoneyQuestion,
  mentionsOutcomeGuarantee,
  outcomeDisclaimer,
} from "./rules";

/**
 * ⚠️  THE POINT OF THE LAST BLOCK IN THIS FILE IS PARITY WITH THE SQL.
 *
 *     These rules exist in two places — migration 214 and `rules.ts` — and
 *     the database is the authority. A divergence is not a cosmetic
 *     inconsistency: it is exactly the shape that hid the partner-refund
 *     defect, where the mock's list of reason codes was right, the
 *     function's was wrong, and every test agreed with the mock because
 *     the mock was the only thing they ran against.
 *
 *     So the last block EXTRACTS the two regexes out of the migration file
 *     and runs the same corpus through both.
 */

/** Positive = should be treated as a money question. */
const MONEY: Array<[string, boolean]> = [
  ["Is there a refund if I drop out?", true],
  ["What does this cost?", true],
  ["Are there any hidden fees?", true],
  ["Can I pay in instalments?", true],
  ["Do you offer a discount for students?", true],
  ["How do I get my money back?", true],
  ["Is the price per session or for all of them?", true],
  ["What should I revise before the first class?", false],
  ["How much prior knowledge do I need?", false],
  ["Will there be recordings afterwards?", false],
  ["Which years of papers do we work through?", false],
];

const GUARANTEE: Array<[string, boolean]> = [
  ["Attend every session and you have assured selection.", true],
  ["We offer guaranteed selection to serious candidates.", true],
  ["This is a 100% pass course.", true],
  ["Sure shot job at the end of it.", true],
  ["Placement guarantee for everyone who finishes.", true],
  // ⚠️  THE FALSE POSITIVE, ASSERTED ON PURPOSE. It is the honest answer,
  //     it matches, and it goes to a person rather than being refused.
  //     If this ever stops matching, the argument for review-not-block
  //     loses its best example and somebody will re-open the question.
  ["No, I cannot guarantee selection.", true],
  ["We work through three full mock papers together.", false],
  ["I answer questions in the class thread within a day.", false],
  ["Bring last year's papers and a rough revision plan.", false],
];

describe("guardrail 1 - a question about money belongs to the system entry", () => {
  for (const [text, expected] of MONEY) {
    it(`${expected ? "routes" : "leaves alone"}: ${text}`, () => {
      expect(isMoneyQuestion(text)).toBe(expected);
    });
  }

  it("treats absent text as not a money question rather than throwing", () => {
    expect(isMoneyQuestion(null)).toBe(false);
    expect(isMoneyQuestion(undefined)).toBe(false);
    expect(isMoneyQuestion("")).toBe(false);
  });

  it("does not fire on a word that merely contains one of the terms", () => {
    // "payload", "paid" inside "unpaid" and "costume" are the obvious
    // substring traps a boundary-less regex would hit.
    expect(isMoneyQuestion("What payload format do the exercises use?")).toBe(false);
    expect(isMoneyQuestion("Is there a costume requirement?")).toBe(false);
  });
});

describe("guardrail 4 - outcome guarantees are flagged, never blocked", () => {
  for (const [text, expected] of GUARANTEE) {
    it(`${expected ? "flags" : "passes"}: ${text}`, () => {
      expect(mentionsOutcomeGuarantee(text)).toBe(expected);
    });
  }

  /**
   * The limitation, written as a test so it cannot be forgotten. A phrase
   * list does not catch a reworded claim — which is the whole reason this
   * routes to review and the disclaimer is unconditional.
   */
  it("does NOT catch the reworded claim, which is why the disclaimer carries the position", () => {
    expect(mentionsOutcomeGuarantee("Everyone who attends clears it.")).toBe(false);
  });
});

describe("the disclaimer", () => {
  it("is the exact sentence, with the runtime partner term", () => {
    expect(outcomeDisclaimer("Learning Partners")).toBe(
      "Learning Partners don’t guarantee selection, rank, employment or earnings.",
    );
  });

  it("follows a renamed partner term rather than hardcoding one", () => {
    expect(outcomeDisclaimer("Coaches")).toContain("Coaches don");
  });
});

describe("attribution", () => {
  it("names the organiser and the partner differently", () => {
    expect(faqAuthorLabel("originator", "Learning Partner")).toBe("Added by the pool organiser");
    expect(faqAuthorLabel("partner", "Learning Partner")).toBe("Answered by the Learning Partner");
  });
});

describe("the cap", () => {
  it("is fifteen, and the database trigger is what enforces it", () => {
    expect(MAX_FAQ_ENTRIES).toBe(15);
    const sql = readFileSync(
      join(process.cwd(), "supabase", "migrations", "214_pool_and_class_faq.sql"),
      "utf8",
    );
    expect(sql).toContain("v_count >= 15");
    expect(sql).toContain("pg_advisory_xact_lock");
    expect(sql).toContain("before insert on public.faq_entries");
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  PARITY WITH THE DATABASE
// ═══════════════════════════════════════════════════════════════════════
describe("the TypeScript rules agree with the SQL in migration 214", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase", "migrations", "214_pool_and_class_faq.sql"),
    "utf8",
  );

  /**
   * Pull the pattern out of one `language sql` body. Postgres concatenates
   * adjacent string constants separated by a newline, so the guarantee
   * pattern arrives as several quoted chunks and has to be rejoined.
   *
   * `\y` is Postgres's word boundary; JavaScript spells it `\b`.
   */
  function patternFrom(functionName: string): RegExp {
    const start = sql.indexOf(`create or replace function public.${functionName}`);
    expect(start, `${functionName} is not in the migration`).toBeGreaterThan(-1);
    const end = sql.indexOf("$$;", start);
    const body = sql.slice(start, end);

    const after = body.indexOf("~*");
    expect(after, `${functionName} has no regex match`).toBeGreaterThan(-1);

    const chunks = [...body.slice(after).matchAll(/'((?:[^']|'')*)'/g)].map((m) =>
      m[1]!.replace(/''/g, "'"),
    );
    // The first chunk is the `coalesce(p_text, '')` empty string, which
    // appears BEFORE `~*` — so everything after the operator is pattern.
    const pattern = chunks.join("").replace(/\\y/g, "\\b");
    expect(pattern.length, `${functionName} pattern came out empty`).toBeGreaterThan(20);
    return new RegExp(pattern, "i");
  }

  const sqlMoney = patternFrom("faq_question_is_money_related");
  const sqlGuarantee = patternFrom("faq_outcome_guarantee_flagged");

  it("agrees on every money case", () => {
    for (const [text, expected] of MONEY) {
      expect(sqlMoney.test(text), `SQL disagrees on: ${text}`).toBe(expected);
      expect(isMoneyQuestion(text), `TS disagrees on: ${text}`).toBe(expected);
    }
  });

  it("agrees on every outcome-guarantee case", () => {
    for (const [text, expected] of GUARANTEE) {
      expect(sqlGuarantee.test(text), `SQL disagrees on: ${text}`).toBe(expected);
      expect(mentionsOutcomeGuarantee(text), `TS disagrees on: ${text}`).toBe(expected);
    }
  });

  it("is not vacuous - the extracted patterns actually discriminate", () => {
    // A broken extraction that produced something matching everything (or
    // nothing) would pass both tests above if every case agreed by luck.
    expect(sqlMoney.test("refund")).toBe(true);
    expect(sqlMoney.test("zzz")).toBe(false);
    expect(sqlGuarantee.test("assured rank")).toBe(true);
    expect(sqlGuarantee.test("zzz")).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════
//  THE POSTGRES CONTACT-DETAIL BACKSTOP (migration 216)
// ═══════════════════════════════════════════════════════════════════════
//  216 puts a conservative version of the contact-detail refusal on a
//  trigger over `faq_entries`, because `add_faq_entry` and
//  `update_faq_entry` are `security definer` and anybody with a session
//  can POST straight at PostgREST.
//
//  ⚠️  WHAT THIS BLOCK PROVES AND WHAT IT DOES NOT.
//
//      It lifts the seven patterns out of the migration and runs the
//      migration's OWN corpus through the JavaScript engine. That is real
//      evidence about what the patterns match — above all the negative
//      half, which is the half that matters here: this layer refuses
//      WITHOUT the explanatory sentence, so a false positive is a creator
//      stopped dead with nothing to act on.
//
//      It does NOT prove Postgres accepts them. An ARE that JavaScript
//      happens to parse could still be rejected by Postgres at runtime,
//      and only running the migration shows that. The migration's own
//      `do $$ … $$` probe is what does, and it calls the function on both
//      halves of this same corpus.
//
//      The translation is two substitutions: `\y` (Postgres word
//      boundary) becomes `\b`, and `[:alnum:]` becomes `a-zA-Z0-9`
//      because JavaScript has no POSIX classes.
// ═══════════════════════════════════════════════════════════════════════
describe("the Postgres contact-detail backstop in migration 216", () => {
  const sql216 = readFileSync(
    join(
      process.cwd(),
      "supabase",
      "migrations",
      "216_faq_refuses_contact_details_in_postgres_too.sql",
    ),
    "utf8",
  );

  const patterns = [...sql216.matchAll(/~\*\s*'((?:[^']|'')*)'/g)].map((m) => {
    const pg = m[1]!
      .replace(/''/g, "'")
      // Postgres spells the word boundary \y; JavaScript spells it \b.
      .replace(/\\y/g, "\\b")
      // JavaScript has no POSIX classes. Plain string split/join rather
      // than a regex, so there is no escaping question to get wrong.
      .split("[:alnum:]")
      .join("a-zA-Z0-9");
    return new RegExp(pg, "i");
  });

  const backstop = (text: string) => patterns.some((re) => re.test(text));

  /** The four shapes 216 claims to catch, plus the UPI VPA. */
  const MUST_CATCH = [
    "Just call me on 9876543210 any time before nine",
    "my number is +91 98765 43210",
    "ring 987 654 3210 in the evening",
    "save 09876543210 for the group",
    "write to ravi.upsc@gmail.com and I will send the plan",
    "mail r.k.singh@iitk.ac.in for the reading list",
    "pay to ravi@okaxis before the class",
    "my insta is @ravi_upsc for the daily quiz",
    "follow @bpsc2024wala for the answer keys",
    "join at https://wa.me/919876543210",
    "the group is t.me/bpscprep2026",
    "see instagram.com/ravi_upsc for the schedule",
  ];

  /** Ordinary answers. Every one of these is somebody refused for nothing. */
  const MUST_NOT_CATCH = [
    "the cutoff was 85.5 marks last year",
    "sessions run 7 to 9 pm",
    "BPSC 2024 results are out and we work through both papers",
    "cutoffs were 95 92 88 85 80 over the last five years",
    "we cover 1200 practice questions across 12 weeks",
    "syllabus units 6 7 8 9 10 11 12 are all included",
    "call the helpline 1800 123 4567 if the portal is down",
    "GSTIN 27AAACR5055K1Z5 is on the invoice",
    "Senior engineer @Google, ten years in backend",
    "Marketing on Instagram for small brands is a separate class",
    "Look at me. In the second half we do mock papers.",
    "None at all. We start from the syllabus and build up over the first two sessions.",
    "the fee is per learner and the pool splits it between everybody who joins",
  ];

  it("extracted seven patterns, which is what the migration defines", () => {
    // A failed extraction that produced zero patterns would make every
    // "must not catch" assertion below pass for entirely the wrong reason.
    expect(patterns).toHaveLength(7);
  });

  it("uses the same corpus the migration asserts against", () => {
    // Drift between this corpus and the migration's would leave the unit
    // suite green while the thing it claims to mirror had changed.
    for (const text of [...MUST_CATCH, ...MUST_NOT_CATCH]) {
      expect(sql216, `216 does not probe: ${text}`).toContain(text);
    }
  });

  for (const text of MUST_CATCH) {
    it(`catches: ${text}`, () => {
      expect(backstop(text)).toBe(true);
    });
  }

  for (const text of MUST_NOT_CATCH) {
    it(`leaves alone: ${text}`, () => {
      expect(backstop(text)).toBe(false);
    });
  }

  it("is narrower than the TypeScript rule, on purpose", () => {
    // Recorded as a fact rather than a gap. The scan above the database
    // catches these; Postgres deliberately does not, because each needs
    // judgement about the surrounding sentence and getting it wrong here
    // refuses somebody with no explanation.
    expect(backstop("nine eight seven six five four three two one zero")).toBe(false);
    expect(backstop("ravi dot upsc at gmail dot com")).toBe(false);
    expect(backstop("send it on PhonePe")).toBe(false);
    expect(backstop("you can pay me directly next time")).toBe(false);
  });

  it("is wired as a trigger on the table, not a line in the two RPCs", () => {
    // The whole reason it survives a direct PostgREST POST.
    expect(sql216).toContain("before insert or update on public.faq_entries");
    expect(sql216).toContain("execute function public.enforce_faq_no_contact_details()");
  });

  it("raises a code the API already maps, so it cannot become a silent 500", () => {
    expect(sql216).toContain("raise exception 'CONTACT_DETAILS_NOT_ALLOWED:");
    expect(CODE_STATUS.CONTACT_DETAILS_NOT_ALLOWED).toBe(422);
  });

  it("does not fire on an update that leaves the text alone", () => {
    // `moderate_faq_entry` changes only `review_status`. If this fired on
    // it, an entry written before 216 that happens to carry a number could
    // never be hidden by the safety queue - the one action it most needs.
    expect(sql216).toContain("new.question is distinct from old.question");
    expect(sql216).toContain("if tg_op = 'UPDATE' then");
  });
});
