import { ExternalLink } from "lucide-react";
import type { ExternalResult } from "@/lib/db";
/*
 * ⚠️  THIS LINE RENDERED THE WRONG PRODUCT NAME TO USERS.
 *
 *     It read `<strong>not on {`LearnRelay`}</strong>` — a hardcoded
 *     literal, and the PREVIOUS name, surviving the rename to AimRally. The
 *     rule has always been `brand.name` from `@/config/brand`, never a
 *     literal, because the name is not settled.
 *
 *     Worth noting the shape that hid it: a template literal inside a JSX
 *     expression. A plain-text scan for the old name in rendered output
 *     does not match `{`LearnRelay`}` the way it matches `LearnRelay`, and
 *     the repo has no check enforcing the brand-literal rule at all — the
 *     audit that found this confirmed there is no clause for it in any
 *     verify script. So this was invisible to every automated gate we have.
 */
import { brand } from "@/config/brand";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  EXTERNAL PUBLIC RESULT — NOT A MEMBER
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Resolver 2. LearnRelay's own people, pools and classes come first; this
 *  is what public evidence says exists beyond them.
 *
 *  ⚠️  THE LABEL IS THE FEATURE, NOT A DISCLAIMER BOLTED ON.
 *
 *      Everything here is about somebody who has not signed up, has not
 *      agreed to anything, and may not know this product exists. Rendering
 *      them in the same card as a verified partner would be a claim about
 *      them — so the card says what it is, in words, above the name.
 *
 *  ⚠️  EVERY CLAIM SHOWS ITS SOURCE, AND THE SOURCE IS A LINK.
 *
 *      "Why matched" is not decoration. A match asserted without evidence
 *      is unfalsifiable, and the person it is about cannot correct it.
 *      Showing the URL lets a learner check in one click and lets the
 *      subject see exactly what was said and where it came from.
 *
 *  ⚠️  NO CONTACT AFFORDANCE HERE AT ALL. Inviting an external result is a
 *      different permission behind a different flag
 *      (`enableExternalResultInvites`), because finding somebody and
 *      messaging them are not the same act. There is deliberately no
 *      "message" button on this card even when that flag is on — the
 *      invitation route goes through an approved channel, never through
 *      contact details scraped from a source.
 */

/** Confidence as a word. A precise-looking number invites false precision. */
function strength(confidence: number): string {
  if (confidence >= 85) return "Strong match";
  if (confidence >= 65) return "Likely match";
  return "Possible match";
}

const SOURCE_LABEL: Record<ExternalResult["evidence"][number]["sourceType"], string> = {
  paper: "Paper",
  institutional_page: "Institutional page",
  talk: "Talk",
  public_profile: "Public profile",
  article: "Article",
  repository: "Repository",
  community_post: "Community post",
  dataset: "Dataset",
};

const KIND_LABEL: Record<ExternalResult["kind"], string> = {
  person: "Person",
  organisation: "Organisation",
  community: "Community",
};

export default function WiderNetwork({ results }: { results: ExternalResult[] }) {
  if (results.length === 0) return null;

  return (
    <section aria-labelledby="wider-network-heading" className="mt-8">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="eyebrow">Wider network</p>
          <h2 id="wider-network-heading" className="mt-1 text-2xl font-bold">
            {results.length} found in public sources
          </h2>
        </div>
      </div>

      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        These people, organisations and communities are <strong>not on {brand.name}</strong>.
        They appear because public sources say they work on this. Nothing here
        is a profile they created, and none of them has been contacted.
      </p>

      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {results.map((r) => (
          <li key={r.id} className="card flex h-full flex-col p-5">
            <div className="flex flex-wrap items-center gap-2">
              {/* Said before the name, so it is read before the person is.
                  `badge-label` is chip text in sentence case, like every
                  other chip; 10px bold capitals were the retired treatment. */}
              <span className="badge-label rounded-full border border-border bg-muted px-2 py-0.5 text-muted-foreground">
                External public result
              </span>
              <span className="badge-label text-muted-foreground">
                {KIND_LABEL[r.kind]}
              </span>
              {r.claimed && (
                /* They claimed it themselves — the only route from public
                   evidence into the identity model. */
                <span className="badge-label rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-success">
                  Claimed by them
                </span>
              )}
            </div>

            <h3 className="mt-2 break-words text-lg font-bold leading-snug">
              {r.displayName}
            </h3>
            {r.headline && (
              <p className="mt-1 text-sm text-muted-foreground">{r.headline}</p>
            )}

            <p className="mt-3 text-xs font-medium text-primary">
              {strength(r.bestConfidence)}
            </p>

            <div className="mt-2 border-t border-border pt-3">
              <p className="eyebrow">Why it matched</p>
              <ul className="mt-2 space-y-2">
                {r.evidence.slice(0, 3).map((e) => (
                  <li key={e.sourceUrl} className="text-xs leading-relaxed">
                    <span className="text-muted-foreground">{e.claim}</span>
                    <br />
                    <a
                      href={e.sourceUrl}
                      target="_blank"
                      /* An untrusted third-party URL. Same treatment as
                         mentor profile links (S12.2). */
                      rel="noopener noreferrer nofollow"
                      className="inline-flex items-center gap-1 font-semibold text-primary underline-offset-2 hover:underline"
                    >
                      {SOURCE_LABEL[e.sourceType]}
                      <ExternalLink className="h-3 w-3" aria-hidden />
                      <span className="sr-only"> (opens {new URL(e.sourceUrl).hostname})</span>
                    </a>
                    {/* The hostname in the open, so a learner can see where
                        they are going before they go. */}
                    {/* Spaced, not a "·" run (9 Oct capture review). */}
                    <span className="ml-3 text-muted-foreground">{new URL(e.sourceUrl).hostname}</span>
                    <span className="ml-3 text-muted-foreground">Seen {e.observedAt}</span>
                  </li>
                ))}
              </ul>
              {r.evidence.length > 3 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  and {r.evidence.length - 3} more source
                  {r.evidence.length - 3 === 1 ? "" : "s"}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
