/**
 * Explanation fidelity: is each "why you are seeing this" string TRUE of the
 * item it is attached to?
 *
 * Every rule below checks a reason against stored facts (read from Postgres
 * at query time) or against the fixture's independent ground truth — never
 * against the engine's own scoring expression, which would only prove the
 * engine agrees with itself.
 *
 * Two deliberate standards, fixed before any run:
 *  - A reason that says "verified" must be backed by a verified field
 *    (verified title, a live credential). A match found only in the
 *    self-written bio does not make "their verified profile matches" true.
 *  - "Matches your explicit timing words" is a claim about WHEN the item
 *    runs. It is true only for a class that is live or starts within 14
 *    days (the window 093 itself used for urgency).
 *
 * A reason the checker has no rule for is reported as unverifiable, not
 * silently counted as true.
 */
import { CAMPAIGNS, SESSIONS, type Field } from "./fixtures";

export interface SessionFact {
  id: string; title: string; description: string; vertical: string; language: string; pricePaise: number;
  status: string; floor: number; capacity: number; seats: number; mentorId: string; mentorName: string;
  topics: string[]; within7: boolean; within14: boolean; ist: string; visibility: string;
  /** 239: days from now to the start (negative once started). */
  startsInDays?: number;
}
export interface CampaignFact {
  id: string; title: string; description: string; vertical: string; status: string; members: number;
  pricePaise: number; mentorName: string;
}
export interface MentorFact {
  id: string; name: string; verifiedTitle: string; domain: string; bio: string; sessionsCompleted: number;
  ratingAvg: number | null; ratingCount: number; credentials: string[]; topics: string[]; endorsements: number; links: number;
}

export interface FactBook {
  sessions: Map<string, SessionFact>;
  campaigns: Map<string, CampaignFact>;
  mentors: Map<string, MentorFact>;
  edges: { source: string; target: string; reason: string }[];
  /** 239: every learner's own feedback rows and attended sessions, read at query time. */
  feedbackByUser?: Map<string, { kind: string; entityId: string; action: string; reason: string | null }[]>;
  attendedByUser?: Map<string, string[]>;
}

export interface ReasonContext {
  kind: string;
  entityId: string;
  title: string;
  subtitle: string;
  itemFields: Field[];
  personaField: Field | null;
  personaVerifiedFields: Field[];
  query: string;
  queryNormalized: string;
  queryTokens: string[];
  vertical: string | null;
  language: string | null;
  /** The persona's profiles.preferred_language (231's "preferred language" reason). */
  personaLanguage?: string | null;
  interests: string[];
  learnerTopics: string[];
  facts: FactBook;
  /** 239: the item's ground-truth level (fixtures), for "next step after …". */
  itemLevel?: number | null;
  /** 239: the persona's own goal and area of study, for "matches your goal: …". */
  personaGoal?: string;
  personaArea?: string;
  /** 239: the persona's own feedback rows, for "similar to …", "cheaper than …", "you saved this earlier". */
  personaFeedback?: { kind: string; entityId: string; action: string; reason: string | null }[];
  /** 239: the sessions the persona attended. */
  personaAttended?: string[];
}

export interface ReasonCheck { text: string; ok: boolean | null; why: string }

/** Mirror of public.learning_text_normalized (077). */
export function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9+#. -]+/g, " ").trim().slice(0, 160);
}

const yes = (text: string, why: string): ReasonCheck => ({ text, ok: true, why });
const no = (text: string, why: string): ReasonCheck => ({ text, ok: false, why });
const unknown = (text: string, why: string): ReasonCheck => ({ text, ok: null, why });

function overlap(a: string[], b: string[]): string[] {
  const set = new Set(b);
  return a.filter((x) => set.has(x));
}

/** Words as 230/231's hyper SQL splits them (`hyper_text_normalized`). */
const hyperWords = (text: string): string => text.toLowerCase().replace(/[^a-z0-9+#.]+/g, " ").trim();

/** Optimal-string-alignment distance — the checker's own, so a correction is judged independently of the engine. */
export function osaDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const row = d[i] as number[];
      const up = d[i - 1] as number[];
      row[j] = Math.min(up[j]! + 1, row[j - 1]! + 1, up[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, (d[i - 2] as number[])[j - 2]! + 1);
    }
  }
  return (d[a.length] as number[])[b.length]!;
}

