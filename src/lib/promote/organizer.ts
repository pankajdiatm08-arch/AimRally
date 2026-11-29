/**
 * Who organises a pool — the TypeScript twin of `promote_is_organizer` (228),
 * and the same rule `faq_author_role` (214) applies: the originator, or the
 * Learning Partner once they have actually accepted the pool.
 *
 * Used only to decide whether to RENDER the panel. The database decides
 * whether anything is allowed; this only avoids asking it for every visitor.
 */
export type OrganisedPool = {
  originatorId: string;
  mentorId: string | null;
  status: string;
};

export function isOrganizerOf(pool: OrganisedPool, userId: string | null | undefined): boolean {
  if (!userId) return false;
  if (pool.originatorId === userId) return true;
  return pool.mentorId === userId && pool.status === "mentor_accepted";
}

/** A pool that is over takes no new members, so there is nothing to promote. */
export function poolIsOver(status: string): boolean {
  return status === "expired" || status === "cancelled";
}
