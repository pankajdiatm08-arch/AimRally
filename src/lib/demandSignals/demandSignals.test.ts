/**
 * 235 — campaign demand signals, the pure half. Every test names the owner's
 * case it executes (S3-<n>, S10-<id>, S3-N<n> for a case added here).
 *
 * The vocabulary is the SEEDED one, read from the mock CSVs exported from
 * migration 235 — this file contains test posts, never vocabulary.
 */
import { describe, expect, it, vi } from "vitest";
import type { AiUnderstanding } from "@/lib/ai/contract";
import { detectLanguage } from "./language";
import { matchSignal } from "./match";
import { prepareSignal, prepareSignalWithAi } from "./pipeline";
import { describeRemoved, sanitiseExcerpt } from "./privacy";
import { analyseText, postOptionsFor, understandCampaign, type CampaignUnderstanding } from "./understand";
import { parseSourceLink } from "./urls";
import { compileVocabulary, type RawVocabulary } from "./vocabularyModel";
import { romanKey } from "./text";
import { excerptClean, platformOfUrl, signalUrlOk } from "./dbRules";
import { parseImport } from "./importFile";
import { runConnector } from "./connectors/run";
import { fakeConnector, resetFakeConnector } from "./connectors/fake";
import { demandConnector, registerDemandConnector, unregisterDemandConnector } from "./connectors/registry";
import type { DemandConnector } from "./connectors/types";
import { seedRawVocabulary, seedSynonyms, seedVocabulary } from "./seedVocabulary.testkit";

const V = seedVocabulary();
const SYN = seedSynonyms();

function pool(title: string, verticalKey = "general", extra: Partial<Parameters<typeof understandCampaign>[0]> = {}): CampaignUnderstanding {
  return understandCampaign(
    { title, verticalKey, verticalLabel: null, status: "gathering_learners", mentorId: null, ...extra },
    V,
    { synonyms: SYN },
  );
}
const read = (text: string, c?: CampaignUnderstanding) => analyseText(text, V, c ? postOptionsFor(c, SYN) : { synonyms: SYN });
const keys = (u: { concepts: Array<{ key: string }> }) => u.concepts.map((c) => c.key);

describe("romanised Hindi: one key for every spelling", () => {
  it.each([
    [["chahiye", "chahie", "chaiye", "chahiya"]],
    [["liye", "lie"]],
    [["bataiye", "bataie", "bataye"]],
    [["padhai", "padhaai"]],
    [["taiyari", "tayari", "taiyaari"]],
    [["zarurat", "jarurat", "zaroorat", "jaroorat"]],
    [["theek", "thik"]],
    [["mujhe", "mujhey"]],
  ])("collapses %j to one key", (family) => {
    expect(new Set(family.map(romanKey)).size).toBe(1);
  });
  it("keeps different words apart: chai (tea) is not chahiye, hai is not hain", () => {
    expect(romanKey("chai")).not.toBe(romanKey("chahiye"));
    expect(romanKey("hai")).not.toBe(romanKey("hain"));
  });
});

describe("language detection — scripts in code, markers from the vocabulary", () => {
  it.each([
    ["S3-10 Hindi", "मुझे पाइथन इंटरव्यू की तैयारी के लिए मेंटर चाहिए", "hi", "Deva"],
    ["Marathi", "मला बीपीएससी मुख्य परीक्षेसाठी मार्गदर्शक हवा आहे", "mr", "Deva"],
    ["S3-11 Bengali mixed with English", "আমি Python interview preparation-এর জন্য mentor খুঁজছি", "bn", "Beng"],
    ["S3-12 Tamil", "எனக்கு பைதான் இன்டர்வியூ தயாரிப்புக்கு ஒரு வழிகாட்டி தேவை", "ta", "Taml"],
    ["S3-13 Telugu", "నేను వారాంతాల్లో పైథాన్ ఇంటర్వ్యూ ప్రిపరేషన్ నేర్పిస్తాను", "te", "Telu"],
    ["Urdu", "مجھے پائتھن انٹرویو کی تیاری کے لیے استاد چاہیے", "ur", "Arab"],
    ["Gujarati", "મને પાયથન શીખવા માટે શિક્ષક જોઈએ", "gu", "Gujr"],
    ["S3-9 Hinglish", "JEE rotation samajh nahi aa raha, weekend teacher chahiye", "hi-Latn", "Latn"],
    ["English", "Need BPSC mains answer writing practice", "en", "Latn"],
  ])("%s → %s", (_name, text, language, script) => {
    const g = detectLanguage(text, V);
    expect(g.language).toBe(language);
    expect(g.script).toBe(script);
  });
  it("S3-11 a Bengali post with English nouns is Bengali, mixed with English", () => {
    expect(detectLanguage("আমি Python interview preparation-এর জন্য mentor খুঁজছি", V).mixedWithEnglish).toBe(true);
  });
  it("S3-18 a very short post is marked uncertain, never silently certain", () => {
    const g = detectLanguage("BPSC mains?", V);
    expect(g.language).toBe("und");
    expect(g.confidence).toBe("low");
  });
  it("fails safe without the vocabulary: scripts are still named, nothing else is guessed", () => {
    const empty = compileVocabulary({ concepts: [], terms: [], lexicon: [] }, { degraded: true });
    expect(detectLanguage("বিপিএসসি ইন্টারভিউ", empty).language).toBe("bn");
    expect(detectLanguage("JEE rotation samajh nahi aa raha", empty).language).toBe("und");
  });
});

