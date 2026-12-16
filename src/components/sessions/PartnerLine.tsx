"use client";

import { useRouter } from "next/navigation";

/**
 * Who teaches a class, as a card needs it. Read both from the public mentor
 * projection (as Live Track's `liveTrackSignals` does), never from
 * `profiles`, which the public cannot read.
 */
import Avatar from "@/components/media/Avatar";

/** `userId` is optional: it only keeps the lettermark's colour stable per person. */
/**
 * `verifiedTitle` is the words to print; `sealed` whether they earn the seal.
 * Callers that know the class's track pass `credentialForTrack`'s answer
 * (`label` + `sealed`), so a card says "Verified elsewhere: …" without a
 * seal exactly as the class page does (cvt review #2). Omitted, the old rule.
 */
export type CardPartner = { name: string | null; verifiedTitle: string | null; userId?: string | null; sealed?: boolean };

/**
 * The partner and the credential that was verified, near the top of a card.
 *
 * The premise of the product is that a verified recent qualifier runs the
 * session, so the verified title is the main reason to trust a class. It is
 * content, not a caption.
 *
 * ⚠️  THE TITLE IS NEVER TRUNCATED. Live Track clamped this to one line and
 *     cut "BPSC 2024 Mains Qualifier" to "BPSC 2024 Mains…", so a learner
 *     could not tell whether it ended in "Qualifier" or "Aspirant" — the one
 *     word the line exists to carry. Name and title get a line each, and
 *     both wrap.
 *
 * ⚠️  A FACE, NOT A PHOTOGRAPH (8 Oct). This was text only, and an outside
 *     review put it bluntly: a product about a verified person teaching a
 *     group showed no person anywhere. The shared `<Avatar>` lettermark is the
 *     normal case — it needs no upload and never nags for one — and the ring
 *     is there because every class partner IS verified (the title beside it
 *     is the claim; the picture is not, see CLAUDE.md on photographs).
 */
export default function PartnerLine({
  partner,
  id,
  className = "",
}: {
  partner: CardPartner;
  /** For `aria-describedby` on a card link whose `aria-label` would otherwise hide this. */
  id?: string;
  className?: string;
}) {
  const router = useRouter();
  if (!partner.name && !partner.verifiedTitle) return null;
  const profileHref = partner.userId ? `/mentors/${partner.userId}` : null;
  const openProfile = (event: React.MouseEvent | React.KeyboardEvent) => {
    if (!profileHref) return;
    event.preventDefault();
    event.stopPropagation();
    router.push(profileHref);
  };
  return (
    <div id={id} className={`flex items-start gap-2.5 text-sm leading-snug ${className}`}>
      {/* Hidden from assistive tech: the name and title beside it already
          say everything the picture does, and would otherwise be read twice. */}
      {partner.name && (
        <span
          className={profileHref ? "shrink-0 cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40" : "shrink-0"}
          role={profileHref ? "link" : undefined}
          tabIndex={profileHref ? 0 : undefined}
          aria-label={profileHref ? `Open ${partner.name}'s profile` : undefined}
          onClick={profileHref ? openProfile : undefined}
          onKeyDown={profileHref ? (event) => {
            if (event.key === "Enter" || event.key === " ") openProfile(event);
          } : undefined}
        >
          <Avatar name={partner.name} userId={partner.userId ?? partner.name} size="sm"
            verified={partner.sealed ?? Boolean(partner.verifiedTitle)} verifiedTitle={(partner.sealed ?? true) ? partner.verifiedTitle : null} />
        </span>
      )}
      <p className="min-w-0">
        {partner.name && profileHref ? (
          <span
            className="block cursor-pointer break-words font-semibold text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            role="link"
            tabIndex={0}
            onClick={openProfile}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") openProfile(event);
            }}
          >
            {partner.name}
          </span>
        ) : partner.name ? <span className="block break-words font-semibold text-foreground">{partner.name}</span> : null}
        {partner.verifiedTitle && (
          <span className="block break-words text-muted-foreground">{partner.verifiedTitle}</span>
        )}
      </p>
    </div>
  );
}

/** True when `PartnerLine` would render anything, so a caller never points `aria-describedby` at nothing. */
export function hasPartner(partner: CardPartner | null | undefined): partner is CardPartner {
  return Boolean(partner && (partner.name || partner.verifiedTitle));
}
