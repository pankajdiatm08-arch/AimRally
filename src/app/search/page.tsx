import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpenCheck, GraduationCap, Sparkles, UserRound, UsersRound } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SheetSelect from "@/components/ui/SheetSelect";
import SpacedItems from "@/components/ui/SpacedItems";
import { rupees } from "@/lib/format/money";
import { getRuntimeTerms } from "@/lib/config/runtime-terminology";
import { INSTRUCTION_LABEL, INSTRUCTION_LANGUAGES } from "@/config/instruction";
import { freeTextQuery } from "@/lib/api/freeText";
import { getIdentity } from "@/lib/auth/guards";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { store, type LearningRecommendation } from "@/lib/db";
import { learningRecommendations } from "@/lib/recommendations/service";
import { SECTION_HEADING, SECTION_NOTE } from "@/lib/recommendations/sections";
import { searchPanels } from "@/lib/search/panels";
import SearchIntentActions from "./SearchIntentActions";
import SearchInputLive from "./SearchInputLive";
import { searchTopicFor, searchTopicForCategory } from "@/lib/discovery/searchExample";
import { FIELD_COOKIE, FIELD_SEEN_COOKIE, resolveFieldPreference } from "@/lib/landing/fieldChoice";
import { cookies } from "next/headers";
import MyPoolRequests from "./MyPoolRequests";
import WiderNetwork from "@/components/discovery/WiderNetwork";
import QuietShareButton from "@/components/sharing/QuietShareButton";
import DomainArtwork from "@/components/discovery/DomainArtwork";
import Avatar from "@/components/media/Avatar";
import PersonalizationPrompt from "@/components/recommendations/PersonalizationPrompt";

export const metadata = { title: "Search learning opportunities", robots: { index: false, follow: true } };
export const dynamic = "force-dynamic";
// One shared list (`@/config/instruction`), plus this surface's own "any"
// option — three hand-maintained copies had already drifted apart.
const LANGUAGES = [{ code: "", label: "Any medium" }, ...INSTRUCTION_LANGUAGES];
// Legacy labels are a fallback for historical/local data. Published catalogue
// metadata now supplies the label and order for any category an admin adds.
const VERTICAL_CATEGORY_LABELS: Record<string, string> = {
  exam: "Government exams",
  tech: "Technology",
  wellness: "Personal wellbeing",
  vocational: "Technician & vocational",
  career: "Career and soft skills",
  research: "Research",
};

