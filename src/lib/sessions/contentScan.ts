/**
 * ═══════════════════════════════════════════════════════════════════════
 *  DISINTERMEDIATION SCANNING FOR FREE TEXT
 * ═══════════════════════════════════════════════════════════════════════
 *  V17. `src/lib/mentors/links.ts` defends profile links thoroughly — UPI
 *  handles, payment hosts, shorteners, messaging domains, 27 tests. But it
 *  guards the surface LEAST likely to be used for disintermediation.
 *
 *  `sessions.title` (160 chars) and `sessions.description` were unscanned
 *  free text. A mentor writing "DM me on 98xxxxxxxx for a direct rate" was
 *  unopposed, and the only defence in the product was a safety-report
 *  category — i.e. the platform learned about it when a learner reported
 *  the person who had just offered them a discount. Learners who ACCEPT the
 *  discount have no reason to report.
 *
 *  ⚠️  WHAT THIS DELIBERATELY DOES NOT CLAIM TO DO.
 *
 *      The video call is bring-your-own-link. Mentor and learner spend 60–90
 *      minutes on a third-party call with no platform presence, and there is
 *      no session chat table. A spoken "just pay me directly next time" is
 *      undetectable by construction, and no amount of text scanning changes
 *      that. This raises the cost of the written vector only.
 *
 *      The structural fix is economic, not technical: make repeat business
 *      cheaper ON platform than off (a declining take rate on the Nth
 *      session with the same mentor removes the incentive rather than
 *      policing it). That is a pricing decision, recorded here so the
 *      limitation of this file is not mistaken for a solution.
 *
 *  WARN, DO NOT BLOCK. A false positive that refuses a legitimate session
 *  costs a mentor their listing and us their goodwill; a flag that routes to
 *  review costs an admin thirty seconds. "Payment 101 for freelancers" is a
 *  real class title.
 *
 *  ⚠️  THAT IS THE DEFAULT POSTURE, NOT A PROPERTY OF THIS FILE. This module
 *      only REPORTS; the caller decides what a finding costs. Two callers
 *      now refuse outright rather than routing to review — the mentor bio
 *      (`/api/mentor/profile`) and the pool/class FAQ routes —
 *      and both do it with `CONTACT_DETAILS_NOT_ALLOWED` and the sentence
 *      `contactRefusalMessage()` builds below. See the FAQ routes for why
 *      that surface in particular cannot afford a review queue.
 *
 *  ⚠️  ONE RULE IS SURFACE-SCOPED: EMAIL ADDRESSES, ON THE FAQ ONLY.
 *
 *      `scanForOffPlatformContact` behaves exactly as it always did and is
 *      what the session title/description and the mentor bio call.
 *      `scanFaqForOffPlatformContact` runs the same rules PLUS
 *      `email_address`, and nothing else calls it.
 *
 *      The split is deliberate rather than tidy. An email address is a
 *      contact route by definition, and on an FAQ — read by somebody who
 *      has not joined, has no order and no dispute route — it does the
 *      same damage as a phone number. But a mentor BIO legitimately says
 *      "I ran support@ for a fintech", and a session description about
 *      deliverability legitimately contains an address. Refusing email
 *      everywhere would silently tighten two surfaces whose owners never
 *      asked for it, and both of those surfaces REFUSE rather than review,
 *      so the cost of being wrong there is somebody's listing.
 *
 *      Consequence worth stating: the platform's own support address is
 *      refused on an FAQ too. This module cannot know the product's
 *      domain at runtime (`brand` is not importable here without dragging
 *      config into a pure module) and an allowlist that is sometimes right
 *      is worse than a rule that is always the same. A creator who wants
 *      to point at support writes the words, not the address.
 * ═══════════════════════════════════════════════════════════════════════
 */

/**
 * Which surface is being scanned. The only difference is whether email
 * addresses count — see the header. Adding a surface means adding a rule
 * list, never editing `RULES`, so an existing caller cannot be tightened
 * by accident.
 */