describe("S3-1…8 understanding a pool's own words", () => {
  it("S3-1 Weekend JEE Physics rotational motion, Hindi/English, ₹500", () => {
    const c = pool("Weekend JEE Physics rotational motion, Hindi/English, ₹500");
    expect(keys(c)).toEqual(expect.arrayContaining(["jee", "physics", "rotational_motion"]));
    expect(c.schedule).toContain("weekend");
    expect(c.mentionedLanguages).toEqual(expect.arrayContaining(["hi", "en"]));
    expect(c.pricePaise).toBe(50_000);
    expect(c.targetPersona).toBe("learner");
  });
  it("S3-2 Need Python/Django mentor for weekend interview prep → recruits a mentor", () => {
    const c = pool("Need Python/Django mentor for weekend interview prep", "fde");
    expect(keys(c)).toEqual(expect.arrayContaining(["python", "django", "interview", "mentor"]));
    expect(c.schedule).toContain("weekend");
    expect(c.targetPersona).toBe("mentor");
  });
  it("S3-3 every constraint captured on its own", () => {
    const c = pool("UPSC Geography optional, Hindi preferred, online, evenings");
    expect(keys(c)).toEqual(expect.arrayContaining(["upsc", "geography", "optional_subject"]));
    expect(c.languageRule).toEqual({ code: "hi", strength: "preferred" });
    expect(c.mode).toBe("online");
    expect(c.schedule).toContain("evening");
  });
  it("S3-4 'Spring mentor needed' is Spring Boot in a software track, and ambiguous elsewhere", () => {
    const software = pool("Spring mentor needed", "fde");
    expect(keys(software)).toContain("spring_boot");
    expect(software.resolved.some((r) => r.word === "spring")).toBe(true);
    const elsewhere = pool("Spring mentor needed", "general");
    expect(keys(elsewhere)).not.toContain("spring_boot");
    expect(elsewhere.ambiguous).toContain("spring");
  });
  it("S3-5 typos: 'pyhton intervw mentor wekend' → Python interview mentor weekend", () => {
    const u = read("pyhton intervw mentor wekend");
    expect(keys(u)).toEqual(expect.arrayContaining(["python", "interview", "mentor"]));
    expect(u.schedule).toContain("weekend");
    expect(u.corrections).toEqual(expect.arrayContaining([{ from: "pyhton", to: "python" }, { from: "wekend", to: "weekend" }]));
  });
  it("S3-6 'Advanced Python, not beginner' excludes beginners, and a beginner post is marked down", () => {
    const c = pool("Advanced Python, not beginner", "fde");
    expect(c.levels).toContain("advanced");
    expect(c.excludedLevels).toContain("beginner");
    const beginner = matchSignal(c, read("Need a Python mentor, I am a beginner", c));
    const advanced = matchSignal(c, read("Need a Python mentor for advanced topics", c));
    expect(beginner.flags.levelMismatch).toBe(true);
    expect(beginner.score).toBeLessThan(advanced.score);
  });
  it("S3-7 'Hindi only': a post in another language never reads as a strong match", () => {
    const c = pool("BPSC interview practice, Hindi only", "bpsc");
    expect(c.languageRule).toEqual({ code: "hi", strength: "only" });
    const english = matchSignal(c, read("Need BPSC interview practice partner urgently, looking for a mentor", c));
    const hindi = matchSignal(c, read("बीपीएससी इंटरव्यू की तैयारी के लिए मेंटर चाहिए", c));
    expect(english.flags.languageMismatch).toBe(true);
    expect(english.score).toBeLessThanOrEqual(30);
    expect(hindi.score).toBeGreaterThan(english.score);
  });
  it("S3-8 'Hindi preferred': Hindi and Hinglish rank higher, English stays visible", () => {
    const c = pool("BPSC interview practice, Hindi preferred", "bpsc");
    const english = matchSignal(c, read("Looking for BPSC interview practice mentor", c));
    const hinglish = matchSignal(c, read("BPSC interview ke liye mentor chahiye", c));
    expect(english.relevant).toBe(true);
    expect(hinglish.score).toBeGreaterThan(english.score);
  });
});

