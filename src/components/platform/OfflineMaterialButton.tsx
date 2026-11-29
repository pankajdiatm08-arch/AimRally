"use client";

import { useState } from "react";
import { saveEncryptedMaterial } from "@/lib/offline/encryptedStore";

export default function OfflineMaterialButton({
  ownerId,
  sessionId,
  materialId,
  title,
  contentType,
}: {
  ownerId: string;
  sessionId: string;
  materialId: string;
  title: string;
  contentType: string | null;
}) {
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");

  async function save() {
    setState("saving");
    setError("");
    try {
      const signed = await fetch(`/api/sessions/${sessionId}/materials?materialId=${encodeURIComponent(materialId)}`);
      const envelope = await signed.json();
      if (!envelope.ok || !envelope.data?.url) {
        throw new Error(envelope.error?.message ?? "That file is not available.");
      }
      const response = await fetch(envelope.data.url, { credentials: "omit" });
      if (!response.ok) throw new Error("The authorised download expired. Try again.");
      const bytes = await response.arrayBuffer();
      await saveEncryptedMaterial({
        ownerId,
        id: materialId,
        sessionId,
        title,
        contentType: response.headers.get("content-type") || contentType || "application/octet-stream",
        bytes,
      });
      setState("saved");
    } catch (caught) {
      setState("idle");
      setError(caught instanceof Error ? caught.message : "Could not save that file offline.");
    }
  }

  return (
    <span className="ml-2 inline-flex flex-col items-start align-middle">
      <button type="button" className="text-xs font-medium text-primary underline" disabled={state === "saving"} onClick={() => void save()}>
        {state === "saving" ? "Encrypting…" : state === "saved" ? "Saved offline" : "Save encrypted offline"}
      </button>
      {error && <span role="alert" className="mt-1 max-w-xs text-xs text-destructive">{error}</span>}
    </span>
  );
}
