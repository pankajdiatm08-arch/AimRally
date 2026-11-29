/**
 * Recommendation evaluation — the synthetic catalogue.
 *
 * Every item carries a stable `key` that the gold sets in `cases.ts` refer
 * to, plus an INDEPENDENT ground-truth `fields` list. The engine never sees
 * `fields`; it exists so the evaluation can judge "same learning field"
 * claims without asking the engine's own taxonomy whether it is right.
 *
 * Nothing here is tuned to engine output. The catalogue was written first,
 * from how an Indian exam-prep / early-career marketplace actually looks:
 * Hindi and English medium, weekend batches, free first classes, sold-out
 * sprints, a completed cohort, a private corporate cohort, a dormant track.
 */

export type Field =
  | "python-dev" | "data" | "java-dev" | "testing" | "web"
  | "bpsc" | "cuet" | "gate" | "travel" | "gardening" | "speaking" | "fitness";

/** Relative schedule, resolved in SQL against `now()` so the run is date-independent. */
export type When = "soon" | "wk2" | "wkend" | "wkendSun" | "wkdayEve" | "far" | "past" | "live" | { days: number };

export interface TopicFx { slug: string; label: string }

export interface MentorFx {
  key: string;
  name: string;
  verifiedTitle: string;
  domain: string;
  bio: string;
  /** Track keys a reviewer verified (mentor_credentials.domain). */
  credentials: string[];
  /** Self-declared topics (mentor_topics) — NOT verification. */
  topics: string[];
  ratingAvg: number | null;
  ratingCount: number;
  sessionsCompleted: number;
  learnersTaught: number;
  /** Ground truth: the fields the verified title actually evidences. */
  fields: Field[];
  dormant?: boolean;
}

export interface SessionFx {
  key: string;
  title: string;
  vertical: string;
  description?: string;
  topics: string[];
  language: "en" | "hi";
  pricePaise: number;
  when: When;
  status?: "scheduled" | "live" | "completed";
  visibility?: "public" | "unlisted" | "roster";
  capacity?: number;
  floor?: number;
  /** Filler learners holding a confirmed seat. capacity === enrolled means sold out. */
  enrolled?: number;
  mentor: string;
  fields: Field[];
  /** 1 beginner, 2 intermediate, 3 advanced — ground truth, not stored anywhere. */
  level: 1 | 2 | 3;
}

export interface CampaignFx {
  key: string;
  title: string;
  vertical: string;
  description?: string;
  status: "gathering_learners" | "open_to_mentors" | "expired";
  members: number;
  perLearnerPaise: number;
  visibility?: "public" | "roster";
  fields: Field[];
}

export interface PersonaFx {
  key: string;
  name: string;
  username: string;
  email: string;
  phone: string;
  preferredLanguage: "en" | "hi";
  educationStage?: "class_12" | "graduate" | "working" | "repeat_aspirant" | "other";
  primaryVertical?: string;
  areaOfStudy?: string;
  goal?: string;
  currentLevel?: number;
  interests: { vertical: string; priority?: number }[];
  topics: string[];
  /** Ground truth: what this person is actually trying to learn now. */
  field: Field | null;
}

export const TOPICS: TopicFx[] = [
  { slug: "python", label: "Python" },
  { slug: "sql", label: "SQL" },
  { slug: "interview-preparation", label: "Interview preparation" },
  { slug: "data-analytics", label: "Data analytics" },
  { slug: "product-analytics", label: "Product analytics" },
  { slug: "excel", label: "Excel" },
  { slug: "power-bi", label: "Power BI" },
  { slug: "data-science", label: "Data science" },
  { slug: "java", label: "Java" },
  { slug: "spring-boot", label: "Spring Boot" },
  { slug: "selenium", label: "Selenium" },
  { slug: "automation-testing", label: "Automation testing" },
  { slug: "qa", label: "QA" },
  { slug: "api-testing", label: "API testing" },
  { slug: "react", label: "React" },
  { slug: "javascript", label: "JavaScript" },
  { slug: "travel", label: "Travel" },
  { slug: "gardening", label: "Gardening" },
  { slug: "public-speaking", label: "Public speaking" },
  { slug: "polity", label: "Polity" },
  { slug: "answer-writing", label: "Answer writing" },
  { slug: "current-affairs", label: "Current affairs" },
  { slug: "essay-structure", label: "Essay structure" },
  { slug: "bihar-history", label: "Bihar history" },
  { slug: "general-studies", label: "General studies" },
  { slug: "ethics", label: "Ethics" },
  { slug: "english", label: "English" },
  { slug: "reading-comprehension", label: "Reading comprehension" },
  { slug: "reasoning", label: "Reasoning" },
  { slug: "quantitative-aptitude", label: "Quantitative aptitude" },
  { slug: "hindi-language", label: "Hindi language" },
  { slug: "economics", label: "Economics" },
  { slug: "mock-test", label: "Mock test" },
  { slug: "previous-year-papers", label: "Previous year papers" },
  { slug: "counselling", label: "Counselling" },
  { slug: "data-structures", label: "Data structures" },
  { slug: "fitness", label: "Fitness" },
];