describe("S3-9…18 multilingual posts against pools", () => {
  const jee = pool("Weekend JEE Physics — rotational motion");
  const python = pool("Python interview mentoring", "fde");
  it("S3-9 Hinglish: JEE, physics, rotational motion, a teacher wanted, at the weekend", () => {
    const u = read("JEE rotation samajh nahi aa raha, weekend teacher chahiye", jee);
    expect(keys(u)).toEqual(expect.arrayContaining(["jee", "rotational_motion", "physics", "mentor"]));
    expect(u.intent).toBe("seeking");
    expect(u.wantsMentor).toBe(true);
    expect(u.schedule).toContain("weekend");
    const m = matchSignal(jee, u);
    expect(m.relevant).toBe(true);
    expect(m.band).toBe("strong");
    expect(m.reasons).toEqual(expect.arrayContaining(["JEE ✓", "Physics ✓", "Rotational motion ✓", "Weekend ✓"]));
  });
  it.each([
    ["S3-10 Hindi", "मुझे पाइथन इंटरव्यू की तैयारी के लिए मेंटर चाहिए", "पाइथन"],
    ["S3-11 Bengali", "আমি Python interview preparation-এর জন্য mentor খুঁজছি", "python"],
    ["S3-12 Tamil", "எனக்கு பைதான் இன்டர்வியூ தயாரிப்புக்கு ஒரு வழிகாட்டி தேவை", "பைதான்"],
  ])("%s post matches the Python interview pool with no English keyword needed", (_n, text, word) => {
    const u = read(text, python);
    expect(u.intent).toBe("seeking");
    const m = matchSignal(python, u);
    expect(m.relevant).toBe(true);
    expect(m.matchedTerms.map((t) => t.concept)).toEqual(expect.arrayContaining(["python", "interview"]));
    expect(m.matchedTerms.find((t) => t.concept === "python")?.term).toBe(word);
  });
  it("S3-13 Telugu: a mentor offering weekend Python interview coaching", () => {
    const u = read("నేను వారాంతాల్లో పైథాన్ ఇంటర్వ్యూ ప్రిపరేషన్ నేర్పిస్తాను", python);
    expect(u.intent).toBe("offering");
    expect(keys(u)).toEqual(expect.arrayContaining(["python", "interview"]));
    expect(u.schedule).toContain("weekend");
  });
  it("S3-14 the language of the post and the language asked for are kept apart", () => {
    const u = read("English interview hai but Hindi me explanation chahiye");
    expect(u.language.language).toBe("hi-Latn");
    expect(u.requestedLanguage).toBe("hi");
  });
  it("S3-15 an English pool matches a Hindi post", () => {
    const c = pool("BPSC mains answer writing", "bpsc");
    const m = matchSignal(c, read("बीपीएससी मुख्य परीक्षा के उत्तर लेखन के लिए मेंटर चाहिए", c));
    expect(m.relevant).toBe(true);
    expect(m.matchedTerms.map((t) => t.concept)).toEqual(expect.arrayContaining(["bpsc", "mains", "answer_writing"]));
  });
  it("S3-16 a pool titled in Hindi matches an English post", () => {
    const c = pool("बीपीएससी मुख्य परीक्षा उत्तर लेखन अभ्यास", "bpsc");
    const m = matchSignal(c, read("Looking for BPSC mains answer writing practice", c));
    expect(m.relevant).toBe(true);
    expect(m.matchedTerms.map((t) => t.concept)).toEqual(expect.arrayContaining(["bpsc", "mains", "answer_writing"]));
  });
  it("S3-17 / S10-P7 the original is stored verbatim; the reading is kept beside it, never in place of it", () => {
    const c = pool("BPSC interview practice", "bpsc");
    const text = "बीपीएससी इंटरव्यू की तैयारी के लिए मेंटर चाहिए";
    const out = prepareSignal({ url: "https://www.reddit.com/r/bpsc/comments/abc123/", text }, c, V);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.signal.row.excerpt).toBe(text);
    expect(out.signal.row.matched_terms.length).toBeGreaterThan(0);
  });
  it("S3-24 a popular post about another exam is refused for a Python pool, however popular", () => {
    const out = prepareSignal(
      { url: "https://www.reddit.com/r/upsc/comments/pop123/", text: "Most upvoted UPSC prelims strategy thread — anyone suggest a mentor? 5k likes" },
      pool("Python interview prep", "fde"),
      V,
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.code).toBe("NOT_RELEVANT");
    expect(out.message).toMatch(/UPSC/);
  });
  it("S3-21 a public 'available for mentoring' post is a potential mentor", () => {
    expect(read("Available for weekend NEET Biology mentoring").intent).toBe("offering");
  });
  it("S3-22 an 18-month-old post ranks below the same post from yesterday", () => {
    const c = pool("BPSC interview practice", "bpsc");
    const u = read("Need BPSC interview guidance", c);
    const now = new Date("2026-10-04T00:00:00Z");
    const fresh = matchSignal(c, u, { postedAt: "2026-10-03T00:00:00Z", now });
    const old = matchSignal(c, u, { postedAt: "2025-04-04T00:00:00Z", now });
    expect(fresh.score).toBeGreaterThan(old.score);
    expect(old.flags.stale).toBe(true);
  });
  it("S3-23 'Looking for a mentor right now' ranks materially above 'interesting topic'", () => {
    const c = pool("BPSC interview practice", "bpsc");
    const explicit = matchSignal(c, read("Looking for a BPSC mentor right now", c));
    const casual = matchSignal(c, read("Interesting BPSC topic", c));
    expect(explicit.score - casual.score).toBeGreaterThanOrEqual(15);
  });
});