export default async function SearchPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const runtimeTerms = await getRuntimeTerms();
  const sp = await searchParams; const one = (key: string) => (Array.isArray(sp[key]) ? sp[key][0] : sp[key]) ?? "";
  // `freeTextQuery` because a NUL byte in `q` is a hard Postgres driver
  // error, and this page feeds the raw string to three different reads.
  const query = freeTextQuery(one("q")); const vertical = one("vertical"); const language = one("language"); const freeOnly = one("free") === "1";
  const page = Math.max(1, Math.min(Number(one("page") || 1) || 1, 10000)); const limit = 10;
  const [identity, config, deepSearchEnabled, smartEnabled] = await Promise.all([getIdentity(), getConfig(), isEnabled("enableDeepSearch"), isEnabled("enableSmartRecommendations")]);
  const verticals = config.verticals;
  // The search example follows what the page knows (13 Oct review): the
  // learner's own track, else the field a visitor chose, else the admin's
  // featured field (262). Enabled tracks only; nothing known → neutral words.
  const focus = identity ? await store().v16.learnerFocus().catch(() => null) : null;
  const focusTrack = verticals.find((v) => v.key === focus?.primaryVerticalKey) ?? null;
  const chosenField = !focusTrack
    ? resolveFieldPreference({ chosen: (await cookies()).get(FIELD_COOKIE)?.value, seen: (await cookies()).get(FIELD_SEEN_COOKIE)?.value, verticals })
    : null;
  const featuredField = !focusTrack && !chosenField
    ? await store().config.landingSettings().then((s) => s.featuredCategory).catch(() => null)
    : null;
  const searchTopic = focusTrack
    ? searchTopicFor(focusTrack.key, focusTrack.label, focusTrack.searchExample)
    : chosenField
      ? (chosenField.trackKey ? searchTopicFor(chosenField.trackKey, chosenField.label, verticals.find((v) => v.key === chosenField.trackKey)?.searchExample) : searchTopicForCategory(chosenField.category))
      : featuredField && verticals.some((v) => v.category === featuredField && v.key !== "general")
        ? searchTopicForCategory(featuredField)
        : null;
  const peerSharingEnabled = config.flags.enablePeerIntentSuggestions === true;
  const learningSharesEnabled = config.flags.enableLearningShares === true;
  const poolRequestsEnabled = config.flags.enableStandingPoolRequests === true;
  // This is deliberately a layout experiment, not another search engine.
  // A person who already chose a refinement should keep seeing that choice;
  // only a plain, non-empty mobile search is allowed to collapse the optional
  // controls in favour of its answer.
  const showMobileResultsFirst =
    query.trim().length > 0 &&
    config.flags.enableMobileSearchAnswerFirst === true &&
    (identity === null || identity.activeRole === "learner") &&
    !vertical && !language && !freeOnly && one("refine") !== "1";

  /**
   * ⚠️  RESOLVER 2, AND IT RUNS ONLY AFTER LEARNRELAY'S OWN.
   *
   *     Signed-in callers with a real query only. The SQL refuses anything
   *     shorter than three characters and refuses an anonymous caller
   *     outright — this mirrors both so the page does not make a round
   *     trip it knows will come back empty, not so the page can decide.
   *     The database is the authority; this is the display rule agreeing
   *     with it, the same arrangement as `sellableState` and 186.
   */
  const widerNetworkEnabled = config.flags.enableWiderNetworkResults === true;
  const widerNetwork = widerNetworkEnabled && identity && query.trim().length >= 3
    ? await store().externalDiscovery.search(query, 8)
    : [];
  const [myPoolRequestsList, poolSettings] = poolRequestsEnabled && identity
    ? await Promise.all([store().recommendations.myPoolRequests(), store().recommendations.poolRequestSettings()])
    : [[], { defaultExpiryDays: 30, allowLearnerOverride: false }];

  /**
   * Which panels render is decided by `searchPanels`, not inline here — see
   * `src/lib/search/panels.ts`. Three independently-reasonable conditions
   * left one of eight flag combinations rendering nothing at all, and a
   * condition buried in JSX cannot be enumerated. It can now.
   */
  const panels = searchPanels({ smartEnabled, deepSearchEnabled, freeOnly });
  const unified = panels.unified
    ? await learningRecommendations({ query: query || null, vertical: vertical || null, language: language || null, page, limit })
    : null;
  const classic = panels.classic
    ? await store().discovery.search({ query, vertical: vertical || null, language: language || null, freeOnly, limit: 40 })
    : [];
  const results = unified?.items ?? [];

  const verticalsByCategory = new Map<string, typeof verticals>();
  const verticalByKey = new Map(verticals.map((item) => [item.key, item]));
  for (const item of verticals) {
    const list = verticalsByCategory.get(item.category) ?? [];
    list.push(item);
    verticalsByCategory.set(item.category, list);
  }
  const verticalCategoryGroups = Array.from(verticalsByCategory.entries()).sort(([, left], [, right]) => {
    const leftMeta = left[0]; const rightMeta = right[0];
    return (leftMeta?.categorySortOrder ?? 100000) - (rightMeta?.categorySortOrder ?? 100000)
      || (leftMeta?.categoryLabel ?? leftMeta?.category ?? "").localeCompare(rightMeta?.categoryLabel ?? rightMeta?.category ?? "");
  });

  const hrefForPage = (next: number) => {
    const params = new URLSearchParams(); if (query) params.set("q", query); if (vertical) params.set("vertical", vertical); if (language) params.set("language", language); if (freeOnly) params.set("free", "1"); params.set("page", String(next)); return `/search?${params.toString()}`;
  };
  const hrefForRefinement = () => {
    const params = new URLSearchParams(); if (query) params.set("q", query); if (vertical) params.set("vertical", vertical); if (language) params.set("language", language); if (freeOnly) params.set("free", "1"); if (page > 1) params.set("page", String(page)); params.set("refine", "1"); return `/search?${params.toString()}`;
  };

  return <div className="mx-auto max-w-5xl space-y-5 py-2 sm:space-y-6 sm:py-4">
    {/*
      ⚠️  ON A PHONE THE SEARCH BOX MUST BE IN THE FIRST VIEWPORT.

          On iPhone SE this hero — eyebrow, a `text-3xl` four-line
          headline and a three-line paragraph — filled the screen and
          pushed the query input below the fold. For a product whose moat
          is search, that hierarchy is backwards: the visitor scrolls past
          the promise to reach the thing the promise is about.

          Desktop is unchanged and still leads with the full statement.
          Mobile gets a short headline, and the explanation moves BELOW
          the form rather than being deleted — it is worth reading, just
          not before the input.
    */}
    {/* Once someone has searched, they know what the page is and want the
        results (review, 13 Oct): a compact header says what they searched
        for. The full statement stays for an empty Search. */}
    {query.trim() ? (
    <header className="search-hero overflow-hidden p-5 text-primary-foreground sm:px-8 sm:py-6">
      <h1 className="text-xl font-bold tracking-tight sm:text-3xl">Results for “{query.trim().slice(0, 80)}”</h1>
      <p className="mt-1 text-sm text-primary-foreground/85">Classes, learning pools and verified {runtimeTerms.partnersLower} that match your need.</p>
    </header>
    ) : (
    <header className="search-hero overflow-hidden p-5 text-primary-foreground sm:p-9">
      {/* Sentence case, not tracked capitals — the retired eyebrow style. */}
      <p className="text-sm font-medium text-primary-foreground/85">Search one learning need, see the whole network</p>
      <h1 className="mt-2 max-w-3xl text-2xl font-bold tracking-tight sm:mt-3 sm:text-5xl">
        <span className="sm:hidden">Find the right person, pool or class.</span>
        <span className="hidden sm:inline">Classes, learner pools, verified {runtimeTerms.partnersLower} and privacy-safe peers.</span>
      </h1>
      <p className="mt-3 hidden max-w-3xl text-sm leading-relaxed text-primary-foreground/80 sm:mt-4 sm:block sm:text-base">Results use your words, track, language and anything you chose to share. Each one says why it appears.</p>
    </header>
    )}

    <form method="GET" id="search-form" className="search-panel p-4 sm:p-6">
      <label className="label" htmlFor="q">What outcome are you looking for?</label>
      <SearchInputLive initialQuery={query} topic={searchTopic} />
      {showMobileResultsFirst && <div className="mt-4 flex gap-2 sm:hidden">
        {/* Keep an explicit submit for a one- or two-character query. The
            controls below are intentionally not duplicated: SearchInputLive
            and SearchIntentActions both read their unique form fields. */}
        <button className="btn-primary min-w-0 flex-1">Search</button>
        <Link href={hrefForRefinement()} className="btn-ghost min-w-0 flex-1 text-center" aria-label="Open search filters and options">Filters &amp; options</Link>
      </div>}
      <div className={showMobileResultsFirst ? "hidden sm:block" : undefined}>
      <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_auto]">
        {/* Bottom sheets on a phone, native from 640px (9 Oct): same `id`,
            same `name`, same GET submission — see SheetSelect. */}
        <div><label className="label" htmlFor="vertical">Track</label><SheetSelect id="vertical" name="vertical" label="Track" defaultValue={vertical} groups={[{ options: [{ value: "", label: "Any track" }] }, ...verticalCategoryGroups.map(([cat, items]) => ({ label: items[0]?.categoryLabel ?? VERTICAL_CATEGORY_LABELS[cat] ?? cat, options: items.map((item) => ({ value: item.key, label: item.label })) }))]} /></div>
        <div><label className="label" htmlFor="language">{INSTRUCTION_LABEL}</label><SheetSelect id="language" name="language" label={INSTRUCTION_LABEL} defaultValue={language} groups={[{ options: LANGUAGES.map((item) => ({ value: item.code, label: item.label })) }]} /></div>
        <label className="filter-check"><input type="checkbox" name="free" value="1" defaultChecked={freeOnly} /><span>Free classes only</span></label>
      </div>
      {/* The note that used to sit here — "URL-based filters remain shareable,
          bookmarkable and back-button friendly" — described our implementation
          to somebody who just wants to search. The behaviour is unchanged. */}
      <div className="mt-4 flex flex-wrap items-center gap-3"><button className="btn-primary w-full min-w-32 sm:w-auto">Search the network</button><p className="hidden text-xs text-muted-foreground sm:block">Results update as you type from three characters.</p></div>
      <SearchIntentActions query={query} vertical={vertical} language={language} signedIn={Boolean(identity)} peerSharingEnabled={peerSharingEnabled} poolRequestsEnabled={poolRequestsEnabled} defaultExpiryDays={poolSettings.defaultExpiryDays} allowExpiryOverride={poolSettings.allowLearnerOverride} />
      </div>
    </form>

    {/* The explanation the mobile hero no longer carries. Same words. */}
    <p className="text-sm leading-relaxed text-muted-foreground sm:hidden">Results use your words, track, language and anything you chose to share. Each one says why it appears.</p>

    {config.flags.enableHyperPersonalRecommendations === true && <PersonalizationPrompt />}

    {myPoolRequestsList.length > 0 && <MyPoolRequests initial={myPoolRequestsList} />}

    {unified && <section aria-live="polite">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow">Results</p><h2 className="mt-1 text-2xl font-bold">{unified.total === 0 ? "No close match yet" : `${unified.total} relevant option${unified.total === 1 ? "" : "s"}`}</h2></div>{unified.pages > 1 && <p className="text-sm text-muted-foreground">Page {unified.page} of {unified.pages}</p>}</div>
      {results.length ? <ol className="mt-4 grid gap-3 md:grid-cols-2">{results.map((item) => {
        const key = typeof item.metadata.verticalKey === "string" ? item.metadata.verticalKey : null;
        const verticalMeta = key ? verticalByKey.get(key) : undefined;
        return <RecommendationCard key={`${item.kind}:${item.entityId}`} item={item} sharingEnabled={learningSharesEnabled} verticalKey={key} verticalLabel={verticalMeta?.label ?? key} verticalCategory={verticalMeta?.category ?? null} partnerLabel={runtimeTerms.partner} />;
      })}</ol> : <EmptyState query={query} standingRequestsEnabled={poolRequestsEnabled} />}
      {unified.pages > 1 && <nav aria-label="Search pages" className="mt-6 flex items-center justify-between gap-3"><div>{page > 1 && <Link href={hrefForPage(page - 1)} className="btn-ghost gap-2"><ArrowLeft className="h-4 w-4" />Previous</Link>}</div><p className="text-sm font-bold">{page} / {unified.pages}</p><div>{page < unified.pages && <Link href={hrefForPage(page + 1)} className="btn-ghost gap-2">Next<ArrowRight className="h-4 w-4" /></Link>}</div></nav>}
      {/* 249: below the results and their pager, never inside them — these
          are not what was asked for, and are labelled as such. */}
      {(["above_budget", "also_worth_a_look"] as const).map((section) => {
        const rows = section === "above_budget" ? unified.sections?.aboveBudget : unified.sections?.alsoWorthALook;
        if (!rows?.length) return null;
        // Its own muted panel and quieter cards: at a glance, these are NOT
        // equally strong matches (7 Oct visual review).
        return <section key={section} aria-labelledby={`section-${section}`} className="mt-8 rounded-2xl border border-border/70 bg-muted/50 p-4 sm:p-5">
          <h3 id={`section-${section}`} className="text-lg font-bold">{SECTION_HEADING[section]}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{SECTION_NOTE[section]}</p>
          <ol className="mt-4 grid gap-3 md:grid-cols-2">{rows.map((item) => {
            const key = typeof item.metadata.verticalKey === "string" ? item.metadata.verticalKey : null;
            const verticalMeta = key ? verticalByKey.get(key) : undefined;
            return <RecommendationCard key={`${item.kind}:${item.entityId}`} item={item} sharingEnabled={learningSharesEnabled} verticalKey={key} verticalLabel={verticalMeta?.label ?? key} verticalCategory={verticalMeta?.category ?? null} partnerLabel={runtimeTerms.partner} quiet />;
          })}</ol>
        </section>;
      })}
    </section>}

    {!unified && deepSearchEnabled && <section aria-live="polite"><div><p className="eyebrow">Class search</p><h2 className="mt-1 text-2xl font-bold">{classic.length ? `${classic.length} class${classic.length === 1 ? "" : "es"}` : "Nothing matched"}</h2></div>{classic.length ? <ol className="mt-4 space-y-3">{classic.map((item) => <li key={item.sessionId}><Link href={`/sessions/${item.sessionId}`} className="card-interactive group p-4 sm:p-5" aria-label={`${item.title}. Open class`}><div className="flex flex-wrap justify-between gap-3"><div><p className="font-bold group-hover:text-primary">{item.title}</p><p className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted-foreground"><span>{item.mentorName ?? `Verified ${runtimeTerms.partnerLower}`}</span>{item.mentorTitle && <span>{item.mentorTitle}</span>}</p><SessionTime utc={item.scheduledAt} canonicalTz={item.timezone} /></div><div className="text-right"><p className="font-bold">{item.pricePaise ? rupees(item.pricePaise) : "Free"}</p><p className="text-xs text-muted-foreground">{item.enrolled}/{item.capacity} joined</p></div></div>{item.rankReasons.length > 0 && <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground"><strong>Shown because:</strong> <SpacedItems items={item.rankReasons.slice(0, 3)} /></p>}<p className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary">Open class <ArrowRight aria-hidden className="h-3.5 w-3.5" /></p></Link></li>)}</ol> : <EmptyState query={query} standingRequestsEnabled={poolRequestsEnabled} />}</section>}

    {/* Not a 404: /search is a URL people type and a box in the header, so
        the page has to answer. It just points at browsing instead of
        announcing that search has been withheld. */}
    {/*
      ⚠️  AFTER LEARNRELAY'S OWN RESULTS, ALWAYS.

          The order is the product statement: this network first, the
          wider public record second. Putting external results above
          members would advertise people who never signed up over the ones
          who did.

          It renders even when LearnRelay itself found nothing — that is
          the case it is most useful in, and the one the demand-led path
          starts from.
    */}
    {widerNetworkEnabled && <WiderNetwork results={widerNetwork} />}

    {/*
      ⚠️  ONE FLAG COMBINATION RENDERED AN ENTIRELY BLANK PAGE.

          The two engines divide the work by filter:

            unified = smartEnabled && !freeOnly
            classic = deepSearchEnabled && (!smartEnabled || freeOnly)

          so "free classes only" is served by CLASSIC search alone. With
          smart recommendations ON, deep search OFF and the box ticked, both
          are empty — and this notice required `!smartEnabled`, so it was
          hidden too. The visitor got the filter form and nothing under it:
          no results, no empty state, no explanation, no way to tell whether
          there are no free classes or the page is broken.

          The condition is now "nothing above me rendered", which is the
          actual thing this notice is for, rather than a guess at which flag
          combination produces that. Guessing is what left the third
          combination uncovered.
    */}
    {panels.notice && <div className="rounded-2xl border border-border bg-muted p-5 text-sm">
      {panels.noticeIsFreeOnlyGap
        ? <>
            <p className="font-bold">Free-only works on classes, not suggestions</p>
            <p className="mt-1 text-muted-foreground">Clear the price filter to see suggestions, or browse what is running now.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href="/search" className="btn-primary inline-flex">Show recommendations</Link>
              <Link href="/discover" className="btn-ghost inline-flex">See current classes</Link>
            </div>
          </>
        : <>
            <p className="font-bold">Browse what is running now</p>
            <p className="mt-1 text-muted-foreground">Classes and pools are listed by track and by date.</p>
            <Link href="/discover" className="btn-primary mt-3 inline-flex">See current classes</Link>
          </>}
    </div>}
  </div>;
}

function kindLabel(kind: string, partnerLabel: string): string {
  switch (kind) {
    case "session": return "Class";
    case "campaign": return "Learning pool";
    case "mentor": return partnerLabel;
    case "note": return "Note";
    case "peer": return "Opted-in learning peer";
    default: return "Result";
  }
}

/*
 * ⚠️  7 OCT VISUAL-WEIGHT PASS — SEARCH RESULTS ONLY.
 *
 *     Two outside reviews and Gemini agreed: the results read as white
 *     rectangles with one purple icon for every kind, a "Why" that looked like
 *     a footnote, and labelled sections that looked like a second copy of the
 *     main grid. Fixed with the existing tokens (`--domain-h`, accent, muted),
 *     not a new palette: the kind is tinted where there is no learning domain
 *     to tint by, a partner is shown as a person, the reason reads as a
 *     feature, and the extras are visibly quieter. Checkout, receipts, trust
 *     and admin are deliberately untouched — calm is right there.
 */
function RecommendationCard({ item, sharingEnabled, verticalKey, verticalLabel, verticalCategory, partnerLabel, quiet = false }: { item: LearningRecommendation; sharingEnabled: boolean; verticalKey: string | null; verticalLabel: string | null; verticalCategory: string | null; partnerLabel: string; quiet?: boolean }) {
  // One icon per kind (review, 13 Oct): a single opted-in PEER fell through to
  // the group icon a pool uses. (Notes are not in this list's kinds.)
  const icon = item.kind === "session" ? <BookOpenCheck /> : item.kind === "campaign" ? <UsersRound /> : item.kind === "mentor" ? <GraduationCap /> : <UserRound />;
  const meta = item.metadata;
  const price = typeof meta.pricePaise === "number" ? meta.pricePaise : null;
  const showVisual = !quiet && (item.kind === "session" || item.kind === "campaign") && Boolean(verticalLabel);
  // Spaced, not joined by "·" (9 Oct capture review). On wider screens the
  // reasons stay inline; phones put the same explanation behind a native
  // disclosure so a long results list does not repeat a second paragraph per
  // result before a learner can compare the next option.
  const rankReasons = item.rankReasons.length
    ? item.rankReasons.slice(0, 3)
    : ["current and relevant to the selected filters"];
  const reasons = rankReasons.map((reason, i) => <span key={i} className="mr-3 inline-block last:mr-0">{reason}</span>);
  return <li className="search-result-card card-interactive group relative flex h-full flex-col overflow-hidden" data-domain={verticalCategory ?? "general"} data-kind={item.kind} data-quiet={quiet ? "true" : undefined}>
    {/* The 6px `rule`, as on the class cards — the `compact` band rendered
        64px on phones and read as a cut-off banner (3 Oct 2026 review). */}
    {showVisual && verticalLabel && <DomainArtwork verticalKey={verticalKey} verticalLabel={verticalLabel} category={verticalCategory} rule />}
    <div className="flex-1 p-4 sm:p-5">
      {/* The KIND in the reader's words. This printed `item.kind` raw —
          "SESSION", "CAMPAIGN", "MENTOR" — the table names, in tracked
          capitals the design system retired. A partner is a person: their
          lettermark, with the trust ring only where a verified title is
          shown (a picture is never an identity claim). */}
      <div className="flex items-start gap-3">{item.kind === "mentor"
        ? <Avatar name={item.title} userId={item.entityId} size="md" verified={Boolean(item.subtitle)} verifiedTitle={item.subtitle || null} className="shrink-0" />
        : <span className="result-kind-chip grid h-9 w-9 shrink-0 place-items-center rounded-xl sm:h-10 sm:w-10">{icon}</span>}<div className="min-w-0"><p className="badge-label text-primary">{kindLabel(item.kind, partnerLabel)}</p><h3 className="mt-1 break-words text-base font-bold leading-snug sm:text-lg"><Link href={item.href} className="after:absolute after:inset-0 group-hover:text-primary" aria-label={`${item.title}. Open result`}>{item.title}</Link></h3><p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.subtitle}</p></div></div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">{price !== null && <p className="text-lg font-bold">{price === 0 ? "Free" : rupees(price)}</p>}{typeof meta.startsAt === "string" && <SessionTime utc={meta.startsAt} canonicalTz="Asia/Kolkata" />}</div>
      {item.kind === "peer" && <p className="mt-3 rounded-xl border border-primary/20 bg-accent/70 p-3 text-xs leading-relaxed text-accent-foreground">Contact details and exact location stay private. Connection happens only through Learning Circles.</p>}
    </div>
    {/* The reason is a feature of this product, not a footnote. It remains
        visible on wider screens; on phones a native disclosure keeps the
        full explanation available without making every result a second
        paragraph tall. */}
    <div className="flex items-center justify-between gap-3 border-t border-primary/15 bg-accent/70 px-4 py-2.5 sm:px-5">
      <details className="relative z-10 min-w-0 flex-1 sm:hidden">
        <summary className="cursor-pointer text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          <Sparkles className="mr-1 inline h-4 w-4 text-primary" aria-hidden />
          Why this matches
        </summary>
        <p className="mt-2 text-sm leading-relaxed text-foreground/80">
          {rankReasons.map((reason, i) => <span key={i} className="block">{reason}</span>)}
        </p>
      </details>
      <p className="hidden line-clamp-2 text-sm leading-relaxed text-foreground/80 sm:block"><Sparkles className="mr-1 inline h-4 w-4 text-primary" aria-hidden /><strong className="text-foreground">Why this matches:</strong> {reasons}</p>
      {sharingEnabled && item.kind !== "peer" && <span className="relative z-10 shrink-0"><QuietShareButton compact href={item.href} title={item.title} text={`Explore “${item.title}” on this learning network.`} /></span>}
    </div>
  </li>;
}

function EmptyState({ query, standingRequestsEnabled }: { query: string; standingRequestsEnabled: boolean }) { return <div className="empty-state mt-4 p-5 sm:p-7"><h3 className="text-xl font-bold">{query ? `No close match for “${query}” yet` : "Tell us what you want to learn"}</h3><p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">Start a learning pool for it. Once enough people join, a partner can take it on.</p><div className="mt-5 flex flex-wrap gap-2"><Link href={`/campaigns/new${query ? `?title=${encodeURIComponent(query)}` : ""}`} className="btn-primary">Request this learning outcome</Link>{/*
  ⚠️  "Keep looking for me", NOT "Follow the topic".

      "Follow" is a social-feed verb and describes what WE store. What
      the learner is actually buying is persistence: the need stays
      alive and the product keeps working on it after they close the
      tab. That is the demand-led mechanic stated in one button, and
      the zero-result screen is where it matters most — it is the
      moment the product either looks empty or looks like it is on
      your side.

  ⚠️  AND IT IS GATED, BECAUSE IT IS A PROMISE.

      It shipped unconditionally. With `enableStandingPoolRequests`
      off, a zero-result screen promised "we will tell you the moment a
      relevant person, pool or class appears" — from a feature that was
      switched off and would tell them nothing. Found by
      `probe:flag-ui`. Of the three controls that probe caught, this one
      was the worst: the others led somewhere useless, this one made an
      undertaking.
*/}
{standingRequestsEnabled && (
  <>
    <Link href={`/topics${query ? `?topic=${encodeURIComponent(query)}` : ""}`} className="btn-ghost">Keep looking for me</Link>
  </>
)}</div>{standingRequestsEnabled && <p className="mt-3 text-xs text-muted-foreground">We will tell you the moment a relevant person, pool or class appears.</p>}</div>; }
