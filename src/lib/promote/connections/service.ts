/**
 * ═══════════════════════════════════════════════════════════════════════
 *  237 — CONNECT, DISCONNECT, SHARE. The only code that touches a credential.
 * ═══════════════════════════════════════════════════════════════════════
 *  Every function takes the SIGNED-IN person's id from the route's gate,
 *  never from a request body: an organiser can only connect for themselves.
 *
 *  CONNECT     the platform checks the credential FIRST (getMe / getChat /
 *              getChatMember); only then is it put in the secret store, and
 *              only then is the connection written — by the server, which is
 *              the one that verified it. If the write fails the stored
 *              secret is deleted again.
 *  DISCONNECT  the database clears the reference (and erases a Vault secret
 *              in the same statement); the store then deletes the value.
 *  SHARE       the organiser's own session authorises it (owner, organiser,
 *              both flags, the hourly limits, the idempotency key); the
 *              server reveals the credential for that one pending share,
 *              posts, and records what the platform answered.
 *
 *  ⚠️  THE CREDENTIAL NEVER LEAVES THIS FILE. No return value carries it, no
 *      error message is built from it, nothing logs it. The announcement is
 *      built from DATA (the platform's post for the pool's language) by the
 *      existing Promote template code.
 */
import { serviceStore, store } from "@/lib/db";
import { siteUrl } from "@/lib/seo/site";
import { fillTemplate, pickTemplate, priceForPost } from "@/lib/promote/templates";
import { trackedPoolUrl } from "@/lib/promote/urls";
import { providerFor, secrets, SecretsError } from "@/lib/secrets";
import { ConnectorError } from "./connector";
import { connectorFor } from "./registry";
import type { Connection, ShareRecord } from "./types";
import { secretPurposeFor, type ConnectionPlatform } from "./vocabulary";

export type ConnectRequest = {
  platform: ConnectionPlatform;
  label: string;
  target: string;
  credential: string;
};

export async function connectChannel(userId: string, input: ConnectRequest): Promise<{ connection: Connection; dryRun: boolean }> {
  const connector = connectorFor(input.platform);
  if (!connector.available) {
    throw new ConnectorError("PLATFORM_NOT_AVAILABLE", "Connecting this platform is not available yet.");
  }

  const verified = await connector.verify(input.credential, input.target);

  // Cheap early refusal, before anything is stored. Postgres decides anyway.
  const board = await store().promoteConnections.board(null);
  const clash = board.connections.some(
    (c) => c.platform === input.platform && c.status === "active" && c.target.toLowerCase() === verified.target.toLowerCase(),
  );
  if (clash) throw Object.assign(new Error("CONFLICT: that channel is already connected"), { code: "CONFLICT" });

  const provider = secrets();
  const ref = await provider.put({ ownerId: userId, purpose: secretPurposeFor(input.platform), value: input.credential });
  try {
    const connection = await serviceStore().promoteConnections.connect({
      ownerId: userId,
      platform: input.platform,
      label: input.label,
      target: verified.target,
      targetTitle: verified.targetTitle,
      accountName: verified.accountName,
      linkUrl: verified.linkUrl,
      secretRef: ref,
    });
    return { connection, dryRun: connector.mode === "dry-run" };
  } catch (error) {
    await provider.destroy(ref).catch(() => false);
    throw error;
  }
}

export async function disconnectChannel(connectionId: string): Promise<{ id: string; changed: boolean; secretDeleted: boolean }> {
  const result = await store().promoteConnections.disconnect(connectionId);
  let secretDeleted = result.previousSecretRef === null;
  if (result.previousSecretRef) {
    try {
      await providerFor(result.previousSecretRef).destroy(result.previousSecretRef);
      secretDeleted = true;
    } catch {
      // The database no longer points at it, so nothing can use it; the
      // value is left encrypted at rest. Reported, not hidden.
      secretDeleted = false;
    }
  }
  return { id: result.id, changed: result.changed, secretDeleted };
}

/** The post, from DATA: the platform's version in the pool's language, filled by 228's code. */
export function announcementFor(share: ShareRecord, origin: string = siteUrl().origin): string {
  const picked = pickTemplate(share.templates, share.language);
  if (picked.source === "default") {
    throw new ConnectorError("SHARE_TEXT_MISSING", "No post is written for this platform yet.");
  }
  const ref = share.connection.myChannelRef;
  const url = ref
    ? trackedPoolUrl(origin, share.campaign.id, ref)
    : `${origin.replace(/\/+$/, "")}/campaigns/${encodeURIComponent(share.campaign.id)}`;
  return fillTemplate(picked.text, {
    title: share.campaign.title,
    url,
    price: priceForPost(share.campaign.perLearnerPaise),
  });
}

export type ShareOutcome = {
  share: ShareRecord;
  /** True when this call did not post: the key (or an in-flight share) was already handled. */
  replayed: boolean;
  /** What was posted, when this call posted. Built from data; carries no credential. */
  text: string | null;
  dryRun: boolean;
  errorCode: string | null;
};

export async function shareToConnection(input: {
  connectionId: string;
  campaignId: string;
  idempotencyKey: string;
}): Promise<ShareOutcome> {
  const begun = await store().promoteConnections.shareBegin(input.connectionId, input.campaignId, input.idempotencyKey);
  if (!begun.created) {
    return { share: begun, replayed: true, text: null, dryRun: begun.dryRun === true, errorCode: begun.errorCode };
  }

  const connector = connectorFor(begun.connection.platform);
  const dryRun = connector.mode === "dry-run";
  const admin = serviceStore().promoteConnections;

  let text: string | null = null;
  let outcome: { ok: boolean; messageRef: string | null; errorCode: string | null };
  try {
    text = announcementFor(begun);
    const pointer = await admin.shareSecretRef(begun.shareId);
    const credential = await providerFor(pointer.secretRef).reveal({
      ref: pointer.secretRef,
      ownerId: pointer.ownerId,
      purpose: pointer.purpose,
    });
    const sent = await connector.send(credential, begun.connection.target, text);
    outcome = { ok: true, messageRef: sent.messageRef, errorCode: null };
  } catch (error) {
    const code =
      error instanceof ConnectorError ? error.code
      : error instanceof SecretsError ? "CREDENTIAL_UNAVAILABLE"
      : "SEND_FAILED";
    outcome = { ok: false, messageRef: null, errorCode: code };
  }

  const finished = await admin.shareFinish(begun.shareId, { ...outcome, dryRun });
  if (finished.previousSecretRef) {
    // The platform rejected the credential; the database already let go of it.
    await providerFor(finished.previousSecretRef).destroy(finished.previousSecretRef).catch(() => false);
  }
  if (outcome.ok && begun.connection.myChannelRef) {
    // "Already posted" in the Promote panel, through 228's own function.
    await store().promote.setStatus(begun.campaign.id, begun.connection.myChannelRef, "posted").catch(() => null);
  }
  return {
    share: finished.share,
    replayed: false,
    text: outcome.ok ? text : null,
    dryRun,
    errorCode: outcome.errorCode,
  };
}
