import { beforeEach, describe, expect, it, vi } from "vitest";

const queueExpired = vi.fn();
const claimExpired = vi.fn();
const finishExpired = vi.fn();
const remove = vi.fn();
const retentionCleanupEnabled = vi.fn();

vi.mock("@/lib/db", () => ({
  serviceStore: () => ({
    liveDelivery: {
      queueExpiredRecordingStorageCleanup: queueExpired,
      claimRecordingStorageCleanup: claimExpired,
      finishRecordingStorageCleanup: finishExpired,
      staleRecordingUploads: vi.fn(),
      markRecordingUploadDeleted: vi.fn(),
    },
  }),
}));

vi.mock("@/lib/storage", () => ({
  storage: () => ({ remove }),
}));

vi.mock("@/lib/config/flags", () => ({
  isPlatformFlagEnabled: retentionCleanupEnabled,
}));

const { cleanupExpiredRecordingStorage } = await import("./cleanup");

const job = {
  jobId: "cleanup-job-1",
  lockToken: "cleanup-lock-1",
  storagePath: "session-1/recordings/mentor/video.mp4",
  artifactKind: "video" as const,
  attempts: 1,
};

beforeEach(() => {
  queueExpired.mockReset().mockResolvedValue(1);
  claimExpired.mockReset().mockResolvedValue([job]);
  finishExpired.mockReset().mockResolvedValue(undefined);
  remove.mockReset().mockResolvedValue(undefined);
  retentionCleanupEnabled.mockReset().mockResolvedValue(true);
});

describe("expired hosted-recording storage cleanup", () => {
  it("does not queue, claim, or remove an expired object while the dedicated retention switch is off", async () => {
    retentionCleanupEnabled.mockResolvedValue(false);

    await expect(cleanupExpiredRecordingStorage()).resolves.toEqual({ queued: 0, claimed: 0, deleted: 0, failed: 0 });

    expect(retentionCleanupEnabled).toHaveBeenCalledWith("enableRecordingStorageRetentionCleanup");
    expect(queueExpired).not.toHaveBeenCalled();
    expect(claimExpired).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it("queues, claims, deletes and confirms a private object only through the service worker", async () => {
    await expect(cleanupExpiredRecordingStorage()).resolves.toEqual({ queued: 1, claimed: 1, deleted: 1, failed: 0 });

    expect(queueExpired).toHaveBeenCalledWith(100);
    expect(claimExpired).toHaveBeenCalledWith(25);
    expect(remove).toHaveBeenCalledWith(job.storagePath);
    expect(finishExpired).toHaveBeenCalledWith({ jobId: job.jobId, lockToken: job.lockToken, success: true });
  });

  it("does not mark deletion after a storage failure and makes the claimed job retryable", async () => {
    remove.mockRejectedValueOnce(new Error("storage temporarily unavailable"));

    await expect(cleanupExpiredRecordingStorage()).resolves.toEqual({ queued: 1, claimed: 1, deleted: 0, failed: 1 });

    expect(finishExpired).toHaveBeenCalledWith(expect.objectContaining({
      jobId: job.jobId,
      lockToken: job.lockToken,
      success: false,
      error: "storage temporarily unavailable",
      retrySeconds: 60,
    }));
  });

  it("does not claim success when the database confirmation fails after an idempotent storage delete", async () => {
    finishExpired.mockRejectedValueOnce(new Error("database confirmation unavailable"));

    await expect(cleanupExpiredRecordingStorage()).resolves.toEqual({ queued: 1, claimed: 1, deleted: 0, failed: 1 });

    expect(remove).toHaveBeenCalledWith(job.storagePath);
    expect(finishExpired).toHaveBeenCalledWith({ jobId: job.jobId, lockToken: job.lockToken, success: true });
  });
});