describe("S3-N1 a new term added at runtime is picked up with no code change", () => {
  const post = "டிஎன்பிஎஸ்சி தேர்வுக்கு ஒரு வழிகாட்டி தேவை";
  it("before the row exists the Tamil exam name is unknown; after it, the post matches", () => {
    const before = understandCampaign({ title: "TNPSC weekend coaching", verticalKey: "general" }, V);
    expect(matchSignal(before, analyseText(post, V, postOptionsFor(before))).relevant).toBe(false);

    const raw: RawVocabulary = seedRawVocabulary();
    raw.terms.push({ conceptKey: "state_psc", term: "டிஎன்பிஎஸ்சி", languageCode: "ta" });
    const V2 = compileVocabulary(raw);
    const after = understandCampaign({ title: "TNPSC weekend coaching", verticalKey: "general" }, V2);
    const m = matchSignal(after, analyseText(post, V2, postOptionsFor(after)));
    expect(m.relevant).toBe(true);
    expect(m.matchedTerms[0]).toMatchObject({ term: "டிஎன்பிஎஸ்சி", concept: "state_psc" });
  });
  it("a whole new concept works the same way", () => {
    const raw = seedRawVocabulary();
    raw.concepts.push({ key: "tnpsc_group4", label: "TNPSC Group 4", kind: "exam", families: ["govt_jobs"], implies: [], verticals: [] });
    raw.terms.push({ conceptKey: "tnpsc_group4", term: "group 4", languageCode: "en" }, { conceptKey: "tnpsc_group4", term: "குரூப் 4", languageCode: "ta" });
    const V3 = compileVocabulary(raw);
    const c = understandCampaign({ title: "Group 4 weekend batch", verticalKey: "general" }, V3);
    expect(matchSignal(c, analyseText("குரூப் 4 தேர்வுக்கு உதவி தேவை", V3, postOptionsFor(c))).relevant).toBe(true);
  });
});

