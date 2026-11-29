/**
 * Which of a partner's credentials to show on a class, and whether it earns
 * the seal — ONE rule for every surface that names the partner of a class
 * (class page, checkout, the paid receipt, the live room). Outside review,
 * 9 Oct: the class page said "Verified elsewhere: BPSC 2024 Mains Qualifier"
 * on a Bank PO class, and checkout — the moment of paying — said just "BPSC
 * 2024 Mains Qualifier", because each page decided for itself.
 *
 * - The credential in the class's OWN track wins over the headline one.
 * - The seal only for a credential that matches the track; the open
 *   `general` track takes any verified partner, so the headline stands there.
 * - No match: no seal, and the words say where they ARE verified.
 */
export type CredentialForTrack = {
  /** The credential to name, or null when the partner has none. */
  title: string | null;
  /** Earns the seal: a verified credential in this track (or `general`). */
  sealed: boolean;
  /** The words to print: the title, or "Verified elsewhere: <title>". */
  label: string | null;
};

export function credentialForTrack(
  mentor: { verifiedTitle: string | null; credentials?: ReadonlyArray<{ domain: string; verifiedTitle: string | null }> } | null,
  verticalKey: string,
): CredentialForTrack {
  if (!mentor) return { title: null, sealed: false, label: null };
  const inTrack = mentor.credentials?.find((c) => c.domain === verticalKey)?.verifiedTitle ?? null;
  const title = inTrack ?? mentor.verifiedTitle ?? null;
  const sealed = Boolean(mentor.verifiedTitle) && (inTrack !== null || verticalKey === "general");
  return { title, sealed, label: title ? (sealed ? title : `Verified elsewhere: ${title}`) : null };
}
