/**
 * Moderated media (184) — avatars today, session previews and portfolio
 * artefacts on the same rails later.
 *
 * ⚠️  EVERY WRITE GOES THROUGH AN RPC. THERE IS NO `.update()` HERE, AND
 *     THAT IS NOT A STYLE PREFERENCE.
 *
 *     `media_assets` has exactly one policy and it is `for select`. A direct
 *     `.update()` against a table with no UPDATE policy does not error — it
 *     matches zero rows, affects zero rows, and returns success. `assertOk`
 *     passes. That is precisely how `gateway_order_id` stayed NULL on every
 *     order until migration 182: the write silently did nothing and every
 *     layer above it reported success.
 *
 *     So authority lives in `register_media_asset`, `moderate_media_asset`
 *     and `withdraw_media_asset`, which are security-definer and therefore
 *     the only things that CAN write. A future contributor reaching for a
 *     broad UPDATE policy to "make the repository simpler" would be undoing
 *     that, and the failure would again be silent.
 */
import type { MediaAssetRow, ProfileRow } from "../rows";
import type { MediaAsset, MediaAssetForReview, MediaKind } from "../types";
import { asRows, assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const toAsset = (r: MediaAssetRow): MediaAsset => ({
  id: r.id,
  ownerUserId: r.owner_user_id,
  kind: r.kind,
  storagePath: r.storage_path,
  moderationStatus: r.moderation_status,
  contentType: r.content_type,
  width: r.width ?? null,
  height: r.height ?? null,
  fileSize: r.file_size,
  createdAt: r.created_at,
  moderatedAt: r.moderated_at ?? null,
  moderatedBy: r.moderated_by ?? null,
  rejectionReason: r.rejection_reason ?? null,
});

export function mediaRepo(client: ClientGetter) {
  /**
   * Record an object that is already in the bucket.
   *
   * The caller passes the path it was told to write to — the RPC re-checks
   * that it sits under the caller's own prefix, so this is not trusted input
   * even though only our own route produces it.
   */
  async function register(input: {
    /** Minted by the caller, because the object key already contains it. */
    assetId: string;
    kind: MediaKind;
    storagePath: string;
    contentType: string;
    fileSize: number;
    width?: number | null;
    height?: number | null;
  }): Promise<{ assetId: string }> {
    const sb = await client();
    const { data, error } = await sb.rpc("register_media_asset", {
      p_asset_id: input.assetId,
      p_kind: input.kind,
      p_storage_path: input.storagePath,
      p_content_type: input.contentType,
      p_file_size: input.fileSize,
      p_width: input.width ?? null,
      p_height: input.height ?? null,
    });
    assertOk(error);
    const result = data as { asset_id: string } | null;
    return { assetId: result?.asset_id ?? input.assetId };
  }

  async function moderate(input: {
    assetId: string;
    decision: "approved" | "rejected";
    reason?: string | null;
  }): Promise<{ moderationStatus: string }> {
    const sb = await client();
    const { data, error } = await sb.rpc("moderate_media_asset", {
      p_asset_id: input.assetId,
      p_decision: input.decision,
      p_reason: input.reason ?? null,
    });
    assertOk(error);
    const result = data as { moderation_status: string } | null;
    return { moderationStatus: result?.moderation_status ?? input.decision };
  }

  async function withdraw(assetId: string): Promise<void> {
    const sb = await client();
    const { error } = await sb.rpc("withdraw_media_asset", { p_asset_id: assetId });
    assertOk(error);
  }

  /**
   * Everything this person has uploaded of one kind, newest first.
   *
   * Rejected and withdrawn rows are INCLUDED deliberately: a person whose
   * photograph was refused needs to see that it was, and why, or the upload
   * appears to have vanished and they try again with the same image.
   */
  async function mine(kind: MediaKind, userId: string): Promise<MediaAsset[]> {
    const sb = await client();
    const { data } = await sb
      .from("media_assets")
      .select("*")
      .eq("owner_user_id", userId)
      .eq("kind", kind)
      .order("created_at", { ascending: false });
    return asRows<MediaAssetRow>(data).map(toAsset);
  }

  /** The approved avatar for a set of people, as `userId -> storage path`. */
  async function approvedAvatarPaths(userIds: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(userIds.filter(Boolean))];
    if (unique.length === 0) return new Map();

    const sb = await client();
    const { data: profiles } = await sb
      .from("profiles")
      .select("id,avatar_asset_id")
      .in("id", unique);

    const wanted = new Map<string, string>();
    for (const row of asRows<Pick<ProfileRow, "id"> & { avatar_asset_id: string | null }>(profiles)) {
      if (row.avatar_asset_id) wanted.set(row.avatar_asset_id, row.id);
    }
    if (wanted.size === 0) return new Map();

    /*
     * Re-check `approved` rather than trusting the reference.
     *
     * `profiles.avatar_asset_id` is only ever set by an approval, so in
     * theory the join is enough. In practice a row that was approved and
     * later rejected on appeal would still be referenced, and the cost of
     * being wrong here is showing an image a reviewer has refused.
     */
    const { data: assets } = await sb
      .from("media_assets")
      .select("*")
      .in("id", [...wanted.keys()])
      .eq("moderation_status", "approved");

    const out = new Map<string, string>();
    for (const asset of asRows<MediaAssetRow>(assets)) {
      const owner = wanted.get(asset.id);
      // `owner_user_id` must match the profile pointing at it. A mismatch
      // would mean one person's profile referencing another's image.
      if (owner && owner === asset.owner_user_id) out.set(owner, asset.storage_path);
    }
    return out;
  }

  /** The review queue: oldest first, because waiting longest is reviewed first. */
  async function pendingForReview(limit = 50): Promise<MediaAssetForReview[]> {
    const sb = await client();
    const { data } = await sb
      .from("media_assets")
      .select("*")
      .eq("moderation_status", "pending")
      .order("created_at", { ascending: true })
      .limit(limit);

    const assets = asRows<MediaAssetRow>(data);
    if (assets.length === 0) return [];

    const { data: profiles } = await sb
      .from("profiles")
      .select("id,full_name,username")
      .in("id", [...new Set(assets.map((a) => a.owner_user_id))]);

    const byId = new Map(
      asRows<Pick<ProfileRow, "id" | "full_name" | "username">>(profiles).map((p) => [p.id, p])
    );

    return assets.map((a) => ({
      ...toAsset(a),
      ownerName: byId.get(a.owner_user_id)?.full_name ?? "Someone",
      ownerUsername: byId.get(a.owner_user_id)?.username ?? null,
    }));
  }

  return { register, moderate, withdraw, mine, approvedAvatarPaths, pendingForReview };
}