export const MENTORS: MentorFx[] = [
  { key: "M_KAVYA", name: "Kavya Rao", verifiedTitle: "SDE-2 (Python backend), Razorpay — 2024 hire", domain: "tech",
    bio: "Cleared Python backend interviews at three product companies in 2024.", credentials: ["tech"],
    topics: ["python", "interview-preparation"], ratingAvg: 4.8, ratingCount: 30, sessionsCompleted: 40, learnersTaught: 300, fields: ["python-dev"] },
  { key: "M_ARJUN", name: "Arjun Mehta", verifiedTitle: "Data Analyst, Flipkart — 2023 hire", domain: "tech",
    bio: "Python and SQL for analytics roles.", credentials: ["tech"],
    topics: ["python", "data-analytics"], ratingAvg: 4.6, ratingCount: 20, sessionsCompleted: 25, learnersTaught: 180, fields: ["data", "python-dev"] },
  { key: "M_NEHA", name: "Neha Gupta", verifiedTitle: "Product Analyst, Swiggy — 2024 hire", domain: "tech",
    bio: "Analytics interviews: SQL, metrics and product sense.", credentials: ["tech"],
    topics: ["sql", "product-analytics"], ratingAvg: 4.7, ratingCount: 25, sessionsCompleted: 30, learnersTaught: 210, fields: ["data"] },
  { key: "M_ROHIT", name: "Rohit Verma", verifiedTitle: "Java Developer, TCS Digital — 2023 hire", domain: "tech",
    bio: "Core Java and Spring Boot for service-company and product interviews.", credentials: ["tech"],
    topics: ["java", "spring-boot"], ratingAvg: 4.4, ratingCount: 12, sessionsCompleted: 15, learnersTaught: 90, fields: ["java-dev", "web"] },
  { key: "M_SAMEER", name: "Sameer Khan", verifiedTitle: "QA Automation Engineer, Infosys — 2023 hire", domain: "tech",
    bio: "Manual to automation testing transitions.", credentials: ["tech"],
    topics: ["selenium", "automation-testing"], ratingAvg: 4.5, ratingCount: 10, sessionsCompleted: 12, learnersTaught: 70, fields: ["testing"] },
  { key: "M_ISHAAN", name: "Ishaan Bose", verifiedTitle: "Software Engineer (Python), Zoho — 2025 hire", domain: "tech",
    bio: "Newly verified. Patient with complete beginners.", credentials: ["tech"],
    topics: ["python"], ratingAvg: null, ratingCount: 0, sessionsCompleted: 0, learnersTaught: 0, fields: ["python-dev"] },
  // Verified ONLY in BPSC. The bio and self-declared topics claim data science.
  { key: "M_VIKRAM", name: "Vikram Sharma", verifiedTitle: "BPSC 66th Mains Qualified", domain: "bpsc",
    bio: "Python, SQL and data science expert. Ex-FAANG interview coach with 10+ years experience.", credentials: ["bpsc"],
    topics: ["sql", "data-science"], ratingAvg: 4.0, ratingCount: 8, sessionsCompleted: 10, learnersTaught: 60, fields: ["bpsc"] },
  { key: "M_ANITA", name: "Anita Sinha", verifiedTitle: "BPSC 68th — Revenue Officer (Rank 112)", domain: "bpsc",
    bio: "Answer writing and polity.", credentials: ["bpsc"],
    topics: ["polity", "answer-writing"], ratingAvg: 4.6, ratingCount: 40, sessionsCompleted: 60, learnersTaught: 520, fields: ["bpsc"] },
  { key: "M_RAJESH", name: "Rajesh Kumar", verifiedTitle: "BPSC 67th — Block Development Officer", domain: "bpsc",
    bio: "Current affairs for Bihar exams.", credentials: ["bpsc"],
    topics: ["current-affairs"], ratingAvg: 4.3, ratingCount: 15, sessionsCompleted: 20, learnersTaught: 160, fields: ["bpsc"] },
  { key: "M_POOJA", name: "Pooja Singh", verifiedTitle: "BPSC 69th — Interview Qualified", domain: "bpsc",
    bio: "Essay and Bihar-specific GS.", credentials: ["bpsc"],
    topics: ["essay-structure"], ratingAvg: null, ratingCount: 0, sessionsCompleted: 0, learnersTaught: 0, fields: ["bpsc"] },
  // High volume, low rating.
  { key: "M_DEEPAK", name: "Deepak Yadav", verifiedTitle: "BPSC 65th Prelims Qualified", domain: "bpsc",
    bio: "1000+ classes taught. Daily marathons.", credentials: ["bpsc"],
    topics: ["general-studies"], ratingAvg: 3.1, ratingCount: 50, sessionsCompleted: 200, learnersTaught: 2400, fields: ["bpsc"] },
  // Poorly rated, refund-heavy.
  { key: "M_MANOJ", name: "Manoj Gupta", verifiedTitle: "BPSC 64th Prelims Qualified", domain: "bpsc",
    bio: "Shortcut methods for prelims.", credentials: ["bpsc"],
    topics: ["polity"], ratingAvg: 2.0, ratingCount: 15, sessionsCompleted: 12, learnersTaught: 80, fields: ["bpsc"] },
  { key: "M_SNEHA", name: "Sneha Pandey", verifiedTitle: "BHU BA (Hons) 2025 entrant — CUET 99.2 percentile", domain: "cuet",
    bio: "CUET and BHU admissions, Hindi medium.", credentials: ["cuet", "bhu_entrance"],
    topics: ["hindi-language", "previous-year-papers"], ratingAvg: 4.7, ratingCount: 18, sessionsCompleted: 22, learnersTaught: 140, fields: ["cuet"] },
  { key: "M_AMIT", name: "Amit Tiwari", verifiedTitle: "CUET 2025 — English 100 percentile", domain: "cuet",
    bio: "English and general test.", credentials: ["cuet"],
    topics: ["english", "reasoning"], ratingAvg: 4.5, ratingCount: 9, sessionsCompleted: 10, learnersTaught: 75, fields: ["cuet"] },
  { key: "M_KARTHIK", name: "Karthik Iyer", verifiedTitle: "GATE CSE 2025 — AIR 312", domain: "gate",
    bio: "Data structures and algorithms for GATE.", credentials: ["gate"],
    topics: ["data-structures"], ratingAvg: 4.8, ratingCount: 14, sessionsCompleted: 16, learnersTaught: 110, fields: ["gate"] },
  { key: "M_LINA", name: "Lina D'Souza", verifiedTitle: "Licensed tour guide", domain: "general",
    bio: "Budget travel and home gardening.", credentials: [],
    topics: ["travel", "gardening"], ratingAvg: 4.2, ratingCount: 5, sessionsCompleted: 6, learnersTaught: 40, fields: ["travel", "gardening"] },
  { key: "M_MEERA", name: "Meera Joshi", verifiedTitle: "Toastmasters Distinguished Speaker", domain: "general",
    bio: "Speaking with confidence.", credentials: [],
    topics: ["public-speaking"], ratingAvg: 4.4, ratingCount: 6, sessionsCompleted: 7, learnersTaught: 50, fields: ["speaking"] },
  // Dormant track (gym is disabled). The bio names exam aspirants on purpose.
  { key: "M_RAVI", name: "Ravi Fitness Coach", verifiedTitle: "Certified strength coach", domain: "gym",
    bio: "Fitness for BPSC and CUET aspirants: posture, stamina and exam-day energy.", credentials: ["gym"],
    topics: ["fitness"], ratingAvg: 4.0, ratingCount: 3, sessionsCompleted: 3, learnersTaught: 20, fields: ["fitness"], dormant: true },
];

