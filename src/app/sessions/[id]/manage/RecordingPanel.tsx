"use client";
import { useState } from "react";
import FileInput from "@/components/ui/FileInput";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Video } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import type { RecordingPlayback } from "@/lib/db";
import { uploadTus, type TusUploadTarget } from "@/lib/storage/tusClient";
import SessionTime from "@/components/common/SessionTime";
import RecordingDownloadOfferPanel from "./RecordingDownloadOfferPanel";

function formatDuration(totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function readDurationSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    const url = URL.createObjectURL(file);
    const done = (seconds: number | null) => {
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    video.onloadedmetadata = () => done(
      Number.isFinite(video.duration) ? Math.round(video.duration) : null
    );
    video.onerror = () => done(null);
    video.src = url;
  });
}

type CaptionDraft = {
  id: string;
  file: File | null;
  languageCode: string;
  label: string;
  isDefault: boolean;
};

const DEFAULT_CAPTION: CaptionDraft = {
  id: "caption-1",
  file: null,
  languageCode: "en",
  label: "English",
  isDefault: true,
};

export default function RecordingPanel({
  sessionId,
  recording,
  enabled,
  multilingualEnabled,
  recordingDownloadsEnabled = false,
  timezone,
}: {
  sessionId: string;
  recording: RecordingPlayback | null;
  enabled: boolean;
  multilingualEnabled: boolean;
  /** Explicit mentor-audience flag, resolved by the owning manage page. */
  recordingDownloadsEnabled?: boolean;
  /** The class's IANA zone, so the expiry renders in it (and the viewer's). */
  timezone?: string;
}) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [captionDrafts, setCaptionDrafts] = useState<CaptionDraft[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [progress, setProgress] = useState<number | null>(null);

  // No recording exists and none can be made → the panel is not there.
  // An existing recording still renders, because learners may already have
  // been given access to it.
  if (!enabled && !recording) return null;

  function addCaption() {
    setCaptionDrafts((current) => {
      if (!multilingualEnabled && current.length >= 1) return current;
      if (current.length >= 8) return current;
      const index = current.length + 1;
      return [...current, {
        ...DEFAULT_CAPTION,
        id: `caption-${crypto.randomUUID()}`,
        languageCode: index === 1 ? "en" : "hi",
        label: index === 1 ? "English" : "Hindi",
        isDefault: current.length === 0,
      }];
    });
  }

  function updateCaption(id: string, patch: Partial<CaptionDraft>) {
    setCaptionDrafts((current) => current.map((draft) => {
      if (draft.id !== id) {
        return patch.isDefault === true ? { ...draft, isDefault: false } : draft;
      }
      return { ...draft, ...patch };
    }));
  }

  function removeCaption(id: string) {
    setCaptionDrafts((current) => {
      const removed = current.find((draft) => draft.id === id);
      const next = current.filter((draft) => draft.id !== id);
      if (removed?.isDefault && next.length > 0) next[0] = { ...next[0]!, isDefault: true };
      return next;
    });
  }

  async function reserveAndUpload(
    source: File,
    purpose: "recording" | "captions",
    onReserved: (uploadId: string) => void
  ): Promise<string> {
    const normalized = purpose === "captions"
      ? new File([source], source.name, { type: "text/vtt" })
      : source;
    const contentType = purpose === "recording" ? "video/mp4" : "text/vtt";
    const reserved = await fetch(`/api/sessions/${sessionId}/recording/uploads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        purpose,
        fileName: normalized.name,
        contentType,
        sizeBytes: normalized.size,
      }),
    }).then((response) => response.json());
    if (!reserved.ok) throw new Error(reserved.error?.message ?? "Could not prepare the upload.");

    const uploadId = String(reserved.data.uploadId);
    onReserved(uploadId);
    const target = reserved.data.target as
      | { driver: "local"; uploadUrl: string }
      | TusUploadTarget;

    if (target.driver === "local") {
      const response = await fetch(target.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType },
        body: normalized,
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not upload that file.");
    } else {
      await uploadTus(normalized, target, purpose === "recording" ? setProgress : undefined);
      const confirmed = await fetch(
        `/api/sessions/${sessionId}/recording/uploads/${uploadId}`,
        { method: "PATCH" }
      ).then((response) => response.json());
      if (!confirmed.ok) throw new Error(
        confirmed.error?.message ?? "The upload could not be confirmed. Try again."
      );
    }
    return uploadId;
  }

  async function publish() {
    if (!file) return;
    const completeTracks = captionDrafts.filter((draft) => draft.file !== null);
    if (captionDrafts.some((draft) => !draft.file || !draft.languageCode.trim() || !draft.label.trim())) {
      setErr("Complete or remove every subtitle row before publishing.");
      return;
    }
    const languageKeys = completeTracks.map((track) => track.languageCode.trim().toLowerCase());
    if (new Set(languageKeys).size !== languageKeys.length) {
      setErr("Each subtitle language can be added only once.");
      return;
    }

    setBusy(true);
    setErr("");
    setProgress(0);
    const reservedIds: string[] = [];

    try {
      const uploadId = await reserveAndUpload(file, "recording", (id) => reservedIds.push(id));
      const captionTracks = [] as Array<{
        uploadId: string; languageCode: string; label: string; isDefault: boolean;
      }>;
      for (const draft of completeTracks) {
        const captionUploadId = await reserveAndUpload(
          draft.file!, "captions", (id) => reservedIds.push(id)
        );
        captionTracks.push({
          uploadId: captionUploadId,
          languageCode: draft.languageCode.trim(),
          label: draft.label.trim(),
          isDefault: draft.isDefault,
        });
      }
      if (captionTracks.length > 0 && !captionTracks.some((track) => track.isDefault)) {
        captionTracks[0]!.isDefault = true;
      }

      const durationSeconds = await readDurationSeconds(file);
      const response = await fetch(`/api/sessions/${sessionId}/recording`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          uploadId,
          captionTracks,
          durationSeconds: durationSeconds ?? undefined,
        }),
      });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not publish that recording.");
      setFile(null);
      setCaptionDrafts([]);
      router.refresh();
    } catch (error) {
      if (reservedIds.length > 0) {
        await fetch(`/api/sessions/${sessionId}/recording/uploads`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uploadIds: reservedIds }),
        }).catch(() => undefined);
      }
      setErr(error instanceof Error ? error.message : "Could not reach the server.");
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    // 9 Oct: a brand panel with the recording and its upload on a white card.
    <SectionPanel
      tone="brand"
      icon={Video}
      title="Recording"
      description="People marked present can watch this until it expires. Uploading again replaces it."
    >
    <div className="card p-5">
      {recording ? (
        <div className="rounded-xl border border-l-4 border-success/30 border-l-success bg-success/10 p-4 text-sm">
          <p className="font-bold text-success">A recording is live</p>
          <p className="mt-1 text-success">
            {recording.durationSeconds != null && <>{formatDuration(recording.durationSeconds)} long · </>}
            Available until <SessionTime utc={recording.availableUntil} canonicalTz={timezone} />
          </p>
          <p className="mt-1 text-success">
            {recording.captionTracks.length > 0
              ? `${recording.captionTracks.length} subtitle language${recording.captionTracks.length === 1 ? "" : "s"}: ${recording.captionTracks.map((track) => track.label).join(", ")}.`
              : "No subtitle file yet."}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing has been uploaded yet.</p>
      )}

      {recording && recordingDownloadsEnabled && (
        <RecordingDownloadOfferPanel recordingId={recording.recordingId} />
      )}

      {/* The recording is visible above, so its read-only state has to be
          stated — a mentor looking for the upload button needs to know why
          it is gone. Says what is true of THIS recording, not which switch
          is where. */}
      {!enabled && recording && (
        <p className="mt-3 text-sm text-muted-foreground">
          This recording is published as it is. Replacing it is not available.
        </p>
      )}

      {enabled && (
        <div className="mt-5 border-t border-border pt-4">
          <h3 className="font-semibold">{recording ? "Replace it" : "Upload a recording"}</h3>
          <div className="mt-3">
            <label className="label" htmlFor="rec-file">Video file (MP4)</label>
            <FileInput id="rec-file" accept="video/mp4" buttonLabel="Choose a video"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="font-bold">Subtitle tracks</h4>
              <p className="text-sm text-muted-foreground">Subtitle files (.vtt). Viewers can switch language while the video plays.</p>
            </div>
            <button type="button" className="btn-ghost inline-flex items-center gap-2 text-sm"
              disabled={captionDrafts.length >= (multilingualEnabled ? 8 : 1)} onClick={addCaption}>
              <Plus className="h-4 w-4" aria-hidden /> Add subtitles
            </button>
          </div>
          {/* States the limit as a limit. The Add button is already disabled
              at one track, so this explains a control the mentor can see —
              it just no longer says "disabled for this rollout". */}
          {!multilingualEnabled && (
            <p className="mt-2 text-sm text-muted-foreground">One subtitle track per recording.</p>
          )}
          <div className="mt-3 space-y-3">
            {captionDrafts.map((draft, index) => (
              <div key={draft.id} className="rounded-2xl border border-border p-4">
                <div className="grid gap-3 sm:grid-cols-[1.1fr_.55fr_.8fr_auto] sm:items-end">
                  <div>
                    <label className="label" htmlFor={`${draft.id}-file`}>Subtitle file (.vtt)</label>
                    <FileInput id={`${draft.id}-file`} accept=".vtt,text/vtt" buttonLabel="Choose a subtitle file"
                      onChange={(event) => updateCaption(draft.id, { file: event.target.files?.[0] ?? null })} />
                  </div>
                  <div>
                    <label className="label" htmlFor={`${draft.id}-language`}>Language code</label>
                    <input id={`${draft.id}-language`} className="input" value={draft.languageCode}
                      maxLength={20} onChange={(event) => updateCaption(draft.id, { languageCode: event.target.value })}
                      list="caption-language-codes" placeholder="en-IN" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`${draft.id}-label`}>Viewer label</label>
                    <input id={`${draft.id}-label`} className="input" value={draft.label}
                      maxLength={80} onChange={(event) => updateCaption(draft.id, { label: event.target.value })}
                      placeholder="English (India)" />
                  </div>
                  <button type="button" className="btn-ghost inline-flex h-10 items-center justify-center px-3"
                    aria-label={`Remove subtitle track ${index + 1}`} onClick={() => removeCaption(draft.id)}>
                    <Trash2 className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                <label className="mt-3 inline-flex items-center gap-2 text-sm">
                  <input type="radio" name="default-caption" checked={draft.isDefault}
                    onChange={() => updateCaption(draft.id, { isDefault: true })} />
                  Default subtitle language
                </label>
              </div>
            ))}
          </div>
          <datalist id="caption-language-codes">
            <option value="en">English</option><option value="en-IN">English (India)</option>
            <option value="hi">Hindi</option><option value="bn">Bengali</option>
            <option value="ta">Tamil</option><option value="te">Telugu</option>
            <option value="mr">Marathi</option><option value="kn">Kannada</option>
            <option value="ml">Malayalam</option><option value="gu">Gujarati</option>
          </datalist>

          <p className="mt-4 max-w-2xl text-sm text-muted-foreground">
            Availability is set from the platform&apos;s recording-retention policy when you publish.
            Replacing this recording uses the policy then; changing the policy later never rewrites an already published recording&apos;s expiry.
          </p>

          <button className="btn-primary mt-4" onClick={() => void publish()} disabled={busy || !file}>
            {busy
              ? progress != null && progress > 0 ? `Uploading ${progress}%…` : "Preparing upload…"
              : recording ? "Replace recording" : "Publish recording"}
          </button>
          {busy && progress != null && (
            <progress className="mt-3 w-full" max={100} value={progress}>{progress}%</progress>
          )}
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}
    </div>
    </SectionPanel>
  );
}
