/**
 * A person, shown consistently, with their trust status attached.
 *
 * ⚠️  THE LETTERMARK IS THE NORMAL CASE, NOT A FALLBACK.
 *
 *     Photographs exist now (184: uploaded, reviewed, then shown) but they
 *     are optional and most people will never add one. So `imageUrl = null`
 *     is not a missing photograph to be apologised for — it is a legitimate
 *     identity mark that many products ship permanently, and no surface
 *     using this component may nudge towards replacing it.
 *
 *     Before 184 there was nowhere to store one at all, which is why the
 *     geometry was reserved in advance: adding photographs moved nothing.
 *
 * ⚠️  A PHOTOGRAPH IS NOT A TRUST SIGNAL. `imageUrl` AND `verified` ARE
 *     INDEPENDENT PROPS AND MUST STAY THAT WAY.
 *
 *     Approving an image says it is acceptable to show. Verification says a
 *     person cleared what they claim, proved with documents. If having a
 *     photograph ever came to imply the ring, a photograph would be all an
 *     impersonator needed — so nothing here derives one from the other.
 *
 * ⚠️  THE COLOUR IS DERIVED FROM THE USER ID, NOT RANDOM AND NOT THEME-BLIND.
 *
 *     Same person, same colour, on every screen and between sessions — which
 *     is what makes a lettermark recognisable rather than decorative. The hue
 *     is an FNV-1a hash of the id, the same technique `DomainArtwork` already
 *     uses for tracks, so the two systems look related instead of merely
 *     coexisting.
 *
 * ⚠️  VERIFIED STATUS IS A SEAL PLUS A LABEL, NEVER COLOUR ALONE.
 *
 *     "Colour is never the only status signal" is a house rule and this is
 *     exactly where it bites: a green ring meant nothing to a colour-blind
 *     learner deciding who to trust with money. The seal carries a tick (a
 *     shape) and the accessible name says the word.
 *
 * ⚠️  THE SEAL (8 Oct 2026, the owner's design-system brief): an indigo
 *     disc with a white tick and a marigold ring, sitting ON the face, so
 *     the person and the proof of their credential read as one object —
 *     "the one memorable thing" in a product whose promise is a verified
 *     person. It replaces the green ring around the whole face. It only
 *     ever appears for `verified`, which only a document review sets.
 */

type Size = "sm" | "md" | "lg" | "xl";

/** Pixel geometry per size. Fixed, so the box never resizes once painted. */
const SIZES: Record<Size, { px: number; text: string; seal: number }> = {
  sm: { px: 32, text: "text-xs", seal: 15 },
  md: { px: 44, text: "text-sm", seal: 19 },
  lg: { px: 64, text: "text-lg", seal: 26 },
  xl: { px: 96, text: "text-2xl", seal: 38 },
};

/**
 * ⚠️  FROM THE PALETTE, NOT FROM THE WHOLE COLOUR WHEEL (8 Oct 2026).
 *
 *     `h % 360` gave magenta, lime and crimson lettermarks — colours the
 *     design system does not have, and red reads as "live/urgent" here
 *     (outside review, 8 Oct). Five deep tones from the system instead:
 *     indigo, the text indigo, leaf, deep marigold and secondary ink. White
 *     initials on each: 13.82, 9.66, 6.23, 5.81 and 8.08 to 1. Still FNV-1a
 *     of the id, so a person keeps one colour everywhere.
 */
const LETTERMARK_TONES = ["#1c2763", "#2e3d8e", "#1c6e48", "#8a5c00", "#4a4d73"] as const;

function toneFor(seed: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return LETTERMARK_TONES[h % LETTERMARK_TONES.length]!;
}

function initialsOf(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toUpperCase();
  return name.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2).toUpperCase() || "?";
}

export default function Avatar({
  name,
  userId,
  size = "md",
  verified = false,
  verifiedTitle,
  imageUrl = null,
  className = "",
}: {
  /** Display name. Drives the initials and the accessible name. */
  name: string;
  /** Stable id, so the colour follows the person rather than the name. */
  userId: string;
  size?: Size;
  /** Renders the trust ring and badge. */
  verified?: boolean;
  /** e.g. "BPSC 2023, AIR 42" — read out, not just shown. */
  verifiedTitle?: string | null;
  /**
   * A resolved URL for a real photograph, when one exists.
   *
   * ⚠️  A URL, not a storage path — resolving a path to a URL is the storage
   *     seam's job and it is a server concern. This component must stay
   *     renderable in a server component without reaching for a client.
   */
  imageUrl?: string | null;
  className?: string;
}) {
  const s = SIZES[size];
  const tone = toneFor(userId || name);
  const label = verified
    ? `${name}, verified${verifiedTitle ? ` — ${verifiedTitle}` : ""}`
    : name;

  return (
    <span
      className={`relative inline-flex shrink-0 ${className}`}
      // Reserved BOTH ways, always. An avatar that arrives late and pushes
      // the name sideways is a layout shift on the busiest surfaces in the
      // product — the roster, the discovery grid, the class header.
      style={{ width: s.px, height: s.px }}
    >
      <span
        role="img"
        aria-label={label}
        className={`grid h-full w-full place-items-center overflow-hidden rounded-full font-bold text-white ${s.text}`}
        style={imageUrl ? undefined : { backgroundColor: tone }}
      >
        {imageUrl ? (
          /*
            A plain <img>, not next/image. `next/image` wants configured
            remote patterns and an optimiser; storage-served avatars would
            need every bucket host allowlisted in next.config, which is a
            deployment coupling for a 44px circle. `loading="lazy"` and
            `decoding="async"` give the parts that matter here, and the box
            is already reserved above so there is no shift either way.
          */
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageUrl}
            alt=""
            width={s.px}
            height={s.px}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        ) : (
          <span aria-hidden="true">{initialsOf(name)}</span>
        )}
      </span>

      {verified && (
        /* A white gap, then the marigold ring: the gap keeps the seal
           readable on a photograph or a lettermark of any colour, and the
           ring widths scale with the face so a 32px avatar is not all ring. */
        <span
          aria-hidden="true"
          data-seal=""
          className="absolute grid place-items-center rounded-full bg-primary"
          style={{
            width: s.seal,
            height: s.seal,
            right: -Math.round(s.px * 0.06),
            bottom: -Math.round(s.px * 0.06),
            boxShadow: `0 0 0 ${Math.max(1.5, s.px * 0.035)}px hsl(var(--card)), 0 0 0 ${Math.max(3, s.px * 0.085)}px hsl(var(--forming))`,
          }}
        >
          <svg viewBox="0 0 24 24" width="58%" height="58%" fill="none">
            <path d="M5 12.5l4.2 4.2L19 7" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      )}
    </span>
  );
}