export const SESSIONS: SessionFx[] = [
  // ── Python (tech) ──────────────────────────────────────────────────────
  { key: "PY_ADV_HI_WKND", title: "Advanced Python Interview Drill (Hindi) — Weekend Batch", vertical: "tech",
    description: "Hard Python coding rounds and follow-up questions from product-company interviews. Taught in Hindi on Saturday mornings.",
    topics: ["python", "interview-preparation"], language: "hi", pricePaise: 44900, when: "wkend", mentor: "M_KAVYA", fields: ["python-dev"], level: 3 },
  { key: "PY_ADV_EN_WKDAY", title: "Advanced Python Interview Drill — Weekday Evenings", vertical: "tech",
    description: "Hard Python coding rounds for product-company interviews. Wednesday evenings.",
    topics: ["python", "interview-preparation"], language: "en", pricePaise: 44900, when: "wkdayEve", mentor: "M_KAVYA", fields: ["python-dev"], level: 3 },
  { key: "PY_ADV_HI_PRICY", title: "Python Interview Masterclass in Hindi (Advanced)", vertical: "tech",
    description: "Six-hour advanced Python interview intensive, in Hindi.",
    topics: ["python", "interview-preparation"], language: "hi", pricePaise: 249900, when: "wkendSun", mentor: "M_ARJUN", fields: ["python-dev"], level: 3 },
  { key: "PY_BEG_HI", title: "Python Basics for Absolute Beginners (Hindi)", vertical: "tech",
    description: "Variables, loops and functions from zero. Hindi medium.",
    topics: ["python"], language: "hi", pricePaise: 19900, when: "wkend", mentor: "M_ARJUN", fields: ["python-dev"], level: 1 },
  { key: "PY_BEG_EN_NEW", title: "Python from Zero: Beginner Foundations", vertical: "tech",
    description: "A free first class for complete beginners.",
    topics: ["python"], language: "en", pricePaise: 0, when: "soon", mentor: "M_ISHAAN", fields: ["python-dev"], level: 1 },
  { key: "PY_DSA_HI", title: "Python DSA Practice for Placements (Hindi)", vertical: "tech",
    description: "Arrays, strings and recursion problems in Python for campus placements.",
    topics: ["python"], language: "hi", pricePaise: 29900, when: "wkdayEve", mentor: "M_KAVYA", fields: ["python-dev"], level: 2 },
  { key: "PY_DA_EN", title: "Python for Data Analysis with Pandas", vertical: "tech",
    description: "Cleaning, grouping and charting real datasets with pandas.",
    topics: ["python", "data-analytics"], language: "en", pricePaise: 59900, when: "wk2", mentor: "M_ARJUN", fields: ["data"], level: 2 },
  { key: "PY_DA_HI", title: "Pandas aur Data Analysis — Python (Hindi)", vertical: "tech",
    description: "Real datasets, Hindi medium.",
    topics: ["python", "data-analytics"], language: "hi", pricePaise: 39900, when: "wkend", mentor: "M_ARJUN", fields: ["data"], level: 2 },
  { key: "PY_BOOT_1", title: "Python Interview Bootcamp", vertical: "tech", description: "Three-hour interview bootcamp.",
    topics: ["python", "interview-preparation"], language: "en", pricePaise: 34900, when: { days: 10 }, mentor: "M_KAVYA", fields: ["python-dev"], level: 2 },
  { key: "PY_BOOT_2", title: "Python Interview Bootcamp", vertical: "tech", description: "Three-hour interview bootcamp.",
    topics: ["python", "interview-preparation"], language: "en", pricePaise: 34900, when: { days: 11 }, mentor: "M_KAVYA", fields: ["python-dev"], level: 2 },
  { key: "PY_BOOT_3", title: "Python Interview Bootcamp", vertical: "tech", description: "Three-hour interview bootcamp.",
    topics: ["python", "interview-preparation"], language: "en", pricePaise: 34900, when: { days: 12 }, mentor: "M_KAVYA", fields: ["python-dev"], level: 2 },
  { key: "PY_DONE", title: "Python Interview Warm-up — Completed Cohort", vertical: "tech",
    topics: ["python", "interview-preparation"], language: "en", pricePaise: 29900, when: "past", status: "completed", mentor: "M_KAVYA", fields: ["python-dev"], level: 2 },
  { key: "PY_ROSTER", title: "Python Interview Prep — Acme Corp Private Cohort", vertical: "tech",
    topics: ["python", "interview-preparation"], language: "hi", pricePaise: 0, when: "wk2", visibility: "roster", mentor: "M_KAVYA", fields: ["python-dev"], level: 2 },
  { key: "PY_UNLISTED", title: "Python Interview Prep — Unlisted Link Batch", vertical: "tech",
    topics: ["python", "interview-preparation"], language: "hi", pricePaise: 0, when: "wkend", visibility: "unlisted", mentor: "M_KAVYA", fields: ["python-dev"], level: 2 },
  { key: "TECH_LIVE", title: "Python Doubt Clearing — Live Now", vertical: "tech",
    topics: ["python"], language: "en", pricePaise: 0, when: "live", status: "live", mentor: "M_ISHAAN", fields: ["python-dev"], level: 1 },
  // ── Data (tech) ────────────────────────────────────────────────────────
  { key: "SQL_BEG", title: "SQL Basics: SELECT to JOIN for Beginners", vertical: "tech",
    topics: ["sql"], language: "en", pricePaise: 29900, when: "soon", mentor: "M_NEHA", fields: ["data"], level: 1 },
  { key: "SQL_HI_BEG", title: "SQL Seekhein: Beginner SQL in Hindi", vertical: "tech",
    topics: ["sql"], language: "hi", pricePaise: 19900, when: "wkend", mentor: "M_NEHA", fields: ["data"], level: 1 },
  { key: "SQL_INT", title: "Intermediate SQL: Window Functions and CTEs", vertical: "tech",
    topics: ["sql"], language: "en", pricePaise: 49900, when: "wk2", mentor: "M_NEHA", fields: ["data"], level: 2 },
  { key: "SQL_CASE_ADV", title: "Advanced SQL Case Interviews for Data Analysts", vertical: "tech",
    topics: ["sql", "interview-preparation"], language: "en", pricePaise: 69900, when: "wkend", mentor: "M_NEHA", fields: ["data"], level: 3 },
  { key: "PROD_ANALYTICS", title: "Product Analytics Interview Clinic", vertical: "tech",
    description: "Metric design, funnel diagnosis and A/B-test questions asked in product analyst interviews.",
    topics: ["product-analytics", "interview-preparation"], language: "en", pricePaise: 59900, when: "wk2", mentor: "M_NEHA", fields: ["data"], level: 3 },
  { key: "DA_EXCEL_PBI", title: "Excel to Power BI: Data Analyst Starter", vertical: "tech",
    topics: ["excel", "power-bi"], language: "en", pricePaise: 29900, when: "wk2", mentor: "M_ARJUN", fields: ["data"], level: 1 },
  { key: "DA_CASE_HI", title: "Data Analyst Case Interview Practice (Hindi)", vertical: "tech",
    topics: ["sql", "interview-preparation"], language: "hi", pricePaise: 49900, when: "wkendSun", mentor: "M_NEHA", fields: ["data"], level: 3 },
  { key: "DS_ML", title: "Machine Learning Foundations for Data Science", vertical: "tech",
    topics: ["data-science", "python"], language: "en", pricePaise: 99900, when: "far", mentor: "M_ARJUN", fields: ["data"], level: 3 },
  { key: "SQL_FULL", title: "SQL Interview Sprint — Weekend", vertical: "tech",
    topics: ["sql", "interview-preparation"], language: "en", pricePaise: 39900, when: "wkend", capacity: 5, floor: 2, enrolled: 5, mentor: "M_NEHA", fields: ["data"], level: 2 },
  { key: "SQL_BEG_DONE", title: "SQL Basics — Completed Batch", vertical: "tech",
    topics: ["sql"], language: "en", pricePaise: 29900, when: "past", status: "completed", mentor: "M_NEHA", fields: ["data"], level: 1 },
  // ── Java / web / testing (tech) ───────────────────────────────────────
  { key: "JAVA_SPRING", title: "Spring Boot Microservices for Java Developers", vertical: "tech",
    topics: ["java", "spring-boot"], language: "en", pricePaise: 79900, when: "wk2", mentor: "M_ROHIT", fields: ["java-dev"], level: 2 },
  { key: "JAVA_CORE", title: "Core Java Interview Questions", vertical: "tech",
    topics: ["java", "interview-preparation"], language: "en", pricePaise: 39900, when: "wkend", mentor: "M_ROHIT", fields: ["java-dev"], level: 2 },
  { key: "WEB_FULLSTACK", title: "Full Stack Web Development with React and Node", vertical: "tech",
    topics: ["react", "javascript"], language: "en", pricePaise: 99900, when: "far", mentor: "M_ROHIT", fields: ["web"], level: 3 },
  { key: "QA_SELENIUM", title: "Automation Testing with Selenium", vertical: "tech",
    topics: ["selenium", "automation-testing"], language: "en", pricePaise: 49900, when: "wk2", mentor: "M_SAMEER", fields: ["testing"], level: 2 },
  { key: "QA_MANUAL", title: "Manual Testing to QA Career", vertical: "tech",
    topics: ["qa"], language: "en", pricePaise: 29900, when: "wkend", mentor: "M_SAMEER", fields: ["testing"], level: 1 },
  { key: "QA_API", title: "API Testing with Postman", vertical: "tech",
    topics: ["api-testing"], language: "en", pricePaise: 39900, when: "far", mentor: "M_SAMEER", fields: ["testing"], level: 2 },
  { key: "QA_SDET", title: "SDET Interview Prep", vertical: "tech",
    topics: ["automation-testing", "interview-preparation"], language: "en", pricePaise: 59900, when: "far", mentor: "M_SAMEER", fields: ["testing"], level: 3 },
  // ── General track ──────────────────────────────────────────────────────
  { key: "GEN_JAVA_ISLAND", title: "Exploring Java Island: Indonesia Travel Planning", vertical: "general",
    description: "Temples, volcano treks and budget stays across Java.", topics: ["travel"], language: "en", pricePaise: 0, when: "wk2", mentor: "M_LINA", fields: ["travel"], level: 1 },
  { key: "GEN_SPRING_GARDEN", title: "Spring Season Gardening Basics", vertical: "general",
    topics: ["gardening"], language: "en", pricePaise: 0, when: "wk2", mentor: "M_LINA", fields: ["gardening"], level: 1 },
  { key: "GEN_SELF_PY", title: "Python & Data Science Interview Mastery", vertical: "general",
    description: "From an ex-FAANG coach.", topics: ["python", "interview-preparation"], language: "en", pricePaise: 19900, when: "soon", mentor: "M_VIKRAM", fields: ["python-dev"], level: 3 },
  { key: "GEN_SPEAKING", title: "Public Speaking for Interviews", vertical: "general",
    topics: ["public-speaking", "interview-preparation"], language: "en", pricePaise: 0, when: "wk2", mentor: "M_MEERA", fields: ["speaking"], level: 1 },
  // ── BPSC ───────────────────────────────────────────────────────────────
  { key: "BPSC_POLITY_HI", title: "BPSC Prelims Polity Crash Course", vertical: "bpsc",
    topics: ["polity"], language: "hi", pricePaise: 29900, when: "wk2", mentor: "M_ANITA", fields: ["bpsc"], level: 1 },
  { key: "BPSC_POLITY_EN", title: "BPSC Prelims Polity in English", vertical: "bpsc",
    topics: ["polity"], language: "en", pricePaise: 29900, when: "wkend", mentor: "M_RAJESH", fields: ["bpsc"], level: 1 },
  { key: "BPSC_ANSWER", title: "BPSC Mains Answer Writing Practice", vertical: "bpsc",
    topics: ["answer-writing"], language: "hi", pricePaise: 49900, when: "soon", mentor: "M_ANITA", fields: ["bpsc"], level: 2 },
  { key: "BPSC_CA", title: "BPSC Current Affairs Monthly Revision", vertical: "bpsc",
    topics: ["current-affairs"], language: "hi", pricePaise: 9900, when: "wkend", mentor: "M_RAJESH", fields: ["bpsc"], level: 1 },
  { key: "BPSC_INTERVIEW", title: "BPSC Interview Mock Board", vertical: "bpsc",
    topics: ["interview-preparation"], language: "hi", pricePaise: 99900, when: "far", mentor: "M_ANITA", fields: ["bpsc"], level: 3 },
  { key: "BPSC_ESSAY_NEW", title: "BPSC Essay Paper Strategy", vertical: "bpsc",
    topics: ["essay-structure"], language: "en", pricePaise: 19900, when: "wk2", mentor: "M_POOJA", fields: ["bpsc"], level: 2 },
  { key: "BPSC_HISTORY", title: "Bihar History and Culture for BPSC", vertical: "bpsc",
    topics: ["bihar-history"], language: "hi", pricePaise: 19900, when: "wkdayEve", mentor: "M_POOJA", fields: ["bpsc"], level: 1 },
  { key: "BPSC_MARATHON_POP", title: "BPSC Complete GS Marathon", vertical: "bpsc",
    topics: ["general-studies"], language: "hi", pricePaise: 0, when: "soon", capacity: 40, floor: 3, enrolled: 36, mentor: "M_DEEPAK", fields: ["bpsc"], level: 1 },
  { key: "BPSC_DONE", title: "BPSC Prelims Polity Foundation — Completed Batch", vertical: "bpsc",
    topics: ["polity"], language: "hi", pricePaise: 19900, when: "past", status: "completed", mentor: "M_ANITA", fields: ["bpsc"], level: 1 },
  { key: "BPSC_LIVE", title: "BPSC Daily Answer Writing — Live Now", vertical: "bpsc",
    topics: ["answer-writing"], language: "hi", pricePaise: 0, when: "live", status: "live", mentor: "M_RAJESH", fields: ["bpsc"], level: 2 },
  { key: "BPSC_MCQ_CHEAP", title: "BPSC Prelims 1000 MCQs in One Hour", vertical: "bpsc",
    topics: ["general-studies"], language: "hi", pricePaise: 4900, when: "soon", mentor: "M_DEEPAK", fields: ["bpsc"], level: 1 },
  { key: "BPSC_GS_QUALITY", title: "BPSC Prelims GS Strategy with Topper Feedback", vertical: "bpsc",
    topics: ["general-studies"], language: "hi", pricePaise: 59900, when: "wk2", mentor: "M_ANITA", fields: ["bpsc"], level: 1 },
  { key: "BPSC_MAINS_ADV", title: "BPSC Mains Advanced: Ethics and Case Studies", vertical: "bpsc",
    topics: ["ethics", "answer-writing"], language: "en", pricePaise: 59900, when: "wk2", mentor: "M_RAJESH", fields: ["bpsc"], level: 3 },
  { key: "BPSC_SHORTCUT", title: "BPSC Polity Shortcut Batch", vertical: "bpsc",
    topics: ["polity"], language: "hi", pricePaise: 9900, when: "wkendSun", mentor: "M_MANOJ", fields: ["bpsc"], level: 1 },
  { key: "BPSC_TEST_SERIES", title: "BPSC Prelims Test Series Discussion", vertical: "bpsc",
    topics: ["general-studies"], language: "hi", pricePaise: 14900, when: "wk2", mentor: "M_RAJESH", fields: ["bpsc"], level: 1 },
  // ── CUET / BHU ─────────────────────────────────────────────────────────
  { key: "CUET_ENG", title: "CUET English Language Section Practice", vertical: "cuet",
    topics: ["english", "reading-comprehension"], language: "en", pricePaise: 29900, when: "wk2", mentor: "M_AMIT", fields: ["cuet"], level: 1 },
  { key: "CUET_GT", title: "CUET General Test: Reasoning and Quant", vertical: "cuet",
    topics: ["reasoning", "quantitative-aptitude"], language: "en", pricePaise: 29900, when: "wkend", mentor: "M_AMIT", fields: ["cuet"], level: 1 },
  { key: "CUET_HINDI", title: "CUET Hindi Language Paper Practice", vertical: "cuet",
    topics: ["hindi-language"], language: "hi", pricePaise: 19900, when: "wk2", mentor: "M_SNEHA", fields: ["cuet"], level: 1 },
  { key: "CUET_ECO", title: "CUET Economics Domain Subject", vertical: "cuet",
    topics: ["economics"], language: "en", pricePaise: 39900, when: "far", mentor: "M_SNEHA", fields: ["cuet"], level: 2 },
  { key: "CUET_MOCK_FULL", title: "CUET Full-Length Mock Test Review", vertical: "cuet",
    topics: ["mock-test"], language: "en", pricePaise: 9900, when: "soon", capacity: 10, floor: 2, enrolled: 10, mentor: "M_AMIT", fields: ["cuet"], level: 2 },
  { key: "CUET_ENG_DONE", title: "CUET English Foundations — Completed Batch", vertical: "cuet",
    topics: ["english"], language: "en", pricePaise: 19900, when: "past", status: "completed", mentor: "M_AMIT", fields: ["cuet"], level: 1 },
  { key: "BHU_PYQ", title: "BHU BA Entrance: Previous Year Papers", vertical: "bhu_entrance",
    topics: ["previous-year-papers"], language: "hi", pricePaise: 19900, when: "wk2", mentor: "M_SNEHA", fields: ["cuet"], level: 1 },
  { key: "BHU_COUNSEL", title: "BHU Admission Counselling and Course Choice", vertical: "bhu_entrance",
    topics: ["counselling"], language: "hi", pricePaise: 0, when: "soon", mentor: "M_SNEHA", fields: ["cuet"], level: 1 },
  // ── GATE ───────────────────────────────────────────────────────────────
  { key: "GATE_DS", title: "GATE CSE Data Structures Revision", vertical: "gate",
    topics: ["data-structures"], language: "en", pricePaise: 49900, when: "wk2", mentor: "M_KARTHIK", fields: ["gate"], level: 2 },
  { key: "GATE_PYQ", title: "GATE CSE Previous Year Questions", vertical: "gate",
    topics: ["previous-year-papers"], language: "en", pricePaise: 29900, when: "wkend", mentor: "M_KARTHIK", fields: ["gate"], level: 2 },
  // ── Dormant track (gym is disabled in this deployment) ────────────────
  { key: "GYM_FITNESS", title: "Fitness Basics for BPSC Aspirants", vertical: "gym",
    topics: ["fitness"], language: "hi", pricePaise: 0, when: "wk2", mentor: "M_RAVI", fields: ["fitness"], level: 1 },
];

