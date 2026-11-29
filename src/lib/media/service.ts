/**
 * Reading and deciding about moderated media (184).
 *
 * The seam rule in one sentence: the database holds an object KEY, this file
 * turns a key into a short-lived signed URL at render time, and no component
 * ever sees a key. Nothing downstream of here can accidentally persist a URL,
 * because nothing downstream of here has one that would still work later.
 */
import { serviceStore, store } from "@/lib/db";
import type { MediaAsset, MediaAssetForReview } from "@/lib/db/types";
import { isEnabled } from "@/lib/config/flags";
import { MEDIA_BUCKET, SIGNED_URL_TTL_SECONDS, storage } from "@/lib/storage";

/**
 * Resolve avatar URLs for a set of people.
 *
 * ⚠️  RETURNS AN EMPTY MAP WHEN THE FLAG IS OFF, AND THAT IS THE KILL SWITCH.
 *
 *     Every avatar in the product resolves through here, so switching
 *     `enableProfilePhotos` off takes every photograph off every surface at
 *     once — the roster, discovery, the class header — without touching a
 *     row. That is what makes the flag worth having: a single abusive image
 *     that slipped review is one toggle away from gone everywhere, not a
 *     deploy.
 *
 *     A missing entry means "no photograph", which is the normal state and
 *     renders the lettermark. There is no error path a caller must handle.
 */
export async function avatarUrlsFor(userIds: string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  if (!(await isEnabled("enableProfilePhotos"))) return new Map();

  const paths = await (await store()).media.approvedAvatarPaths(userIds);
  if (paths.size === 0) return new Map();

  const bucket = storage(MEDIA_BUCKET);
  const out = new Map<string, string>();
  await Promise.all(
    [...paths].map(async ([userId, path]) => {
      try {
        out.set(userId, await bucket.signedUrl(path, SIGNED_URL_TTL_SECONDS));
      } catch {
        /*
         * A photograph is cosmetic, so this is the one place in the product
         * that fails OPEN: a storage hiccup drops back to the lettermark
         * rather than failing the page. Rule 7 allows exactly this — "fail
         * open only on cosmetics" — and an avatar is the definition of it.
         */
      }
    })
  );
  return out;
}

/** One person. A thin wrapper, so a caller with one id need not build an array. */
export async function avatarUrlFor(userId: string): Promise<string | null> {
  return (await avatarUrlsFor([userId])).get(userId) ?? null;
}

/** Everything this person has uploaded, newest first, including refusals. */
export async function myAvatars(userId: string): Promise<MediaAsset[]> {
  return (await store()).media.mine("avatar", userId);
}

/**
 * The review queue, with a signed URL per item so a reviewer can actually
 * look at what they are deciding about.
 *
 * ⚠️  READ THROUGH `serviceStore()`, NOT `store()`.
 *
 *     `media_assets_read` lets safety staff select pending rows, so a scoped
 *     admin could read this under RLS. The signed URL is the problem: the
 *     object sits in a private bucket, and issuing a URL for it is a service
 *     act. Doing the read the same way keeps one code path rather than a
 *     policy-shaped one and a bucket-shaped one that can disagree.
 *
 *     The authority check therefore lives in the CALLER — every route below
 *     this calls `requireScope("safety")` first. This function grants
 *     nothing on its own and must never be reachable without it.
 */
export async function pendingMediaForReview(): Promise<
  (MediaAssetForReview & { url: string | null })[]
> {
  const assets = await (await serviceStore()).media.pendingForReview();
  const bucket = storage(MEDIA_BUCKET);

  return Promise.all(
    assets.map(async (asset) => ({
      ...asset,
      url: await bucket
        .signedUrl(asset.storagePath, SIGNED_URL_TTL_SECONDS)
        .catch(() => null),
    }))
  );
}

/**
 * Approve or reject. The decision, the actor and the reason are written in
 * one transaction inside `moderate_media_asset` — and for an avatar the
 * approval is also what attaches it, so there is no state where an approved
 * image is not being shown.
 */
export async function moderateMedia(input: {
  assetId: string;
  decision: "approved" | "rejected";
  reason: string | null;
}): Promise<{ moderationStatus: string }> {
  return (await store()).media.moderate(input);
}
