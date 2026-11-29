/** Role-explicit flag reads for the two recording-download workflows. */
import { store } from "@/lib/db";

export type RecordingDownloadActor = "learner" | "mentor";

/**
 * The database remains authoritative and repeats this check through
 * `flag_chain_on_for_user`. This is the matching server/UI preflight: it
 * avoids a dual-role person seeing a control resolved for the wrong profile.
 */
export async function recordingDownloadsEnabledFor(
  userId: string,
  role: RecordingDownloadActor,
): Promise<boolean> {
  try {
    const data = store();
    const [recordings, downloads] = await Promise.all([
      data.config.flagForUser("enableRecordings", userId, role),
      data.config.flagForUser("enableRecordingDownloads", userId, role),
    ]);
    return recordings.enabled && downloads.enabled;
  } catch {
    return false;
  }
}