export type ScanSurface = "default" | "faq";

export type ContentFinding = {
  kind:
    | "upi_handle"
    | "phone_number"
    | "payment_host"
    | "messaging_handle"
    | "social_handle"
    | "email_address"
    | "solicitation";
  /** What matched, truncated — enough for an admin to judge, never the whole field. */
  excerpt: string;
};

/** UPI VPAs: `name@bank`. Deliberately excludes anything that looks like email. */
const UPI = /\b[a-z0-9][a-z0-9._-]{2,}@(?:ok[a-z]+|[a-z]{2,}bank|paytm|ybl|axl|ibl|upi|apl|jio|airtel|freecharge|hdfcbank|icici|sbi|axisbank)\b/gi;

/**
 * Anything that could be a written-out mobile number. This is a CANDIDATE
 * sweep, not the rule — `mobileFromRun` below decides. Newline is
 * deliberately not a separator: fields are joined with "\n", and letting a
 * run cross the join would glue "…2024" to the number on the next line and
 * produce a 14-digit non-match, i.e. a MISS.
 */
const DIGIT_RUN = /\d(?:[ \t.‐-―_-]{0,3}\d){7,14}/g;

/**
 * A number spelled out. Seven in a row, because a ten-digit number written
 * this way is the only reason English prose ever does it — "one two three"
 * is a counting example and stays three words long.
 */
const NUMBER_WORD = "(?:zero|one|two|three|four|five|six|seven|eight|nine|nought|naught|oh|double)";
const WORD_DIGITS = new RegExp(`\\b${NUMBER_WORD}(?:[\\s,.-]+${NUMBER_WORD}){6,}\\b`, "gi");

/**
 * Contact INTENT within a short window. This is what separates
 * "cutoffs were 95 92 88 85 80" — five two-digit groups, ten digits, starts
 * with a 9 — from "call me on 98 76 54 32 10", which is the same shape.
 *
 * ⚠️  WITHOUT THIS THE EVASION RULE IS WORSE THAN NOTHING. A BPSC FAQ
 *     listing five years of cutoffs is ordinary content, and refusing it
 *     would cost more than the evasion it catches. So a non-canonical
 *     digit shape needs a cue; a canonical one (10 together, 5+5, 3-3-4)
 *     does not, which is the behaviour that already existed.
 */
const CONTACT_CUE =
  /\b(?:call(?:ing)?|whats\s?app|telegram|signal|dm|pm|inbox|ping|text|message|msg|contact|reach|mobile|phone|number|cell|sms|insta(?:gram)?|ig|snap(?:chat)?|handle|follow|id)\b|\+\s*$/i;

/** How far back a cue counts. One clause, not one paragraph. */
const CUE_WINDOW = 48;

// ⚠️  V17 FIX: `razorpay` used to be in this list and flagged the platform's
//     OWN licensed aggregator (CLAUDE.md rule 10) — a class literally titled
//     "How Razorpay Route settles a marketplace split" tripped it. Razorpay
//     is B2B payment infrastructure requiring a registered business account,
//     not a P2P transfer app a mentor could ask a learner to "just send
//     money through" the way paytm/phonepe/gpay/paypal/venmo/cash.app are —
//     removed as a category error, not a policy change.
const PAYMENT_HOSTS = /\b(?:paytm|phonepe|gpay|googlepay|instamojo|cashfree|paypal|venmo|cash\.app|buymeacoffee|ko-?fi|patreon|gumroad|topmate)\b/gi;

/**
 * Messaging that INVITES contact, not messaging as a subject.
 *
 * ⚠️  The first version of this rule was `\b(?:whats\s?app|telegram|...)\b`
 *     and the test suite caught it flagging "Building a WhatsApp Business
 *     integration" — a legitimate class title. Naming a product is not
 *     solicitation; instructing someone to reach you on it is. So this
 *     requires a contact verb, a `me` object, or a live link/number.
 */
