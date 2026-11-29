import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { publishRecordingSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { SIGNED_URL_TTL_SECONDS, storage } from "@/lib/storage";

/** Recordings and subtitle files share one private learning-material bucket. */
const MATERIALS_BUCKET = "session-materials";

export const dynamic = "force-dynamic";

/**
 * Attendee-only playback projection.
 *
 * The database returns nothing for both "no recording" and "not allowed".
 * Paths become short-lived URLs only after that decision, and progress is
 * returned with the same projection so restoring a last position cannot be
 * used to confirm a private recording exists.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableRecordings"))) {
    return ok({ recording: null, reason: "disabled" });
  }

  try {
    const recording = await store().liveDelivery.recording(id);
    if (!recording) return ok({ recording: null });

    const tracks = await Promise.all(recording.captionTracks.map(async (track) => ({
      languageCode: track.languageCode,
      label: track.label,
      isDefault: track.isDefault,
      url: await storage(MATERIALS_BUCKET).signedUrl(track.storagePath, SIGNED_URL_TTL_SECONDS),
    })));

    // Older rows can have one captions_path without a track row. Preserve
    // playback while migrations/backfill converge.
    if (tracks.length === 0 && recording.captionsPath) {
      tracks.push({
        languageCode: "en",
        label: "English",
        isDefault: true,
        url: await storage(MATERIALS_BUCKET).signedUrl(
          recording.captionsPath,
          SIGNED_URL_TTL_SECONDS
        ),
      });
    }

    /*
     * The two sub-features fail closed in the PAYLOAD, not only in the
     * booleans beside it: with resume off there is no saved position, and
     * with multilingual subtitles off there is one track (the default —
     * captions themselves are accessibility, not the feature). Both were
     * served whatever the flags said; found by the flag ON/OFF matrix.
     */
    const playbackResumeEnabled = await isEnabled("enablePlaybackResume");
    const multilingualSubtitlesEnabled = await isEnabled("enableMultilingualSubtitles");
    const shownTracks = multilingualSubtitlesEnabled
      ? tracks
      : tracks.filter((t) => t.isDefault).slice(0, 1).concat(tracks.some((t) => t.isDefault) ? [] : tracks.slice(0, 1));

    return ok({
      recording: {
        recordingId: recording.recordingId,
        url: await storage(MATERIALS_BUCKET).signedUrl(
          recording.storagePath,
          SIGNED_URL_TTL_SECONDS
        ),
        availableUntil: recording.availableUntil,
        durationSeconds: recording.durationSeconds,
        captionTracks: shownTracks,
        progress: playbackResumeEnabled
          ? {
              positionSeconds: recording.positionSeconds,
              completed: recording.completed,
              updatedAt: recording.progressUpdatedAt,
            }
          : null,
        playbackResumeEnabled,
        multilingualSubtitlesEnabled,
      },
    });
  } catch (error) {
    return failFromError(error);
  }
}

/** Publish or replace one recording and up to eight WebVTT tracks. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableRecordings"))) {
    return failDisabled();
  }

  const parsed = publishRecordingSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const requestedTracks = parsed.data.captionTracks.length > 0
    ? parsed.data.captionTracks
    : parsed.data.captionsUploadId
      ? [{
          uploadId: parsed.data.captionsUploadId,
          languageCode: "en",
          label: "English",
          isDefault: true,
        }]
      : [];

  if (!(await isEnabled("enableMultilingualSubtitles")) && requestedTracks.length > 1) {
    return failDisabled();
  }

  try {
    const data = store();
    const video = await data.liveDelivery.recordingUpload(parsed.data.uploadId);
    const trackUploads = await Promise.all(
      requestedTracks.map(async (track) => ({ track, upload: await data.liveDelivery.recordingUpload(track.uploadId) }))
    );

    const validVideo = video && video.sessionId === id && video.uploadedBy === identity.userId &&
      video.purpose === "recording" && video.status === "uploaded";
    const validTracks = trackUploads.every(({ upload }) =>
      upload && upload.sessionId === id && upload.uploadedBy === identity.userId &&
      upload.purpose === "captions" && upload.status === "uploaded"
    );
    if (!validVideo || !validTracks) {
      return fail(
        "UPLOAD_NOT_READY",
        "A recording or subtitle upload is missing, incomplete or belongs to another class.",
        409
      );
    }

    const objects = await Promise.all([
      storage(MATERIALS_BUCKET).stat(video.storagePath),
      ...trackUploads.map(({ upload }) => storage(MATERIALS_BUCKET).stat(upload!.storagePath)),
    ]);
    const videoObject = objects[0]!;
    const metadataMatches = videoObject.sizeBytes === video.sizeBytes &&
      videoObject.contentType === video.contentType &&
      trackUploads.every(({ upload }, index) => {
        const object = objects[index + 1]!;
        return object.sizeBytes === upload!.sizeBytes && object.contentType === upload!.contentType;
      });
    if (!metadataMatches) {
      return fail(
        "UPLOAD_METADATA_MISMATCH",
        "A stored object no longer matches its upload reservation.",
        409
      );
    }

    const recordingId = await data.liveDelivery.publishRecording({
      sessionId: id,
      recordingUploadId: video.id,
      durationSeconds: parsed.data.durationSeconds ?? null,
      captionTracks: requestedTracks,
    });

    return ok({ recordingId }, 201);
  } catch (error) {
    return failFromError(error);
  }
}
