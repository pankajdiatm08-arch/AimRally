/**
 * Mentor public profile and profile links.
 *
 * URL rejection messaging is deliberately NOT here — the route calls
 * `validateProfileLink` directly so the specific explanation ("shorteners
 * hide where they go", "payment stays on the platform so you keep escrow")
 * reaches the mentor verbatim. A generic "invalid URL" would lose the only
 * part of this feature that changes behaviour.
 */
import { randomUUID } from "crypto";
import { store, DataError } from "@/lib/db";
import type { ProfileLink, PublicMentorProfile, ReviewableProfileLink } from "@/lib/db";
import { MAX_PROFILE_LINKS, type LinkPlatform } from "./links";

/** Null when the subject is not an active verified mentor → caller 404s. */
export function publicProfile(userId: string): Promise<PublicMentorProfile | null> {
  return store().mentors.publicProfile(userId);
}

export function myLinks(userId: string): Promise<ProfileLink[]> {
  return store().mentors.myLinks(userId);
}

/**
 * Only a verified mentor may hold profile links. Two reasons: an
 * unverified account has no public profile to show them on, and it keeps a
 * drive-by signup from parking links on the platform.
 */
async function assertVerifiedMentor(userId: string): Promise<void> {
  const mentor = await store().identity.getMentorProfile(userId);
  if (!mentor?.verifiedTitle) {
    throw new DataError(
      "VERIFICATION_REQUIRED",
      "Profile links appear on your public profile, which exists once verification clears."
    );
  }
}

export async function addProfileLink(input: {
  userId: string;
  platform: LinkPlatform;
  url: string;
  hostname: string;
}): Promise<ProfileLink> {
  await assertVerifiedMentor(input.userId);

  const data = store();

  // Rejected links do not occupy a slot — getting one wrong should not
  // cost a mentor a link permanently. The database trigger enforces the
  // same cap; this exists so the mentor gets the specific code.
  if ((await data.mentors.activeLinkCount(input.userId)) >= MAX_PROFILE_LINKS) {
    throw new DataError("LINK_LIMIT_REACHED");
  }

  const existing = await data.mentors.myLinks(input.userId);
  if (existing.some((l) => l.url === input.url && l.status !== "rejected")) {
    throw new DataError("CONFLICT", "You have already added that link.");
  }

  return data.mentors.addLink({
    id: randomUUID(),
    userId: input.userId,
    platform: input.platform,
    url: input.url,
    hostname: input.hostname,
    createdAt: new Date().toISOString(),
  });
}

/**
 * Changing a destination returns the link to review and clears the prior
 * decision. That is the rule that stops the allowlist being theatre: submit
 * a clean LinkedIn URL, get it approved, then repoint it at a payment page.
 */
export async function updateProfileLink(input: {
  userId: string;
  linkId: string;
  platform: LinkPlatform;
  url: string;
  hostname: string;
}): Promise<ProfileLink> {
  await assertVerifiedMentor(input.userId);

  const data = store();
  const link = await data.mentors.getLink(input.linkId);
  if (!link) throw new DataError("NOT_FOUND", "no such profile link");
  if (link.userId !== input.userId) throw new DataError("FORBIDDEN");

  return data.mentors.updateLinkUrl({
    linkId: input.linkId,
    platform: input.platform,
    url: input.url,
    hostname: input.hostname,
  });
}

export async function removeProfileLink(userId: string, linkId: string): Promise<void> {
  const data = store();
  const link = await data.mentors.getLink(linkId);
  if (!link) throw new DataError("NOT_FOUND", "no such profile link");
  if (link.userId !== userId) throw new DataError("FORBIDDEN");
  await data.mentors.deleteLink(linkId);
}

export function listPendingLinks(): Promise<ReviewableProfileLink[]> {
  return store().mentors.listLinksByStatus("pending_review");
}

/** The RPC writes the audit row — actor, action, URL and reason — atomically. */
export function reviewProfileLink(input: {
  linkId: string;
  decision: "approve" | "reject";
  note: string | null;
}) {
  return store().mentors.reviewLink(input.linkId, input.decision, input.note);
}