const MESSAGING = /\b(?:wa\.me\/|t\.me\/|(?:dm|pm|inbox|ping|text|message|contact|reach|call)\s+me\b|(?:whats\s?app|telegram|signal)\s+(?:me\b|on\s+\+?\d|at\s+\+?\d|:?\s*\+?\d{5}))/gi;

/**
 * Phrases proposing settlement outside the platform. Intent, not vocabulary
 * — "direct payment" alone is innocent, "pay me directly" is not.
 */
const SOLICITATION = /\b(?:pay(?:ment)?\s+(?:me\s+)?direct(?:ly)?|direct(?:ly)?\s+pay(?:ment)?|outside\s+(?:the\s+)?(?:app|platform)|off\s+(?:the\s+)?platform|cash\s+only|no\s+platform\s+fee|avoid\s+(?:the\s+)?(?:fee|commission)|contact\s+me\s+privately)\b/gi;

/**
 * Social identities, which `MESSAGING` never covered: it knows `wa.me/` and
 * `t.me/` and nothing about the network the owner actually named — Instagram.
 *
 * ⚠️  THE SAME "NAMING IS NOT SOLICITING" RULE AS MESSAGING. "Marketing on
 *     Instagram" and "How to find Instagram influencers" are real class
 *     titles, so a bare network name matches nothing here. What matches is
 *     a destination (a profile URL), a possessive ("my insta"), an
 *     identifier being handed over ("insta id", "ig: ravi"), or a contact
 *     verb with a `me`/`us` object.
 *
 * ⚠️  LINKEDIN, X, GITHUB AND YOUTUBE ARE DELIBERATELY ABSENT. `links.ts`
 *     ALLOWLISTS them as credential platforms with a profile-shaped path.
 *     Flagging them here would have this file and that one disagreeing
 *     about the same four hostnames. Instagram, Facebook, Snapchat and
 *     Discord are on neither allowlist and are contact routes, not
 *     credentials.
 */
const SOCIAL = new RegExp(
  [
    "(?:https?://)?(?:www\\.)?(?:instagram\\.com|instagr\\.am|ig\\.me|facebook\\.com|fb\\.me|fb\\.com|snapchat\\.com|discord\\.gg)/[^\\s]*",
    // "\\binsta\\b" does not match "instalment" — the \b fails on the 'l'.
    "\\b(?:insta(?:gram)?|ig|snap(?:chat)?|fb|facebook)\\s*(?:id|handle|username|user\\s*name)\\b",
    "\\b(?:insta(?:gram)?|ig|snap(?:chat)?|fb|facebook)\\s*[:=]\\s*@?[a-z0-9._]{3,30}\\b",
    "\\bmy\\s+(?:insta(?:gram)?|ig|snap(?:chat)?|fb|facebook|discord)\\b",
    "\\b(?:follow|find|dm|message|msg|add|reach|contact|ping)\\s+(?:me|us)\\s+(?:on\\s+)?(?:insta(?:gram)?|ig|snap(?:chat)?|fb|facebook|discord)\\b",
  ].join("|"),
  "gi",
);

/**
 * A bare `@handle`. Candidates only — `bareHandleFindings` applies the test
 * that keeps "Senior engineer @Google" out of it.
 *
 * The leading `[^\w.@/]` is what excludes an email and a UPI VPA in one
 * stroke: both have a word character immediately before the `@`, and this
 * requires that there is none.
 */
const BARE_HANDLE = /(?:^|[^\w.@/])@([a-z0-9_](?:[a-z0-9._]{1,28}[a-z0-9_])?)\b/gi;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EMAIL — FAQ SURFACE ONLY
 * ═══════════════════════════════════════════════════════════════════════
 *  A plainly written address. The domain must carry a dot and a real TLD,
 *  which is what keeps this from swallowing a UPI VPA (`ravi@okaxis`) —
 *  that already has its own kind and its own message, and reporting one
 *  thing under two names makes the refusal sentence read like a list of
 *  guesses.
 */