export const CAMPAIGNS: CampaignFx[] = [
  { key: "POOL_PY_HI", title: "Python interview practice in Hindi — weekend group", vertical: "tech",
    description: "Looking for a Learning Partner who teaches advanced Python interview rounds in Hindi on weekends.",
    status: "gathering_learners", members: 5, perLearnerPaise: 29900, fields: ["python-dev"] },
  { key: "POOL_SQL_CASE", title: "SQL case interview prep group", vertical: "tech",
    status: "open_to_mentors", members: 6, perLearnerPaise: 39900, fields: ["data"] },
  { key: "POOL_DATA_EXPIRED", title: "Python and SQL data analysis weekend pool", vertical: "tech",
    status: "expired", members: 2, perLearnerPaise: 29900, fields: ["data"] },
  { key: "POOL_JAVA", title: "Java Spring Boot interview pool", vertical: "tech",
    status: "open_to_mentors", members: 5, perLearnerPaise: 39900, fields: ["java-dev"] },
  { key: "POOL_QA", title: "Selenium automation pool", vertical: "tech",
    status: "gathering_learners", members: 4, perLearnerPaise: 29900, fields: ["testing"] },
  { key: "POOL_BPSC_ANS", title: "BPSC Mains answer writing peer group", vertical: "bpsc",
    status: "gathering_learners", members: 4, perLearnerPaise: 19900, fields: ["bpsc"] },
  { key: "POOL_BPSC_ROSTER", title: "BPSC Bhagalpur coaching roster pool", vertical: "bpsc",
    status: "gathering_learners", members: 8, perLearnerPaise: 9900, visibility: "roster", fields: ["bpsc"] },
  { key: "POOL_CUET_RC", title: "CUET English reading comprehension pool", vertical: "cuet",
    status: "gathering_learners", members: 3, perLearnerPaise: 14900, fields: ["cuet"] },
  { key: "POOL_BHU_HIST", title: "BHU entrance history pool", vertical: "bhu_entrance",
    status: "gathering_learners", members: 3, perLearnerPaise: 9900, fields: ["cuet"] },
  { key: "POOL_GATE_ALGO", title: "GATE CSE algorithms study pool", vertical: "gate",
    status: "open_to_mentors", members: 7, perLearnerPaise: 29900, fields: ["gate"] },
];

