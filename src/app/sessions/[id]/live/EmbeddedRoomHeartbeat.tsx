"use client";

import { useEffect } from "react";

export default function EmbeddedRoomHeartbeat({ sessionId }: { sessionId: string }) {
  useEffect(() => {
    let active = true;
    const beat = async () => {
      try {
        const response = await fetch(`/api/sessions/${sessionId}/live`, {
          method: "PATCH",
          cache: "no-store",
        });
        if (!active) return;
        if (response.status === 401 || response.status === 403) {
          window.location.assign(`/sessions/${sessionId}`);
          return;
        }
        const body = await response.json();
        if (!body.ok && String(body.error?.code ?? "") === "ROOM_NOT_OPEN") {
          window.location.assign(`/sessions/${sessionId}?justFinished=1`);
        }
      } catch {
        // A missed heartbeat only loses the bounded interval, not the room.
      }
    };

    void beat();
    const timer = window.setInterval(beat, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionId]);

  return null;
}
