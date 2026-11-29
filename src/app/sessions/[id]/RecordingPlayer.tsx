"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Clock, WifiOff } from "lucide-react";
import SheetSelect from "@/components/ui/SheetSelect";
import RecordingDownloadButton from "./RecordingDownloadButton";

function formatDuration(totalSeconds: number): string {
  const whole = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

type CaptionTrack = {
  languageCode: string;
  label: string;
  isDefault: boolean;
  url: string;
};

type RecordingResponse = {
  recordingId: string;
  url: string;
  availableUntil: string;
  durationSeconds: number | null;
  captionTracks: CaptionTrack[];
  /** `null` when playback resume is switched off — the API no longer sends a position then. */
  progress: { positionSeconds: number; completed: boolean; updatedAt: string | null } | null;
  playbackResumeEnabled: boolean;
  multilingualSubtitlesEnabled: boolean;
};

/**
 * Private attendee-only player with disconnect-safe continuation.
 *
 * Progress is written to local storage immediately and periodically to the
 * server. Local state covers a dropped connection; server state covers a
 * different browser/device. Neither path grants access—the recording API and
 * progress RPC repeat the same attendance/partner check.
 */
export default function RecordingPlayer({
  sessionId,
  viewerId,
  recordingDownloadsEnabled = false,
}: {
  sessionId: string;
  viewerId: string;
  /** Resolved server-side for the learner audience before this control mounts. */
  recordingDownloadsEnabled?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastServerSaveRef = useRef(0);
  const retryCountRef = useRef(0);
  const [state, setState] = useState<"loading" | "ready" | "none">("loading");
  const [recording, setRecording] = useState<RecordingResponse | null>(null);
  const [selectedCaption, setSelectedCaption] = useState<string>("off");
  const [online, setOnline] = useState(true);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [resumedAt, setResumedAt] = useState<number | null>(null);

  const localKey = useMemo(
    () => recording ? `mentorpool:recording-progress:${viewerId}:${recording.recordingId}` : null,
    [recording, viewerId]
  );

  const fetchRecording = useCallback(async (preservePosition?: number) => {
    const response = await fetch(`/api/sessions/${sessionId}/recording`, { cache: "no-store" });
    const json = await response.json();
    if (!json.ok || !json.data.recording) {
      setState("none");
      setRecording(null);
      return;
    }
    const next = json.data.recording as RecordingResponse;
    setRecording(next);
    setSelectedCaption((current) => {
      if (current !== "off" && next.captionTracks.some((track) => track.languageCode === current)) {
        return current;
      }
      return next.captionTracks.find((track) => track.isDefault)?.languageCode ?? "off";
    });
    setPlaybackFailed(false);
    setState("ready");
    if (preservePosition != null) {
      requestAnimationFrame(() => {
        const video = videoRef.current;
        if (video && Number.isFinite(preservePosition)) video.currentTime = preservePosition;
      });
    }
  }, [sessionId]);

  useEffect(() => {
    let alive = true;
    setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    void fetchRecording().catch(() => {
      if (alive) setState("none");
    });
    const onlineHandler = () => {
      setOnline(true);
      const position = videoRef.current?.currentTime ?? 0;
      void fetchRecording(position).catch(() => undefined);
    };
    const offlineHandler = () => setOnline(false);
    window.addEventListener("online", onlineHandler);
    window.addEventListener("offline", offlineHandler);
    return () => {
      alive = false;
      window.removeEventListener("online", onlineHandler);
      window.removeEventListener("offline", offlineHandler);
    };
  }, [fetchRecording]);

  const saveProgress = useCallback(async (force = false, completed = false) => {
    const video = videoRef.current;
    if (!video || !recording?.playbackResumeEnabled || !localKey) return;
    const positionSeconds = Math.max(0, Math.floor(video.currentTime || 0));
    const durationSeconds = Number.isFinite(video.duration) && video.duration > 0
      ? Math.floor(video.duration)
      : recording.durationSeconds;
    const payload = { positionSeconds, durationSeconds, completed };
    try {
      localStorage.setItem(localKey, JSON.stringify({ ...payload, savedAt: Date.now() }));
    } catch {
      // Private mode/storage quotas must not interrupt playback.
    }
    const now = Date.now();
    if (!force && now - lastServerSaveRef.current < 10_000) return;
    lastServerSaveRef.current = now;
    if (!navigator.onLine) return;
    await fetch(`/api/sessions/${sessionId}/recording/progress`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: force,
    }).catch(() => undefined);
  }, [localKey, recording, sessionId]);

  useEffect(() => {
    const interval = window.setInterval(() => void saveProgress(false), 10_000);
    const pageHide = () => void saveProgress(true);
    const visibility = () => {
      if (document.visibilityState === "hidden") void saveProgress(true);
    };
    window.addEventListener("pagehide", pageHide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pagehide", pageHide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [saveProgress]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    for (let index = 0; index < video.textTracks.length; index++) {
      const track = video.textTracks[index]!;
      track.mode = selectedCaption !== "off" && track.language === selectedCaption
        ? "showing"
        : "disabled";
    }
  }, [selectedCaption, recording]);

  function restoreProgress() {
    const video = videoRef.current;
    if (!video || !recording || !recording.playbackResumeEnabled || !recording.progress) return;
    const progress = recording.progress;
    let localPosition = 0;
    let useLocalPosition = false;
    if (localKey) {
      try {
        const stored = JSON.parse(localStorage.getItem(localKey) ?? "null") as {
          positionSeconds?: number; completed?: boolean; savedAt?: number;
        } | null;
        const serverSavedAt = progress.updatedAt
          ? Date.parse(progress.updatedAt)
          : 0;
        if (stored && !stored.completed && Number(stored.savedAt ?? 0) >= serverSavedAt) {
          localPosition = Math.max(0, Number(stored.positionSeconds ?? 0));
          useLocalPosition = Number.isFinite(localPosition);
        }
      } catch {
        localPosition = 0;
        useLocalPosition = false;
      }
    }
    const serverPosition = progress.completed ? 0 : progress.positionSeconds;
    // Select by freshness, not truthiness. Zero is a meaningful local fact: a
    // learner may intentionally rewind to the beginning while disconnected.
    const candidate = Math.max(0, useLocalPosition ? localPosition : serverPosition);
    const duration = Number.isFinite(video.duration) ? video.duration : recording.durationSeconds ?? 0;
    if (candidate > 5 && (!duration || candidate < duration - 10)) {
      video.currentTime = candidate;
      setResumedAt(candidate);
    }
  }

  async function recoverPlayback() {
    const position = videoRef.current?.currentTime ?? 0;
    if (!online || retryCountRef.current >= 2) {
      setPlaybackFailed(true);
      return;
    }
    retryCountRef.current += 1;
    try {
      await fetchRecording(position);
      // A successful refresh starts a new recovery window. Without this,
      // two earlier transient failures permanently consume the retry budget
      // even after playback has recovered.
      retryCountRef.current = 0;
      setPlaybackFailed(false);
    } catch {
      setPlaybackFailed(true);
    }
  }

  if (state === "loading") {
    return <p className="mt-2 text-sm text-muted-foreground">Checking for a recording…</p>;
  }
  if (state === "none" || !recording) {
    return (
      <p className="notice-info mt-2">
        No recording is available to you. Recordings are for learners marked
        present, and they expire.
      </p>
    );
  }

  /* 9 Oct colour pass: the player is a white card, so it holds its shape on
     whatever panel the class page puts the Recording section on. */
  return (
    <div className="card mt-3 p-4">
      {!online && (
        <p role="status" className="notice-warning mb-3 flex items-start gap-2">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>You are offline. Playback may continue for a while, and your place is saved for when you reconnect.</span>
        </p>
      )}
      {resumedAt != null && (
        <p role="status" className="notice-info mb-3 flex items-start gap-2">
          <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>Resumed from {formatDuration(resumedAt)}. Use the scrubber to restart from the beginning.</span>
        </p>
      )}
      {playbackFailed ? (
        <div className="notice-error p-4">
          <p className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />This recording could not be loaded. Check your connection and try again.</p>
          <button type="button" className="btn-ghost mt-3" onClick={() => {
            retryCountRef.current = 0;
            setPlaybackFailed(false);
            void recoverPlayback();
          }}>Try again</button>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            src={recording.url}
            controls
            playsInline
            preload="metadata"
            className="w-full rounded-xl border border-border bg-black"
            onLoadedMetadata={restoreProgress}
            onTimeUpdate={() => void saveProgress(false)}
            onPause={() => void saveProgress(true)}
            onEnded={() => void saveProgress(true, true)}
            onError={() => void recoverPlayback()}
          >
            {recording.captionTracks.map((track) => (
              <track
                key={`${track.languageCode}:${track.label}`}
                kind="captions"
                srcLang={track.languageCode}
                label={track.label}
                src={track.url}
                default={track.isDefault}
              />
            ))}
          </video>
          {recording.captionTracks.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label className="text-sm font-bold" htmlFor={`subtitle-${sessionId}`}>Subtitles</label>
              <SheetSelect
                id={`subtitle-${sessionId}`}
                label="Subtitles"
                className="max-w-xs"
                value={selectedCaption}
                onValueChange={setSelectedCaption}
                disabled={!recording.multilingualSubtitlesEnabled && recording.captionTracks.length > 1}
                groups={[{ options: [{ value: "off", label: "Off" }, ...recording.captionTracks.map((track) => ({ value: track.languageCode, label: track.label }))] }]}
              />
            </div>
          )}
        </>
      )}
      <p className="mt-2 text-sm text-muted-foreground">
        {recording.durationSeconds != null && <>{formatDuration(recording.durationSeconds)} long</>}
        {recording.durationSeconds != null && recording.availableUntil && " · "}
        {/* "Playback links expire quickly and are refreshed after reconnect"
            was how it works, not what it means for the viewer — cut. */}
        Available until {new Date(recording.availableUntil).toLocaleDateString("en-IN", {
          day: "numeric", month: "long", year: "numeric",
        })}.
      </p>
      {recordingDownloadsEnabled && (
        <RecordingDownloadButton recordingId={recording.recordingId} />
      )}
    </div>
  );
}