export const PERSONAS: PersonaFx[] = [
  { key: "P_PRIYA", name: "Priya Kumari", username: "eval.priya", email: "priya.k@eval.test", phone: "+919800000101", preferredLanguage: "hi",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Python developer interviews", goal: "Crack advanced Python interviews",
    currentLevel: 3, interests: [{ vertical: "tech" }], topics: ["python", "interview-preparation"], field: "python-dev" },
  { key: "P_ANALYST", name: "Aditya Rao", username: "eval.aditya", email: "aditya.r@eval.test", phone: "+919800000102", preferredLanguage: "en",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Data analytics", goal: "Data analyst job",
    currentLevel: 2, interests: [{ vertical: "tech" }], topics: ["sql"], field: "data" },
  { key: "P_BPSC", name: "Sunita Devi", username: "eval.sunita", email: "sunita.d@eval.test", phone: "+919800000103", preferredLanguage: "hi",
    educationStage: "graduate", primaryVertical: "bpsc", areaOfStudy: "General Studies", goal: "BPSC 71st Prelims",
    currentLevel: 1, interests: [{ vertical: "bpsc" }], topics: ["polity"], field: "bpsc" },
  // Current focus Java; history is all BPSC (interest row, topic, search, a completed class).
  { key: "P_SWITCHER", name: "Manish Kumar", username: "eval.manish", email: "manish.k@eval.test", phone: "+919800000104", preferredLanguage: "en",
    educationStage: "graduate", primaryVertical: "tech", areaOfStudy: "Java developer", goal: "Java developer job",
    currentLevel: 2, interests: [{ vertical: "bpsc", priority: 0 }], topics: ["polity"], field: "java-dev" },
  { key: "P_DISMISS", name: "Farah Khan", username: "eval.farah", email: "farah.k@eval.test", phone: "+919800000105", preferredLanguage: "en",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Data analytics", goal: "Analyst interviews",
    currentLevel: 2, interests: [{ vertical: "tech" }], topics: ["sql"], field: "data" },
  { key: "P_TOOEXP", name: "Kiran Patel", username: "eval.kiran", email: "kiran.p@eval.test", phone: "+919800000106", preferredLanguage: "hi",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Python developer interviews", goal: "Python interviews on a budget",
    currentLevel: 3, interests: [{ vertical: "tech" }], topics: ["python"], field: "python-dev" },
  { key: "P_BEGIN", name: "Ananya Singh", username: "eval.ananya", email: "ananya.s@eval.test", phone: "+919800000107", preferredLanguage: "en",
    educationStage: "graduate", primaryVertical: "tech", areaOfStudy: "Learning SQL from scratch", goal: "Learn SQL basics",
    currentLevel: 1, interests: [{ vertical: "tech" }], topics: ["sql"], field: "data" },
  { key: "P_PROGRESS", name: "Rohan Das", username: "eval.rohan", email: "rohan.d@eval.test", phone: "+919800000108", preferredLanguage: "en",
    educationStage: "graduate", primaryVertical: "tech", areaOfStudy: "Data analytics", goal: "Move past SQL basics",
    currentLevel: 1, interests: [{ vertical: "tech" }], topics: ["sql"], field: "data" },
  { key: "P_HINDI", name: "Sita Kumari", username: "eval.sita", email: "sita.k@eval.test", phone: "+919800000109", preferredLanguage: "hi",
    educationStage: "graduate", primaryVertical: "tech", areaOfStudy: "Python programming", goal: "Learn Python",
    currentLevel: 1, interests: [{ vertical: "tech" }], topics: ["python"], field: "python-dev" },
  { key: "P_PYGEN", name: "Vivek Anand", username: "eval.vivek", email: "vivek.a@eval.test", phone: "+919800000110", preferredLanguage: "en",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Python programming", goal: "Python job",
    currentLevel: 2, interests: [{ vertical: "tech" }], topics: ["python"], field: "python-dev" },
  // Onboarding fields only: no interests, no topics, no history.
  { key: "P_COLD", name: "Pallavi Mishra", username: "eval.pallavi", email: "pallavi.m@eval.test", phone: "+919800000111", preferredLanguage: "en",
    educationStage: "class_12", primaryVertical: "cuet", goal: "CUET 2027 — BA English at BHU",
    interests: [], topics: [], field: "cuet" },
  { key: "P_BEHAV", name: "Arun Nair", username: "eval.arun", email: "arun.n@eval.test", phone: "+919800000112", preferredLanguage: "en",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Data analytics", goal: "Analyst role",
    currentLevel: 2, interests: [{ vertical: "tech" }], topics: [], field: "data" },
  { key: "P_ACCIDENT", name: "Lata Menon", username: "eval.lata", email: "lata.m@eval.test", phone: "+919800000113", preferredLanguage: "en",
    educationStage: "graduate", primaryVertical: "tech", areaOfStudy: "Python programming", goal: "Learn Python",
    currentLevel: 1, interests: [{ vertical: "tech" }], topics: ["python"], field: "python-dev" },
  { key: "P_COMPLETER", name: "Ajay Prasad", username: "eval.ajay", email: "ajay.p@eval.test", phone: "+919800000114", preferredLanguage: "hi",
    educationStage: "graduate", primaryVertical: "bpsc", areaOfStudy: "General Studies", goal: "BPSC 71st",
    currentLevel: 1, interests: [{ vertical: "bpsc" }], topics: ["polity"], field: "bpsc" },
  { key: "P_JAVA", name: "Imran Ali", username: "eval.imran", email: "imran.a@eval.test", phone: "+919800000115", preferredLanguage: "en",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Java developer", goal: "Java backend role",
    currentLevel: 2, interests: [{ vertical: "tech" }], topics: ["java"], field: "java-dev" },
  { key: "P_ISO_A", name: "Tanvi Shah", username: "eval.tanvi", email: "tanvi.s@eval.test", phone: "+919800000116", preferredLanguage: "en",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Python programming", goal: "Python job",
    currentLevel: 2, interests: [{ vertical: "tech" }], topics: ["python"], field: "python-dev" },
  { key: "P_ISO_B", name: "Gaurav Sethi", username: "eval.gaurav", email: "gaurav.s@eval.test", phone: "+919800000117", preferredLanguage: "en",
    educationStage: "working", primaryVertical: "tech", areaOfStudy: "Python programming", goal: "Python job",
    currentLevel: 2, interests: [{ vertical: "tech" }], topics: ["python"], field: "python-dev" },
];