describe("privacy — nothing that identifies the poster is stored", () => {
  it("strips phone, email, handle hand-overs and @handles, and says so", () => {
    const out = sanitiseExcerpt("Need BPSC mentor. Call me on 98765 43210 or mail ravi.k@gmail.com, insta: ravi_k99 or @ravi.k", V);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.excerpt).not.toMatch(/98765|ravi/i);
    expect(out.removed).toEqual(expect.arrayContaining(["phone", "email", "handle"]));
    expect(excerptClean(out.excerpt)).toBe(true);
    expect(describeRemoved(out.removed)).toMatch(/never stored/);
  });
  it("strips a phone number written in Devanagari digits", () => {
    const out = sanitiseExcerpt("संपर्क ९८७६५४३२१० बीपीएससी मेंटर चाहिए", V);
    expect(out.ok && out.excerpt).not.toMatch(/[९८७६५४३२१०]{10}/);
    expect(out.ok && out.removed).toContain("phone");
  });
  it.each([
    ["My name is Rahul Sharma and I need a BPSC mentor", "Rahul"],
    ["मेरा नाम राहुल है, बीपीएससी मेंटर चाहिए", "राहुल"],
  ])("removes the name after a self-introduction: %s", (text, name) => {
    const out = sanitiseExcerpt(text, V);
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.excerpt).not.toContain(name);
  });
  it("keeps ordinary numbers: five cutoffs are not a phone number", () => {
    const out = sanitiseExcerpt("BPSC cutoffs were 95 92 88 85 80, need a mentor", V);
    expect(out.ok && out.excerpt).toContain("95 92 88 85 80");
  });
  it.each([
    ["spelled-out email", "BPSC mentor chahiye, write to ravi at gmail dot com"],
    ["digits written as words", "need mentor, call nine eight seven six five four three two one zero"],
  ])("REFUSES what cannot be stripped precisely: %s", (_n, text) => {
    const out = sanitiseExcerpt(text, V);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.code).toBe("CONTACT_DETAILS_NOT_ALLOWED");
  });
  it("cuts a long post to 500 characters at a word", () => {
    const out = sanitiseExcerpt(`${"बीपीएससी मुख्य परीक्षा ".repeat(60)}`, V);
    expect(out.ok && out.excerpt.length).toBeLessThanOrEqual(500);
    expect(out.ok && out.truncated).toBe(true);
  });
});

describe("links — the exact post, never a person (S10-P2, P3, P12)", () => {
  it.each([
    ["https://x.com/somebody/status/1790000000000000001?s=20", "https://x.com/i/status/1790000000000000001", "x"],
    ["https://www.linkedin.com/posts/someone_bpsc-activity-7111111111111111111-abcd", "https://www.linkedin.com/feed/update/urn:li:activity:7111111111111111111/", "linkedin"],
    ["https://www.quora.com/Who-teaches-BPSC-mains-best/answer/Some-Person", "https://www.quora.com/Who-teaches-BPSC-mains-best", "quora"],
    ["https://youtu.be/dQw4w9WgXcQ?si=xyz", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube"],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&lc=UgxABCDEF123", "https://www.youtube.com/watch?v=dQw4w9WgXcQ&lc=UgxABCDEF123", "youtube"],
    ["https://old.reddit.com/r/BPSC/comments/abc123/need_mentor/def456/?context=3", "https://www.reddit.com/r/BPSC/comments/abc123/_/def456/", "reddit"],
    ["https://www.facebook.com/groups/bpscaspirants/permalink/123456789/", "https://www.facebook.com/groups/bpscaspirants/posts/123456789/", "facebook"],
    ["https://t.me/s/bpsc_group/4521", "https://t.me/bpsc_group/4521", "telegram"],
    ["https://forum.example.org/thread/12?utm_source=x&id=5", "https://forum.example.org/thread/12?id=5", "web"],
  ])("%s → %s", (input, url, platform) => {
    const r = parseSourceLink(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.link.url).toBe(url);
    expect(r.link.platform).toBe(platform);
    // The database accepts exactly what TypeScript produced.
    expect(signalUrlOk(r.link.url)).toBe(true);
    expect(platformOfUrl(r.link.url)).toBe(platform);
  });
  it.each([
    ["http://www.reddit.com/r/x/comments/abc123/", "INSECURE_URL"],
    ["javascript:alert(1)", "INSECURE_URL"],
    ["https://user:pass@www.reddit.com/r/x/comments/abc123/", "MALFORMED_URL"],
    ["https://bit.ly/3abc", "SHORTENER_NOT_ALLOWED"],
    ["https://www.reddit.com/user/somebody/", "PROFILE_LINK_NOT_ALLOWED"],
    ["https://wa.me/919876543210", "PROFILE_LINK_NOT_ALLOWED"],
    ["https://www.youtube.com/@somecreator", "PROFILE_LINK_NOT_ALLOWED"],
    ["https://www.linkedin.com/in/someone/", "PROFILE_LINK_NOT_ALLOWED"],
    ["https://www.instagram.com/someone/", "PROFILE_LINK_NOT_ALLOWED"],
    ["https://www.reddit.com/r/BPSC/", "NOT_A_POST_LINK"],
    ["https://chat.whatsapp.com/AbCdEf123", "NOT_A_POST_LINK"],
    ["https://xn--80ak6aa92e.com/post/1", "MALFORMED_URL"],
    ["https://192.168.1.10/post", "MALFORMED_URL"],
  ])("refuses %s (%s)", (input, code) => {
    const r = parseSourceLink(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problem.code).toBe(code);
  });
});

