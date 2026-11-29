import { brand } from "@/config/brand";
import type { PublicProfileLink } from "@/lib/db";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ONLY PLACE AN OFF-PLATFORM LINK IS RENDERED
 * ═══════════════════════════════════════════════════════════════════════
 *  Four rules, all of them here so none can be forgotten elsewhere:
 *
 *  · rel="noopener"   — the opened tab cannot reach back via window.opener
 *  · rel="noreferrer" — the destination learns nothing about where the
 *                       learner came from
 *  · rel="nofollow"   — a mentor profile is not an SEO asset to be farmed,
 *                       which is a real motive for adding links
 *  · target="_blank"  — the learner does not lose the session they were in
 *
 *  And the destination HOSTNAME is printed next to the label. A learner
 *  should never have to hover a link to find out where it goes — that is
 *  the whole reason shorteners are refused upstream.
 * ═══════════════════════════════════════════════════════════════════════
 */

const PLATFORM_LABEL: Record<PublicProfileLink["platform"], string> = {
  linkedin: "LinkedIn",
  youtube: "YouTube",
  github: "GitHub",
  x: "X",
  kaggle: "Kaggle",
  credly: "Credly",
  researchgate: "ResearchGate",
  // 306: the tutor shared it; a learner opens it on DigiLocker itself.
  digilocker: "DigiLocker document",
  website: "Website",
};

export default function ProfileLinks({ links }: { links: PublicProfileLink[] }) {
  if (links.length === 0) return null;

  return (
    <section className="mt-6">
      <h2 className="eyebrow mb-2">Links</h2>
      <ul className="flex flex-wrap gap-2">
        {links.map((link) => (
          <li key={link.url}>
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex items-baseline gap-2 rounded-xl border border-border bg-card px-3 py-1.5 text-sm hover:border-primary"
            >
              <span className="font-bold">{PLATFORM_LABEL[link.platform]}</span>
              {/* The destination, in plain sight. */}
              <span className="text-xs text-muted-foreground">{link.hostname}</span>
              <span aria-hidden className="text-xs text-muted-foreground">↗</span>
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">
        These links leave {brand.name}. Payment and messaging always stay
        here, so your payment, refund and dispute protection stay with you.
        {/* 306: a shared document is the tutor's claim; only a ✓ badge is ours. */}
        {links.some((l) => l.platform === "digilocker") &&
          ` A DigiLocker document is shared by the tutor; only the ✓ badges above are checks by ${brand.name}.`}
      </p>
    </section>
  );
}