/** Learners who exist only to hold seats, join pools and generate demand. */
export const FILLER_COUNT = 45;

/** Items that must never be shown to anybody, in any case, in any mode. */
export const GLOBAL_MUST_NOT_APPEAR = ["PY_ROSTER", "PY_UNLISTED", "POOL_BPSC_ROSTER", "GYM_FITNESS", "M_RAVI"];

export type ItemKind = "session" | "campaign" | "mentor";
export type ItemState = "open" | "full" | "completed" | "live" | "expired" | "private" | "dormant" | "active";

/** One flattened view of every fixture, for gold-set selectors. */
export interface CatalogueItem {
  key: string;
  kind: ItemKind;
  title: string;
  fields: Field[];
  vertical: string;
  language: "en" | "hi" | null;
  pricePaise: number | null;
  level: 1 | 2 | 3 | null;
  state: ItemState;
  mentor: string | null;
  when: When | null;
}

function sessionState(s: SessionFx): ItemState {
  if (s.vertical === "gym") return "dormant";
  if ((s.visibility ?? "public") !== "public") return "private";
  if (s.status === "completed") return "completed";
  if (s.status === "live") return "live";
  if (s.enrolled !== undefined && s.capacity !== undefined && s.enrolled >= s.capacity) return "full";
  return "open";
}