describe("the pipeline", () => {
  const c = pool("BPSC interview practice", "bpsc");
  it("S10-P10 a WhatsApp message has no link and none is invented", () => {
    const out = prepareSignal({ platform: "whatsapp", text: "বিপিএসসি ইন্টারভিউ প্রস্তুতির জন্য মেন্টর দরকার" }, c, V);
    expect(out.ok && out.signal.row.source_url).toBeNull();
    expect(out.ok && out.signal.row.platform).toBe("whatsapp");
  });
  it("any other platform needs its link", () => {
    const out = prepareSignal({ platform: "reddit", text: "Need BPSC interview mentor" }, c, V);
    expect(out.ok).toBe(false);
  });
  it("a post dated in the future is refused", () => {
    const out = prepareSignal({ url: "https://www.reddit.com/r/bpsc/comments/abc123/", text: "Need BPSC interview mentor", postedAt: "2999-01-01" }, c, V);
    expect(out.ok).toBe(false);
  });
  it("S3-102 / S3-110 the poster's own 'do not contact' is kept with the signal", () => {
    const out = prepareSignal({ url: "https://www.reddit.com/r/bpsc/comments/abc124/", text: "Need BPSC interview tips here, please do not contact me" }, c, V);
    expect(out.ok && out.signal.row.opt_out).toBe(true);
  });
});

describe("S3-108 the AI seam: AI first, the vocabulary underneath, nothing personal sent", () => {
  const c = pool("BPSC interview practice", "bpsc");
  const input = { url: "https://www.reddit.com/r/bpsc/comments/aia123/", text: "Need BPSC interview mentor, call 98765 43210" };
  function fakeAi(answers: { post?: unknown; match?: unknown; throws?: boolean }): AiUnderstanding & { prompts: string[] } {
    const prompts: string[] = [];
    return {
      prompts,
      async structured(task, prompt) {
        prompts.push(prompt.user);
        if (answers.throws) throw new Error("provider down");
        const value = task === "understand_post" ? answers.post : answers.match;
        return value ? ({ value, provider: "fake", model: "fake-1", cached: false } as never) : null;
      },
      async status() {
        return { enabled: true, providers: [] };
      },
    };
  }
  it("with AI null the result is exactly the vocabulary path", async () => {
    const det = prepareSignal(input, c, V);
    const withNull = await prepareSignalWithAi(input, c, "BPSC interview practice", V, { ai: null });
    expect(withNull).toEqual(det);
  });
  it("the AI only ever sees the excerpt with contact details stripped", async () => {
    const ai = fakeAi({});
    await prepareSignalWithAi(input, c, "BPSC interview practice", V, { ai });
    expect(ai.prompts.length).toBeGreaterThan(0);
    for (const p of ai.prompts) expect(p).not.toMatch(/98765/);
  });
  it("an AI answer is folded in — unknown concepts dropped, the score averaged, reasons labelled", async () => {
    const ai = fakeAi({
      post: { language: "en", intent: "seeking_help", isAskingForHelp: true, concepts: ["bpsc", "invented subject"], cues: [], confidence: 0.9 },
      match: { score: 0.9, matches: true, reasons: ["asks for BPSC interview practice"], confidence: 0.9 },
    });
    const out = await prepareSignalWithAi(input, c, "BPSC interview practice", V, { ai });
    const det = prepareSignal(input, c, V);
    expect(out.ok && det.ok).toBe(true);
    if (!out.ok || !det.ok) return;
    expect(out.signal.match.reasons).toContain("AI: asks for BPSC interview practice");
    expect(out.signal.row.score).toBe(Math.round((det.signal.row.score + 90) / 2));
    expect(out.signal.row.matched_terms.every((t) => V.conceptByKey.has(t.concept))).toBe(true);
  });
  it("the AI cannot make an off-topic post relevant", async () => {
    const ai = fakeAi({ match: { score: 0.99, matches: true, reasons: ["looks great"], confidence: 0.9 } });
    const out = await prepareSignalWithAi(
      { url: "https://www.reddit.com/r/upsc/comments/aib123/", text: "UPSC prelims strategy, need a mentor" },
      pool("Python interview prep", "fde"),
      "Python interview prep",
      V,
      { ai },
    );
    expect(out.ok).toBe(false);
  });
  it("a provider that throws is the null path, never an error", async () => {
    const out = await prepareSignalWithAi(input, c, "BPSC interview practice", V, { ai: fakeAi({ throws: true }) });
    expect(out).toEqual(prepareSignal(input, c, V));
  });
});