const EMAIL = /\b[a-z0-9][a-z0-9._%+-]{0,62}@(?:[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?\.)+[a-z]{2,24}\b/gi;

/**
 * "ravi dot upsc at gmail dot com" — the spelling people use precisely
 * because they expect a scanner.
 *
 * ⚠️  EVERY BRANCH REQUIRES SOMETHING NO ORDINARY SENTENCE CONTAINS, AND
 *     THE FIRST DRAFT DID NOT.
 *
 *     A rule of the shape `WORD at HOST . TLD` matches "read more at
 *     bpscwala.in" — ordinary copy, and refusing it under the word
 *     "email" would be baffling. So:
 *
 *       1. spelled or bracketed "at" WITH a spelled or bracketed "dot"
 *       2. bracketed "at" with a real dot — brackets are unambiguous
 *       3. plain "at" with a real dot ONLY for a consumer mail host,
 *          because "at gmail.com" is not a sentence anybody writes about
 *          anything other than an email address
 *
 *     What it therefore misses: "ravi at mycoachingsite.in". Recorded as a
 *     miss rather than closed, because closing it is the rule that refuses
 *     "read more at bpscwala.in", and on this surface that is a refusal
 *     with no explanation the creator can act on.
 */
// The `\s*` either side of a bracketed marker is not decoration: people
// write "ravi [at] gmail [dot] com" with spaces, and without it only the
// unspaced form matched.
const AT_BRACKETED = String.raw`\s*(?:\(\s*at\s*\)|\[\s*at\s*\]|\{\s*at\s*\})\s*`;
const AT_SPELLED = String.raw`(?:${AT_BRACKETED}|\s+at\s+)`;
const DOT_BRACKETED = String.raw`\s*(?:\(\s*dot\s*\)|\[\s*dot\s*\]|\{\s*dot\s*\})\s*`;
const DOT_SPELLED = String.raw`(?:${DOT_BRACKETED}|\s+dot\s+)`;
const MAIL_LOCAL = String.raw`[a-z0-9][a-z0-9._%+-]{0,62}`;
const MAIL_HOST = String.raw`[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?`;
const MAIL_TLD = String.raw`(?:com|in|org|net|edu|gov|io|me|info|biz|co)`;
/**
 * Hosts that only ever appear in a sentence as somebody's mailbox.
 *
 * ⚠️  `me` IS DELIBERATELY ABSENT, and finding out why cost a rewrite of
 *     this rule. With a real dot allowed to carry spaces around it, the
 *     sentence "Look at me. In the second half we do mock papers" parses
 *     as local="Look", at, host="me", dot=". ", tld="in" — a refusal on
 *     an entirely ordinary answer. Two changes, not one: `me` is gone AND
 *     the real dot below is tight (`\.`, no surrounding whitespace), so a
 *     full stop that ends a sentence can never be the dot in a domain.
 */
const CONSUMER_MAIL_HOST =
  String.raw`(?:gmail|googlemail|yahoo|ymail|rocketmail|outlook|hotmail|msn|icloud|aol|proton|protonmail|rediffmail|rediff|zoho|gmx|yandex)`;

const EMAIL_SPELLED_OUT = new RegExp(
  [
    `${MAIL_LOCAL}${AT_SPELLED}${MAIL_HOST}${DOT_SPELLED}${MAIL_TLD}\\b`,
    `${MAIL_LOCAL}${AT_BRACKETED}${MAIL_HOST}\\.${MAIL_TLD}\\b`,
    `${MAIL_LOCAL}\\s+at\\s+${CONSUMER_MAIL_HOST}(?:${DOT_SPELLED}|\\.)${MAIL_TLD}\\b`,
  ].join("|"),
  "gi",
);

const RULES: ReadonlyArray<{ kind: ContentFinding["kind"]; re: RegExp }> = [
  { kind: "upi_handle", re: UPI },
  { kind: "payment_host", re: PAYMENT_HOSTS },
  { kind: "messaging_handle", re: MESSAGING },
  { kind: "social_handle", re: SOCIAL },
  { kind: "solicitation", re: SOLICITATION },
];

/**
 * Added for `surface: "faq"` and for nothing else. A separate list rather
 * than a flag inside `RULES` so that reading `RULES` tells you exactly
 * what every caller gets.
 */
const FAQ_RULES: ReadonlyArray<{ kind: ContentFinding["kind"]; re: RegExp }> = [
  { kind: "email_address", re: EMAIL },
  { kind: "email_address", re: EMAIL_SPELLED_OUT },
];

/** True when contact intent appears in the clause leading up to `index`. */
function cueBefore(text: string, index: number): boolean {
  return CONTACT_CUE.test(text.slice(Math.max(0, index - CUE_WINDOW), index));
}

/**
 * Decide whether one run of digits is an Indian mobile number, and whether
 * its shape is one a person writes without meaning to hide anything.
 *
 * `canonical` shapes — ten together, 5+5, 3-3-4 — stand on their own, which
 * is what the original regex did. Everything else (pairs, single digits,
 * odd splits) is only a number when a cue says so.
 */
function mobileFromRun(run: string): { digits: string; canonical: boolean } | null {
  let groups = run.split(/\D+/).filter(Boolean);
  // A country code or trunk zero written as its own group is not part of
  // the shape: "+91 98765 43210" is the same format as "98765 43210".
  if (groups.length > 1 && (groups[0] === "91" || groups[0] === "0")) groups = groups.slice(1);

  let digits = groups.join("");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;

  const lengths = groups.map((g) => g.length);
  /*
   * "Syllabus units 6 7 8 9 10 11 12" is ten digits beginning with a 6.
   * Seven groups, four of them single digits, lengths all over the place —
   * nobody writes a phone number like that, and this is the clause that
   * says so.
   */
  const plausible =
    lengths.length === 1 ||
    (lengths.length <= 5 && lengths.every((n) => n >= 2)) ||
    new Set(lengths).size === 1;
  if (!plausible) return null;

  const shape = lengths.join("-");
  return { digits, canonical: lengths.length === 1 || shape === "5-5" || shape === "3-3-4" };
}

/** Truncated so a finding can be logged and shown to an admin without
 *  reproducing a whole description into the audit trail. */
function excerpt(match: string): string {
  const clean = match.replace(/\s+/g, " ").trim();
  return clean.length > 48 ? `${clean.slice(0, 45)}…` : clean;
}

/**
 * Scan one or more free-text fields for off-platform settlement signals.
 * Returns every distinct finding; an empty array means nothing matched.
 *
 * This is the DEFAULT surface: session titles and descriptions, the mentor
 * bio, and anything else that reaches here. Its behaviour has not changed
 * — the email rule belongs to `scanFaqForOffPlatformContact` alone.
 */
export function scanForOffPlatformContact(...fields: (string | null | undefined)[]): ContentFinding[] {
  return scanSurface("default", fields);
}

/**
 * The FAQ surface: every default rule, plus email addresses.
 *
 * Called by the two FAQ route handlers, `faq/service.ts` (the authority)
 * and the `PoolFaq` editor's pre-save warning. All four run the same
 * function so the warning, the route's sentence and the service's refusal
 * cannot disagree about what is allowed.
 */
export function scanFaqForOffPlatformContact(
  ...fields: (string | null | undefined)[]
): ContentFinding[] {
  return scanSurface("faq", fields);
}

function scanSurface(surface: ScanSurface, fields: (string | null | undefined)[]): ContentFinding[] {
  const text = fields.filter(Boolean).join("\n");
  if (!text.trim()) return [];

  const found: ContentFinding[] = [];
  const seen = new Set<string>();
  const push = (kind: ContentFinding["kind"], key: string, match: string) => {
    const dedupe = `${kind}:${key.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    found.push({ kind, excerpt: excerpt(match) });
  };

  const rules = surface === "faq" ? [...RULES, ...FAQ_RULES] : RULES;
  for (const { kind, re } of rules) {
    // Fresh lastIndex each pass — a shared /g regex is stateful and would
    // skip matches on the second call.
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) push(kind, m[0], m[0]);
  }

  /*
   * A handle only counts when it LOOKS like one (a digit, dot or
   * underscore in it) or when something nearby says it is one. Without
   * that test "Senior engineer @Google" in a mentor bio is refused, and
   * that route refuses rather than reviews.
   */
  BARE_HANDLE.lastIndex = 0;
  for (const m of text.matchAll(BARE_HANDLE)) {
    const handle = m[1] ?? "";
    const at = (m.index ?? 0) + m[0].indexOf("@");
    if (!/[0-9._]/.test(handle) && !cueBefore(text, at)) continue;
    push("social_handle", `@${handle}`, `@${handle}`);
  }

  /*
   * Phone numbers last, so the order of the findings — and therefore the
   * sentence `describeFindings` builds — is unchanged from before the
   * evasion handling existed.
   */
  DIGIT_RUN.lastIndex = 0;
  for (const m of text.matchAll(DIGIT_RUN)) {
    const hit = mobileFromRun(m[0]);
    if (!hit) continue;
    if (!hit.canonical && !cueBefore(text, m.index ?? 0)) continue;
    push("phone_number", hit.digits, m[0]);
  }

  WORD_DIGITS.lastIndex = 0;
  for (const m of text.matchAll(WORD_DIGITS)) push("phone_number", m[0], m[0]);

  return found;
}

/** True when the text should be routed to review rather than published silently. */
export function needsContentReview(...fields: (string | null | undefined)[]): boolean {
  return scanForOffPlatformContact(...fields).length > 0;
}

/** One line an admin queue can display without opening the session. */
export function describeFindings(findings: readonly ContentFinding[]): string {
  if (!findings.length) return "";
  const label: Record<ContentFinding["kind"], string> = {
    upi_handle: "a UPI handle",
    phone_number: "a phone number",
    payment_host: "a payment service",
    messaging_handle: "a messaging handle",
    social_handle: "a social media handle",
    email_address: "an email address",
    solicitation: "an off-platform payment suggestion",
  };
  const kinds = [...new Set(findings.map((f) => f.kind))].map((k) => label[k]);
  return kinds.length === 1
    ? `Contains ${kinds[0]}.`
    : `Contains ${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]}.`;
}

/**
 * The sentence shown to somebody whose text was REFUSED rather than routed
 * to review. Names what was found and what to do instead, because "not
 * allowed" on its own reads as a bug rather than a rule — the lesson
 * already written into `OFFPLATFORM_CONTACT_NOT_ALLOWED` in response.ts.
 *
 * ⚠️  IT NEVER QUOTES THE EXCERPT BACK. The author knows what they typed,
 *     and echoing a phone number into an error message puts it into logs
 *     and screenshots that had no reason to hold it.
 */
export function contactRefusalMessage(findings: readonly ContentFinding[]): string {
  const what = describeFindings(findings).replace(/^Contains /, "").replace(/\.$/, "");
  return (
    `This has not been saved: it ${what ? `contains ${what}` : "contains contact details"}. ` +
    "Take the phone number, email address, handle or payment detail out and say it in " +
    "words instead. " +
    "People read this before they have joined and before they know you, so a way to " +
    "reach you off the platform here is the easiest thing in the product for somebody " +
    "to impersonate — and it leaves both sides without the payment protection and the " +
    "record that make this work."
  );
}