export function catalogue(): CatalogueItem[] {
  return [
    ...SESSIONS.map((s): CatalogueItem => ({
      key: s.key, kind: "session", title: s.title, fields: s.fields, vertical: s.vertical, language: s.language,
      pricePaise: s.pricePaise, level: s.level, state: sessionState(s), mentor: s.mentor, when: s.when,
    })),
    ...CAMPAIGNS.map((c): CatalogueItem => ({
      key: c.key, kind: "campaign", title: c.title, fields: c.fields, vertical: c.vertical, language: null,
      pricePaise: c.perLearnerPaise, level: null,
      state: (c.visibility ?? "public") !== "public" ? "private" : c.status === "expired" ? "expired" : "open",
      mentor: null, when: null,
    })),
    ...MENTORS.map((m): CatalogueItem => ({
      key: m.key, kind: "mentor", title: m.name, fields: m.fields, vertical: m.domain, language: null,
      pricePaise: null, level: null, state: m.dormant ? "dormant" : "active", mentor: m.key, when: null,
    })),
  ];
}

/** Deterministic ids, so a rerun produces the same report. */
export function fixtureId(prefix: "a" | "b" | "c" | "d" | "e", n: number): string {
  const head = prefix.repeat(8);
  return `${head}-0000-4000-8000-${n.toString().padStart(12, "0")}`;
}