/** A word that STARTS with `w`, plural folded — what "matches your search words" claims. */
function hasWordStart(hay: string, w: string): boolean {
  if (w.length <= 2) return hay.includes(` ${w} `);
  const stem = w.length >= 5 && /s$/.test(w) && !/(ss|us|is|ics)$/.test(w) ? w.slice(0, -1) : w;
  return hay.includes(` ${stem}`);
}

/**
 * Broad fields for 231's "Related to your learning field" claim: fixture
 * fields that are the same broad area. Software engineering is one area; every
 * other field is its own. Defined from the fixture, not from any output.
 */
const FIELD_FAMILY: Partial<Record<Field, string>> = { "java-dev": "software", web: "software", "python-dev": "software", testing: "software" };
const familyOf = (f: Field): string => FIELD_FAMILY[f] ?? f;

export function checkReason(text: string, c: ReasonContext): ReasonCheck {
  const s = c.kind === "session" ? c.facts.sessions.get(c.entityId) : undefined;
  const cg = c.kind === "campaign" ? c.facts.campaigns.get(c.entityId) : undefined;
  const m = c.kind === "mentor" ? c.facts.mentors.get(c.entityId) : undefined;
  const q = c.queryNormalized;
  let mm0: RegExpExecArray | null = null;

  // ── base feed (199) ──────────────────────────────────────────────────
  if (text === "matches your words in the title" || text === "matches your search words") {
    const title = s?.title ?? cg?.title ?? c.title;
    return q !== "" && normalise(title).includes(q) ? yes(text, `title contains "${q}"`) : no(text, `title does not contain "${q}"`);
  }
  if (text === "taught by the Learning Partner you named") {
    return s && q !== "" && normalise(s.mentorName).includes(q) ? yes(text, `teacher is ${s?.mentorName}`) : no(text, `teacher ${s?.mentorName ?? "?"} not named by "${q}"`);
  }
  if (text === "the Learning Partner you named has taken this group") {
    return cg && q !== "" && normalise(cg.mentorName).includes(q) ? yes(text, "named partner accepted") : no(text, "no named partner on this pool");
  }
  if (text === "matches the track you chose") {
    const v = s?.vertical ?? cg?.vertical;
    return v !== undefined && v === c.vertical ? yes(text, `track ${v}`) : no(text, `track ${v ?? "?"} vs chosen ${c.vertical ?? "none"}`);
  }
  if (text === "runs in your chosen language") {
    return s && s.language === c.language ? yes(text, `language ${s.language}`) : no(text, `language ${s?.language ?? "?"} vs chosen ${c.language ?? "none"}`);
  }
  if (text === "matches your saved learning interests") {
    const v = s?.vertical ?? cg?.vertical;
    return v !== undefined && c.interests.includes(v) ? yes(text, `${v} is a saved interest`) : no(text, `${v ?? "?"} not in saved interests [${c.interests.join(", ")}]`);
  }
  if (text === "shares topics with your searches or profile") {
    if (!s) return no(text, "not a class");
    const hit = overlap(s.topics, [...c.learnerTopics, ...c.queryTokens]);
    return hit.length > 0 ? yes(text, `shared topic ${hit.join(", ")}`) : no(text, "no shared topic");
  }
  if (text === "already has enough learners to run") {
    return s && s.seats >= s.floor ? yes(text, `${s.seats}/${s.floor} seats`) : no(text, `${s?.seats ?? "?"} seats < floor ${s?.floor ?? "?"}`);
  }
  if (text === "starts within a week") {
    return s && (s.status === "scheduled" || s.status === "confirmed") && s.within7 ? yes(text, s.ist) : no(text, s ? `${s.status}, ${s.ist}` : "not a class");
  }
  if (text === "happening right now") return s?.status === "live" ? yes(text, "live") : no(text, `status ${s?.status ?? "?"}`);
  if (text === "a completed class — see how it went") return s?.status === "completed" ? yes(text, "completed") : no(text, `status ${s?.status ?? "?"}`);
  if (text === "the learner group is ready for a Learning Partner" || text === "the group is ready for a Learning Partner") {
    return cg?.status === "open_to_mentors" ? yes(text, "open_to_mentors") : no(text, `status ${cg?.status ?? "?"}`);
  }
  if (text === "similar demand existed before — you could start a new one") {
    return cg?.status === "expired" ? yes(text, "expired pool") : no(text, `status ${cg?.status ?? "?"}`);
  }
  if (text === "other learners are already gathering") {
    return cg && cg.members > 0 ? yes(text, `${cg.members} members`) : no(text, "no members");
  }
  if (text === "their verified profile matches your words") {
    if (!m) return no(text, "not a partner");
    const verified = normalise([m.name, m.verifiedTitle, ...m.credentials].join(" "));
    if (q !== "" && verified.includes(q)) return yes(text, "found in name / verified title / credential");
    if (q !== "" && normalise(m.bio).includes(q)) return no(text, `"${q}" appears only in the self-written bio, not in anything verified`);
    return no(text, `"${q}" not found in the verified profile`);
  }
  // 230: replaces the "verified profile" claim when only the NAME matched.
  if (text === "matches the Learning Partner's name") {
    return m && q !== "" && normalise(m.name).includes(q) ? yes(text, `name ${m.name}`) : no(text, `name ${m?.name ?? "?"} does not contain "${q}"`);
  }
  // 231 (8): the base names where a partner card matched when no live
  // credential carries the words. A claim about the self-written description.
  if (text === "matches the Learning Partner's description") {
    return m && q !== "" && normalise(m.bio).includes(q) ? yes(text, "found in the self-written description") : no(text, `"${q}" not in the description`);
  }
  if (text === "matches the Learning Partner's profile") {
    return m && q !== "" && normalise([m.name, m.verifiedTitle, m.domain, m.bio].join(" ")).includes(q)
      ? yes(text, "found in the profile text") : no(text, `"${q}" not in the profile`);
  }
  // 231 (#58, #59): which of the learner's words the item covers. Each listed
  // word must be a word the learner typed — or within two edits of one, same
  // first letter (the checker's own spelling rule) — and must start a word of
  // the item's own text.
  mm0 = /^matches your search words: (.+)$/.exec(text);
  if (mm0) {
    const listed = (mm0[1] ?? "").split(", ").map((w) => w.trim()).filter(Boolean);
    const typed = hyperWords(c.query).split(" ").filter(Boolean);
    const hay = ` ${hyperWords(
      s ? [s.title, s.description, s.mentorName, s.vertical, ...s.topics.map((t) => t.replace(/-/g, " "))].join(" ")
        : cg ? [cg.title, cg.description, cg.vertical].join(" ")
          : m ? [m.name, m.verifiedTitle, ...m.credentials].join(" ") : `${c.title} ${c.subtitle}`)} `;
    const fromQuery = (w: string) => typed.includes(w) || typed.some((t) => t[0] === w[0] && osaDistance(t, w) <= 2);
    const bad = listed.filter((w) => !fromQuery(w) || !hasWordStart(hay, w));
    return bad.length === 0
      ? yes(text, `${listed.length} word(s), each typed (or one or two edits away) and present`)
      : no(text, `not supported by the query and the item: ${bad.join(", ")}`);
  }
  // 231 (#10): the profile language, with no medium filter chosen.
  if (text === "runs in your preferred language") {
    return s && c.personaLanguage && s.language === c.personaLanguage
      ? yes(text, `language ${s.language}`) : no(text, `language ${s?.language ?? "?"} vs profile ${c.personaLanguage ?? "?"}`);
  }
  // 230: identical runs collapsed into one card. True when exactly N OTHER
  // public, not-finished runs by the same partner carry the same title.
  mm0 = /^(\d+) more upcoming dates? of this class$/.exec(text);
  if (mm0) {
    if (!s) return no(text, "not a class");
    const others = [...c.facts.sessions.values()].filter((o) => o.id !== s.id && o.mentorId === s.mentorId
      && normalise(o.title) === normalise(s.title) && o.visibility === "public" && ["scheduled", "confirmed", "live"].includes(o.status)).length;
    return others === Number(mm0[1]) ? yes(text, `${others} other run(s) stored`) : no(text, `${others} other run(s) stored`);
  }
  if (text === "verified in the track you selected") {
    return m && c.vertical !== null && m.credentials.includes(c.vertical) ? yes(text, `live credential in ${c.vertical}`) : no(text, `no live credential in ${c.vertical ?? "?"}`);
  }
  if (text === "teaches topics connected to your interests") {
    if (!m) return no(text, "not a partner");
    const hit = overlap(m.topics, [...c.learnerTopics, ...c.queryTokens]);
    return hit.length > 0 ? yes(text, `self-declared topic ${hit.join(", ")}`) : no(text, "no connected topic");
  }
  if (text === "has completed classes on the platform") {
    return m && m.sessionsCompleted > 0 ? yes(text, `${m.sessionsCompleted} completed`) : no(text, "none completed");
  }

  // ── hyper (096) ──────────────────────────────────────────────────────
  if (text.startsWith("Related next step: ")) {
    const reason = text.slice("Related next step: ".length);
    const tokens = c.query.toLowerCase().trim().split(/[^a-z0-9+#.]+/).filter(Boolean);
    const hay = `${c.title} ${c.subtitle}`.toLowerCase();
    // 230 matches a multi-word source as a phrase, and 231 reads a misspelled
    // query as its correction: every word of the source must be a typed word
    // or within two edits of one (the checker's own spelling rule).
    const sourceInQuery = (source: string) => hyperWords(source).split(" ").filter(Boolean)
      .every((w) => tokens.includes(w) || tokens.some((t) => t[0] === w[0] && osaDistance(t, w) <= 2));
    const edge = c.facts.edges.find((e) => e.reason === reason && sourceInQuery(e.source) && hay.includes(e.target.toLowerCase()));
    return edge ? yes(text, `edge ${edge.source} → ${edge.target}`) : no(text, "no active edge links your words to this item");
  }
  if (text === "Matches your explicit timing words") {
    if (s && (s.status === "live" || ((s.status === "scheduled" || s.status === "confirmed") && s.within14))) return yes(text, `runs ${s.ist}`);
    if (s) return no(text, `${s.status}, ${s.ist} — not within the 14-day urgency window`);
    return no(text, `a ${c.kind} has no schedule to match timing words`);
  }

  // ── strict (098 / 099) ───────────────────────────────────────────────
  if (text === "Same learning field · same or next level" || text === "kept inside your current learning field" || text === "Same learning field") {
    if (c.personaField === null) return unknown(text, "persona has no ground-truth field");
    return c.itemFields.includes(c.personaField) ? yes(text, `field ${c.personaField}`) : no(text, `item field [${c.itemFields.join(", ")}] ≠ learner field ${c.personaField}`);
  }
  // 231 (#5): the same broad field, without claiming the same subject.
  if (text === "Related to your learning field") {
    const pf = c.personaField;
    if (pf === null) return unknown(text, "persona has no ground-truth field");
    return c.itemFields.some((f) => familyOf(f) === familyOf(pf))
      ? yes(text, `item [${c.itemFields.join(", ")}] and learner ${pf} are the same broad field`)
      : no(text, `item field [${c.itemFields.join(", ")}] is not in the learner's broad field (${familyOf(pf)})`);
  }
  if (text === "Curated next step" || text === "Verified in a curated next-step field") return unknown(text, "no checkable claim");

  // ── trust-weighted partners (106) ────────────────────────────────────
  if (text === "Verified in your current learning field") {
    if (c.personaField === null) return unknown(text, "persona has no ground-truth field");
    return c.itemFields.includes(c.personaField)
      ? yes(text, `verified in ${c.personaField}`)
      : no(text, `verified only in [${c.itemFields.join(", ")}]; learner field is ${c.personaField}`);
  }
  let mm = /^(\d+) reviewed domain credentials?$/.exec(text);
  if (mm) return m && m.credentials.length === Number(mm[1]) ? yes(text, `${m.credentials.length} live`) : no(text, `${m?.credentials.length ?? "?"} live credential(s)`);
  mm = /^(\d+) attendance-backed skill endorsements?$/.exec(text);
  if (mm) return m && m.endorsements === Number(mm[1]) ? yes(text, "count matches") : no(text, `${m?.endorsements ?? "?"} visible`);
  mm = /^(\d+) reviewed professional profile links?$/.exec(text);
  if (mm) return m && m.links === Number(mm[1]) ? yes(text, "count matches") : no(text, `${m?.links ?? "?"} approved`);
  mm = /^(\d+) completed class(es)?$/.exec(text);
  if (mm) return m && m.sessionsCompleted === Number(mm[1]) ? yes(text, "count matches") : no(text, `${m?.sessionsCompleted ?? "?"} stored`);
  mm = /^Learner rating ([\d.]+) from (\d+) reviews$/.exec(text);
  if (mm) {
    return m && m.ratingAvg !== null && Math.abs(m.ratingAvg - Number(mm[1])) < 0.051 && m.ratingCount === Number(mm[2])
      ? yes(text, "matches stored rating") : no(text, `stored ${m?.ratingAvg ?? "?"} from ${m?.ratingCount ?? "?"}`);
  }

  // ── partner opportunity feed (151) ───────────────────────────────────
  if (text === "matches your verified field") {
    return overlap(c.itemFields, c.personaVerifiedFields).length > 0
      ? yes(text, `pool field [${c.itemFields.join(", ")}] is verified`)
      : no(text, `pool field [${c.itemFields.join(", ")}] not among verified [${c.personaVerifiedFields.join(", ")}]`);
  }

  // ── round 3 (239) ────────────────────────────────────────────────────
  const r3 = checkRound3(text, c, s, cg, m);
  if (r3) return r3;

  return unknown(text, "no rule for this reason string");
}

/**
 * 239's reason strings. Each is judged against what the learner TYPED, the
 * stored facts, the persona's own stored feedback and attendance, and the
 * fixture's independent ground truth (fields, levels) — never against the
 * engine's own lexicon, so the checker cannot simply agree with itself.
 */
const FIXTURE_BY_TITLE = new Map<string, { fields: Field[]; level: number | null }>([
  ...SESSIONS.map((x): [string, { fields: Field[]; level: number | null }] => [x.title.toLowerCase(), { fields: x.fields, level: x.level }]),
  ...CAMPAIGNS.map((x): [string, { fields: Field[]; level: number | null }] => [x.title.toLowerCase(), { fields: x.fields, level: null }]),
]);
const DAY = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/;
const hourOf = (ist: string): number | null => {
  const mm = /(\d{2}):(\d{2}) IST$/.exec(ist);
  return mm ? Number(mm[1]) : null;
};

function checkRound3(
  text: string, c: ReasonContext,
  s: SessionFact | undefined, cg: CampaignFact | undefined, m: MentorFact | undefined,
): ReasonCheck | null {
  const typed = hyperWords(c.query).split(" ").filter(Boolean);
  const typedPadded = ` ${typed.join(" ")} `;
  const fold = (w: string) => (w.length >= 5 && /s$/.test(w) && !/(ss|us|is|ics)$/.test(w) ? w.slice(0, -1) : w);
  const typedWord = (w: string) => typed.some((t) => t === w || fold(t) === w || (t[0] === w[0] && osaDistance(t, w) <= 2));
  const itemText = ` ${hyperWords(
    s ? [s.title, s.description, s.mentorName, ...s.topics.map((t) => t.replace(/-/g, " "))].join(" ")
      : cg ? [cg.title, cg.description].join(" ")
        : m ? [m.name, m.verifiedTitle, ...m.credentials].join(" ") : `${c.title} ${c.subtitle}`)} `;
  const price = s ? s.pricePaise : cg ? cg.pricePaise : null;
  const feedback = c.personaFeedback ?? [];
  const titleOf = (kind: string, id: string): string =>
    kind === "session" ? c.facts.sessions.get(id)?.title ?? "" : kind === "campaign" ? c.facts.campaigns.get(id)?.title ?? "" : c.facts.mentors.get(id)?.name ?? "";
  const priceOf = (kind: string, id: string): number | null =>
    kind === "session" ? c.facts.sessions.get(id)?.pricePaise ?? null : kind === "campaign" ? c.facts.campaigns.get(id)?.pricePaise ?? null : null;
  // "Same subject": the fixture's ground-truth field, or a specific stored
  // topic both classes carry (a generic topic such as interview preparation
  // says nothing about the subject).
  const GENERIC_TOPICS = new Set(["interview-preparation", "mock-test", "previous-year-papers", "counselling"]);
  const topicsByTitle = (title: string): string[] =>
    [...c.facts.sessions.values()].filter((x) => x.title === title).flatMap((x) => x.topics).filter((t) => !GENERIC_TOPICS.has(t));
  const sameField = (title: string) => {
    const other = FIXTURE_BY_TITLE.get(title.toLowerCase());
    if (other && other.fields.some((f) => c.itemFields.includes(f))) return true;
    const mine = (s?.topics ?? []).filter((t) => !GENERIC_TOPICS.has(t));
    return topicsByTitle(title).some((t) => mine.includes(t));
  };

  let mm = /^related to your search for (.+): (.+)$/.exec(text);
  if (mm) {
    const source = hyperWords(mm[1] ?? "").split(" ").filter(Boolean);
    const target = hyperWords(mm[2] ?? "");
    const sourceTyped = source.every(typedWord);
    const targetPresent = target !== "" && itemText.includes(` ${target}`);
    return sourceTyped && targetPresent
      ? { text, ok: true, why: `typed "${mm[1]}", and the item says "${mm[2]}"` }
      : { text, ok: false, why: `${sourceTyped ? "" : `"${mm[1]}" was not typed; `}${targetPresent ? "" : `the item does not say "${mm[2]}"`}` };
  }
  // The AI seam (239): a related concept suggested for this query; the item must say it.
  mm = /^related to your search: (.+)$/.exec(text);
  if (mm) {
    const target = hyperWords(mm[1] ?? "");
    return target !== "" && itemText.includes(` ${target}`)
      ? { text, ok: true, why: `the item says "${mm[1]}"` } : { text, ok: false, why: `the item does not say "${mm[1]}"` };
  }
  mm = /^within the ₹(\d+) you mentioned$/.exec(text);
  if (mm) {
    const n = Number(mm[1]);
    const said = new RegExp(`(^|[^0-9])${n}([^0-9]|$)`).test(c.query.replace(/,/g, "")) || (n % 1000 === 0 && new RegExp(`${n / 1000}\\s*k\\b`, "i").test(c.query));
    return said && price !== null && price <= n * 100
      ? { text, ok: true, why: `typed ₹${n}; costs ₹${(price ?? 0) / 100}` }
      : { text, ok: false, why: `${said ? "" : `₹${n} was not typed; `}price ${price === null ? "none" : `₹${price / 100}`}` };
  }
  mm = /^on a (weekend|weekday)(?: (morning|afternoon|evening))?, as you asked$/.exec(text);
  if (mm || /^in the (morning|afternoon|evening), as you asked$/.test(text)) {
    const day = mm ? mm[1] : null;
    const part = mm ? mm[2] ?? null : (/^in the (\w+),/.exec(text)?.[1] ?? null);
    if (!s) return { text, ok: false, why: "only a class has a time" };
    const d = DAY.exec(s.ist)?.[1] ?? "";
    const h = hourOf(s.ist);
    const dayOk = day === null || (day === "weekend" ? ["Sat", "Sun"].includes(d) : ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(d));
    const partOk = part === null || (h !== null && (part === "morning" ? h >= 5 && h <= 11 : part === "afternoon" ? h >= 12 && h <= 16 : h >= 17 && h <= 22));
    const askedDay = day === null || (day === "weekend" ? /\b(weekends?|saturdays?|sundays?)\b/.test(typedPadded) : /\b(weekdays?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?)\b/.test(typedPadded));
    const askedPart = part === null || (part === "evening" ? /\b(evenings?|nights?|after work|after office)\b/.test(typedPadded) : new RegExp(`\\b${part}s?\\b`).test(typedPadded));
    return dayOk && partOk && askedDay && askedPart
      ? { text, ok: true, why: `runs ${s.ist}` }
      : { text, ok: false, why: `runs ${s.ist}; asked day=${askedDay} part=${askedPart}` };
  }
  mm = /^starts within the (\d+) days you mentioned$/.exec(text);
  if (mm) {
    const n = Number(mm[1]);
    const asked = /\b(in|within|next)\s+\d+\s+(days?|weeks?|months?)\b|\b(tomorrow|this week|next week|urgent|urgently|asap)\b/.test(c.query.toLowerCase());
    return s && asked && s.startsInDays !== undefined && s.startsInDays <= n
      ? { text, ok: true, why: `starts in ${s.startsInDays.toFixed(1)} days` }
      : { text, ok: false, why: `asked=${asked}; starts in ${s?.startsInDays?.toFixed(1) ?? "?"} days` };
  }
  mm = /^(advanced|intermediate|beginner level), as you asked$/.exec(text);
  if (mm) {
    const lvl = mm[1];
    const asked = lvl === "advanced" ? /\b(advanced|expert|senior)\b/.test(typedPadded)
      : lvl === "intermediate" ? /\bintermediate\b/.test(typedPadded)
        : /\b(beginners?|basics?|scratch|zero|newbie)\b/.test(typedPadded);
    const t = (s?.title ?? cg?.title ?? "").toLowerCase();
    const marked = lvl === "advanced" ? /\b(advanced|masterclass|expert|deep dive|senior)\b/.test(t)
      : lvl === "intermediate" ? /\bintermediate\b/.test(t)
        : /\b(beginner|beginners|basics|basic|foundation|foundations|fundamentals|introduction|intro|starter|101|from zero|absolute)\b/.test(t);
    return asked && marked ? { text, ok: true, why: `asked ${lvl}; the title says so` } : { text, ok: false, why: `asked=${asked} marked=${marked}` };
  }
  mm = /^in (Hindi|English|Bengali), as you asked$/.exec(text);
  if (mm) {
    const code = mm[1] === "Hindi" ? "hi" : mm[1] === "English" ? "en" : "bn";
    const asked = code === "hi" ? /\b(in hindi|hindi medium|hinglish)\b/.test(typedPadded)
      : code === "en" ? /\b(in english|english medium)\b/.test(typedPadded) : /\b(in bengali|bengali medium|in bangla)\b/.test(typedPadded);
    return s && asked && s.language === code ? { text, ok: true, why: `class language ${s.language}` } : { text, ok: false, why: `asked=${asked}; class language ${s?.language ?? "?"}` };
  }
  if (text === "cheaper than a class you marked too expensive") {
    const dismissed = feedback.filter((f) => f.action === "dismiss" && f.reason === "too_expensive");
    const hit = dismissed.find((f) => {
      const p = priceOf(f.kind, f.entityId);
      return p !== null && price !== null && price < p && sameField(titleOf(f.kind, f.entityId));
    });
    return hit ? { text, ok: true, why: `cheaper than "${titleOf(hit.kind, hit.entityId)}" in the same field` } : { text, ok: false, why: "no too-expensive dismissal of a pricier item in this field" };
  }
  mm = /^similar to (.+), which you (saved|joined)$/.exec(text);
  if (mm) {
    const title = mm[1] ?? "";
    const action = mm[2] === "saved" ? "save" : "join";
    const hit = feedback.find((f) => f.action === action && titleOf(f.kind, f.entityId) === title && !(f.kind === c.kind && f.entityId === c.entityId));
    return hit && sameField(title) ? { text, ok: true, why: `you ${mm[2]} "${title}", same field` } : { text, ok: false, why: hit ? "not in the same field" : `no ${action} of "${title}"` };
  }
  mm = /^you (saved|joined|completed) this earlier$/.exec(text);
  if (mm) {
    const action = mm[1] === "saved" ? "save" : mm[1] === "joined" ? "join" : "complete";
    return feedback.some((f) => f.action === action && f.kind === c.kind && f.entityId === c.entityId)
      ? { text, ok: true, why: `${action} recorded` } : { text, ok: false, why: `no ${action} of this item` };
  }
  mm = /^next step after (.+), which you completed$/.exec(text);
  if (mm) {
    const title = mm[1] ?? "";
    const done = [...c.facts.sessions.values()].find((x) => x.title === title && x.status === "completed" && (c.personaAttended ?? []).includes(x.id));
    const doneFx = FIXTURE_BY_TITLE.get(title.toLowerCase());
    const next = doneFx && doneFx.level !== null && c.itemLevel != null && c.itemLevel === doneFx.level + 1;
    return done && sameField(title) && next
      ? { text, ok: true, why: `completed "${title}" (level ${doneFx?.level}); this is level ${c.itemLevel} in the same field` }
      : { text, ok: false, why: `${done ? "" : "not attended/completed; "}${sameField(title) ? "" : "different field; "}${next ? "" : `level ${c.itemLevel ?? "?"} vs ${doneFx?.level ?? "?"}`}` };
  }
  // 245 (S3 #55): treated like a completion, so checked like one.
  mm = /^next step after (.+), which you already know$/.exec(text);
  if (mm) {
    const title = mm[1] ?? "";
    const known = feedback.some((f) => f.action === "dismiss" && f.reason === "already_know" && titleOf(f.kind, f.entityId) === title);
    const knownFx = FIXTURE_BY_TITLE.get(title.toLowerCase());
    const next = knownFx && knownFx.level !== null && c.itemLevel != null && c.itemLevel === knownFx.level + 1;
    return known && sameField(title) && next
      ? { text, ok: true, why: `"${title}" was dismissed as already known (level ${knownFx?.level}); this is level ${c.itemLevel} in the same field` }
      : { text, ok: false, why: `${known ? "" : "no already-know dismissal; "}${sameField(title) ? "" : "different field; "}${next ? "" : `level ${c.itemLevel ?? "?"} vs ${knownFx?.level ?? "?"}`}` };
  }
  // 245 (S3 #57): the named slot was marked as the wrong time, and this class runs outside it.
  mm = /^not on (weekday|weekend) (morning|afternoon|evening)s, which you marked as the wrong time$/.exec(text);
  if (mm) {
    const slotOf = (ist: string): string | null => {
      const m = /^(\w{3}) \d{2} \w{3} (\d{2}):\d{2} IST$/.exec(ist);
      if (!m) return null;
      const day = m[1] === "Sat" || m[1] === "Sun" ? "weekend" : "weekday";
      const h = Number(m[2]);
      return `${day} ${h >= 5 && h <= 11 ? "morning" : h >= 12 && h <= 16 ? "afternoon" : "evening"}`;
    };
    const named = `${mm[1]} ${mm[2]}`;
    const marked = feedback.some((f) => f.action === "dismiss" && f.reason === "wrong_time" && f.kind === "session"
      && slotOf(c.facts.sessions.get(f.entityId)?.ist ?? "") === named);
    const mine = s ? slotOf(s.ist) : null;
    return marked && mine !== null && mine !== named
      ? { text, ok: true, why: `a ${named} class was dismissed as the wrong time; this one runs on a ${mine}` }
      : { text, ok: false, why: `${marked ? "" : `no wrong-time dismissal of a ${named} class; `}this one runs on a ${mine ?? "?"}` };
  }
  // 245 (S3 #66): the pool's own words ask for the language named.
  mm = /^you teach in (.+), the language this group asked for$/.exec(text);
  if (mm) {
    const name = (mm[1] ?? "").toLowerCase();
    const asks = ` ${hyperWords(c.title)} `.includes(` in ${name} `);
    return asks ? { text, ok: true, why: `the pool asks for ${mm[1]} in its own words` } : { text, ok: false, why: `the pool's title does not ask for ${mm[1]}` };
  }
  mm = /^matches your goal: (.+)$/.exec(text);
  if (mm) {
    const listed = (mm[1] ?? "").split(", ").map((w) => w.trim()).filter(Boolean);
    const goal = ` ${hyperWords(`${c.personaGoal ?? ""} ${c.personaArea ?? ""}`)} `;
    const bad = listed.filter((w) => !goal.includes(` ${hyperWords(w)} `) || !itemText.includes(` ${fold(hyperWords(w))}`));
    return bad.length === 0
      ? { text, ok: true, why: `each of ${listed.join(", ")} is in the goal and in the item` }
      : { text, ok: false, why: `not in the goal or not in the item: ${bad.join(", ")}` };
  }
  return null;
}