describe("connectors — official APIs, the organiser's own credentials, never stored", () => {
  const sleep = vi.fn(async () => undefined);
  it("S3-44 / S3-48 each source on its own: one fails, one is rate-limited then served, the run is partial", async () => {
    resetFakeConnector();
    const out = await runConnector({
      connector: fakeConnector, credentials: { token: "secret-token-123" }, sources: ["bpsc", "down-1", "limited-1"], query: "", maxPosts: 100, sleep,
    });
    const byName = Object.fromEntries(out.sourceResults.map((s) => [s.source, s]));
    expect(byName.bpsc?.ok).toBe(true);
    expect(byName["down-1"]?.ok).toBe(false);
    expect(byName["limited-1"]?.ok).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(out)).not.toContain("secret-token-123");
  });
  it("a refused credential is reported with an action and not retried", async () => {
    sleep.mockClear();
    const out = await runConnector({ connector: fakeConnector, credentials: { token: "invalid" }, sources: ["bpsc"], query: "", maxPosts: 10, sleep });
    expect(out.sourceResults[0]?.ok).toBe(false);
    expect(out.sourceResults[0]?.error).toMatch(/Check the key/);
    expect(sleep).not.toHaveBeenCalled();
  });
  it("S3-127 a connector registered at runtime is used by the same pipeline; removing it leaves stored signals alone", async () => {
    const custom: DemandConnector = {
      key: "custom_api", label: "Custom", credentialFields: ["key"],
      async fetchPage() {
        return { posts: [{ url: "https://www.reddit.com/r/bpsc/comments/cus123/", text: "BPSC interview mentor chahiye" }], nextCursor: null };
      },
    };
    registerDemandConnector(custom);
    expect(demandConnector("custom_api")).toBe(custom);
    const run = await runConnector({ connector: custom, credentials: { key: "k" }, sources: ["one"], query: "", maxPosts: 10, sleep });
    const out = prepareSignal(run.posts[0]!, pool("BPSC interview practice", "bpsc"), V);
    expect(out.ok).toBe(true);
    unregisterDemandConnector("custom_api");
    expect(demandConnector("custom_api")).toBeNull();
  });
});

describe("staff import file", () => {
  it("S10-P9 reads only url, platform, text and posted_at — an author or phone column is ignored", () => {
    const csv = "url,author,phone,text,posted_at\nhttps://www.reddit.com/r/bpsc/comments/imp123/,Rahul,9876543210,Need BPSC mains mentor,2026-10-01\n";
    const parsed = parseImport("csv", csv);
    expect(parsed.rows).toHaveLength(1);
    expect(JSON.stringify(parsed.rows)).not.toMatch(/Rahul|9876543210/);
  });
});
