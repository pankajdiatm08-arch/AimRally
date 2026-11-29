import type { Vertical } from "./flags";

/**
 * A raw `vertical_key` (`bpsc`, `tech`) is a database identifier, not
 * something a learner should ever see — it belongs behind its `label`
 * ("BPSC") everywhere it reaches the screen.
 *
 * Falls back to a readable form of the key when the vertical is not in
 * `verticals` — which is NORMAL, not hypothetical: a dormant vertical is
 * absent from the payload by design, so an old pool on a track that has
 * since been switched off ("gate") reaches here. `upsc_cse` → "UPSC CSE";
 * the field is never blank and never a lowercase identifier.
 */
export function verticalLabel(verticals: Vertical[], key: string | null | undefined): string {
  if (!key) return "";
  return verticals.find((v) => v.key === key)?.label ?? key.replace(/_/g, " ").toUpperCase();
}
