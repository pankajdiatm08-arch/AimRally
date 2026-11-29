import { serviceStore } from "@/lib/db";
import { isPlatformFlagEnabled } from "@/lib/config/flags";
import { storage } from "@/lib/storage";

const MATERIALS_BUCKET = "session-materials";
const RECORDING_RETENTION_CLEANUP_FLAG = "enableRecordingStorageRetentionCleanup";
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const MAX_ERROR_LENGTH = 900;

/** Remove abandoned or day-old incomplete uploads. Failed deletes stay retryable. */
export async function cleanupRecordingUploads(): Promise<{
  examined: number;
  deleted: number;
  failed: number;
}> {
  const data = serviceStore();
  const before = new Date(Date.now() - STALE_AFTER_MS).toISOString();
  const uploads = await data.liveDelivery.staleRecordingUploads(before, 200);
  let deleted = 0;
  let failed = 0;

  for (const upload of uploads) {
    try {
      await storage(MATERIALS_BUCKET).remove(upload.storagePath);
      await data.liveDelivery.markRecordingUploadDeleted(upload.id);
      deleted += 1;
    } catch (error) {
      failed += 1;
      console.error(`[recording-cleanup] could not remove ${upload.id}`, error);
    }
  }

  return { examined: uploads.length, deleted, failed };
}

function retrySeconds(attempt: number): number {
  return Math.min(86_400, Math.max(60, 60 * 2 ** Math.max(0, attempt - 1)));
}

/**
 * Delete only objects of an already-expired publication.
 *
 * Discovery, claiming and final state changes live in service-only database
 * functions. This worker never deletes from a person-facing route, and a
 * crash after storage succeeds merely leaves the claimed job for a safe,
 * idempotent retry after its lease expires.
 */
export async function cleanupExpiredRecordingStorage(limit = 25): Promise<{
  queued: number;
  claimed: number;
  deleted: number;
  failed: number;
}> {
  // A physical delete has a separate, globally resolved emergency switch.
  // It is intentionally independent of playback and download availability:
  // an operator can retain expired bytes while leaving every user-facing
  // recording rule unchanged.
  if (!(await isPlatformFlagEnabled(RECORDING_RETENTION_CLEANUP_FLAG))) {
    return { queued: 0, claimed: 0, deleted: 0, failed: 0 };
  }
  const data = serviceStore();
  const queued = await data.liveDelivery.queueExpiredRecordingStorageCleanup(limit * 4);
  const jobs = await data.liveDelivery.claimRecordingStorageCleanup(limit);
  let deleted = 0;
  let failed = 0;

  for (const job of jobs) {
    try {
      await storage(MATERIALS_BUCKET).remove(job.storagePath);
    } catch (error) {
      failed += 1;
      const message = error instanceof Error ? error.message : "storage deletion failed";
      try {
        await data.liveDelivery.finishRecordingStorageCleanup({
          jobId: job.jobId,
          lockToken: job.lockToken,
          success: false,
          error: message.slice(0, MAX_ERROR_LENGTH),
          retrySeconds: retrySeconds(job.attempts),
        });
      } catch (finishError) {
        // A claim whose retry transition could not be persisted becomes stale
        // and is reclaimed by SQL. Never pretend the object was deleted.
        console.error(`[recording-retention] could not release ${job.jobId} for retry`, finishError);
      }
      console.error(`[recording-retention] could not remove ${job.jobId}`, error);
      continue;
    }

    try {
      await data.liveDelivery.finishRecordingStorageCleanup({
        jobId: job.jobId,
        lockToken: job.lockToken,
        success: true,
      });
      deleted += 1;
    } catch (error) {
      // The object may already be gone, but until the database confirms that
      // fact the job remains retryable and access remains fail-closed by expiry.
      failed += 1;
      console.error(`[recording-retention] could not confirm deletion of ${job.jobId}`, error);
    }
  }

  return { queued, claimed: jobs.length, deleted, failed };
}

/** One scheduled recording-maintenance entry point; user requests never call it. */
export async function cleanupRecordings(): Promise<{
  uploads: { examined: number; deleted: number; failed: number };
  expired: { queued: number; claimed: number; deleted: number; failed: number };
}> {
  const [uploads, expired] = await Promise.all([
    cleanupRecordingUploads().catch((error) => {
      console.error("[recording-cleanup] upload cleanup failed", error);
      return { examined: 0, deleted: 0, failed: 1 };
    }),
    cleanupExpiredRecordingStorage().catch((error) => {
      console.error("[recording-retention] expiry cleanup failed", error);
      return { queued: 0, claimed: 0, deleted: 0, failed: 1 };
    }),
  ]);
  return { uploads, expired };
}
