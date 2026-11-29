/**
 * The eleven diverse personas (owner, 11 Oct 2026), as DATA — one copy, read
 * by the local seed (`scripts/seed-diverse-personas.mjs`, CSV rows on the
 * seed clock), the QA seed (`scripts/qa-seed-diverse-personas.mjs`, audited
 * SQL on the real clock) and the QA logins (`scripts/qa-test-personas.mjs
 * --diverse`). Ids mirror `src/lib/db/mock/ids.ts`.
 *
 * ⚠️  No count or state in any description: seats, "filling fast" and
 *     "starting soon" are calculated, never written. Money is integer paise.
 */
export const ADMIN = "00000000-0000-0000-0000-000000000003";

/** Tracks the three partners teach in. All ship dormant (270, and gym from 003). */
export const DORMANT_TRACKS = ["career_coaching", "personality_development", "gym"];

const learner = (stage, background, goal, vertical, level, goalCode, institution, area) =>
  ({ stage, background, goal, vertical, level, goalCode, institution, area });

export const PEOPLE = [
  {
    key: "kiran", id: "00000000-0000-0000-0000-000000000012", name: "Kiran Mehta", phone: "+919000000018",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("working", "Career coach", "Coach more final-year students", "career_coaching", 4, "skill", "", "Career guidance"),
    partner: {
      credentialId: "0c0c0c0c-0c0c-4c0c-8c0c-000000000020", domain: "career_coaching",
      title: "Certified career coach, 8 years in campus placement",
      bio: "I help final-year students through campus placement: CV reviews, mock interviews and choosing between offers.",
    },
  },
  {
    key: "sneha", id: "00000000-0000-0000-0000-000000000013", name: "Sneha Kapoor", phone: "+919000000019",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("working", "Soft-skills trainer", "Run more interview preparation batches", "personality_development", 4, "skill", "", "Communication"),
    partner: {
      credentialId: "0c0c0c0c-0c0c-4c0c-8c0c-000000000021", domain: "personality_development",
      title: "Certified soft-skills trainer, 6 years of interview preparation",
      bio: "I help students and early-career professionals speak with confidence in interviews, group discussions and presentations.",
    },
  },
  {
    key: "vikas", id: "00000000-0000-0000-0000-000000000014", name: "Vikas Yadav", phone: "+919000000020",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("working", "Fitness trainer", "Train more beginners", "gym", 4, "skill", "", "Physical education"),
    partner: {
      credentialId: "0c0c0c0c-0c0c-4c0c-8c0c-000000000022", domain: "gym",
      title: "Certified personal trainer, 7 years coaching beginners",
      bio: "Strength, stamina and mobility for people who sit all day, starting from where you are.",
    },
  },
  {
    key: "rohan", id: "00000000-0000-0000-0000-000000000015", name: "Rohan Das", phone: "+919000000021",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("graduate", "Final-year BCom student", "Get placed through campus recruitment with career coaching", "career_coaching", 1, "job", "Patna University", "Commerce"),
  },
  {
    key: "pooja", id: "00000000-0000-0000-0000-000000000016", name: "Pooja Singh", phone: "+919000000022",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("graduate", "Final-year BA student", "Build interview confidence before placement season", "personality_development", 1, "job", "", "English Literature"),
  },
  {
    key: "aman", id: "00000000-0000-0000-0000-000000000017", name: "Aman Gupta", phone: "+919000000023",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("working", "Office job, sits all day", "Get fit with a gym routine I can keep", "gym", 1, "other", "", "Accounts"),
  },
  {
    // Interface stays English (CLAUDE.md); a learner's preferred language is data.
    key: "kavya", id: "00000000-0000-0000-0000-000000000018", name: "Kavya Kumari", phone: "+919000000024",
    language: "hi", timezone: "Asia/Kolkata",
    learner: learner("repeat_aspirant", "Hindi-medium graduate from Patna", "Clear BPSC prelims", "bpsc", 2, "exam", "", "History"),
  },
  {
    key: "nisha", id: "00000000-0000-0000-0000-000000000019", name: "Nisha Pandey", phone: "+919000000025",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("class_12", "Class 12 science student", "Clear CUET and the BHU entrance", "cuet", 1, "exam", "", "Science"),
  },
  {
    key: "imran", id: "00000000-0000-0000-0000-00000000001a", name: "Imran Sheikh", phone: "+919000000026",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("graduate", "Works part time, tight budget", "Clear SSC CGL, starting with free classes", "ssc", 1, "exam", "", "General Studies"),
  },
  {
    // An IANA name, never an offset: <SessionTime> renders both zones from it.
    key: "devika", id: "00000000-0000-0000-0000-00000000001b", name: "Devika Menon", phone: "+919000000027",
    language: "en", timezone: "Asia/Dubai",
    learner: learner("working", "Works in Dubai, studies in the evenings", "Clear IBPS PO", "bank_po", 2, "exam", "", "Banking"),
  },
  {
    key: "farhan", id: "00000000-0000-0000-0000-00000000001c", name: "Farhan Ali", phone: "+919000000028",
    language: "en", timezone: "Asia/Kolkata",
    learner: learner("graduate", "Manual tester", "Move into SDET and test automation", "sdet", 2, "career_switch", "", "Software Testing"),
  },
];

export const USERNAMES = PEOPLE.map((p) => p.key);
export const byKey = (key) => {
  const p = PEOPLE.find((x) => x.key === key);
  if (!p) throw new Error(`no diverse persona "${key}"`);
  return p;
};

/** One upcoming class per partner, in the partner's own (dormant) track. `days` is from the clock in use. */
export const CLASSES = [
  {
    id: "11111111-1111-4111-8111-000000000020", mentor: "kiran", vertical: "career_coaching",
    title: "Career coaching for campus placements: CV, interviews and offers",
    description: "How recruiters read a CV, how to answer the questions campus interviews always ask, and how to weigh one offer against another.",
    pricePaise: 49900, language: "en", days: 9, minutes: 90, floor: 3, capacity: 20,
  },
  {
    id: "11111111-1111-4111-8111-000000000021", mentor: "sneha", vertical: "personality_development",
    title: "Interview confidence and self-presentation: personality development",
    description: "Body language, speaking clearly under pressure, and answering \"tell me about yourself\" calmly.",
    pricePaise: 39900, language: "en", days: 12, minutes: 75, floor: 3, capacity: 15,
  },
  {
    id: "11111111-1111-4111-8111-000000000022", mentor: "vikas", vertical: "gym",
    title: "Strength and stamina basics with a certified fitness trainer",
    description: "Bodyweight strength, mobility and a weekly plan you can follow at home or in a gym.",
    pricePaise: 29900, language: "hi", days: 6, minutes: 60, floor: 2, capacity: 12,
  },
];

/** Rohan's pool: the group forms first, then recruits a partner — the shape of the seeded learner-led pools. */
export const POOL = {
  id: "22222222-2222-4222-8222-000000000020", originator: "rohan", vertical: "career_coaching",
  title: "Campus placement career coaching group",
  description: "We are forming the group first, then asking a career coach to take it.",
  perLearnerPaise: 40000, viabilityPaise: 120000, floor: 3, days: 21,
};
export const POOL_MEMBERS = [
  { user: "rohan", invitedBy: null, depth: 0 },
  { user: "pooja", invitedBy: "rohan", depth: 1 },
];
