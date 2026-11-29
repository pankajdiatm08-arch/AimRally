/**
 * 306 — may this active partner use the teaching tools?
 *
 * A checked title always qualifies. Outside 'documents' mode an active
 * partner qualifies without one — the same rule `is_verified_mentor` and
 * `assert_can_publish_in` apply in Postgres, which remain the authority.
 * Pages use this only to decide what to OFFER; the database decides.
 */
import { store } from "@/lib/db";

export async function canTeachAsPartner(mentor: { verifiedTitle: string | null } | null | undefined): Promise<boolean> {
  if (mentor?.verifiedTitle) return true;
  return (await store().partnerOnboarding.mode()) !== "documents";
}
