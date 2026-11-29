"use client";

import { useCallback, useEffect, useState } from "react";
import SessionTime from "@/components/common/SessionTime";
import Link from "next/link";
import {
  clearOfflineMaterials,
  listOfflineMaterials,
  readOfflineMaterial,
  removeOfflineMaterial,
  type OfflineMaterial,
} from "@/lib/offline/encryptedStore";

export default function OfflineLibrary({ ownerId }: { ownerId: string }) {
  const [items, setItems] = useState<OfflineMaterial[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setItems(await listOfflineMaterials(ownerId));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Offline storage is unavailable.");
    }
  }, [ownerId]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function open(item: OfflineMaterial) {
    setBusy(`open:${item.id}`);
    setError("");
    try {
      const { blob } = await readOfflineMaterial(ownerId, item.id);
      const url = URL.createObjectURL(blob);
      const opened = window.open(url, "_blank", "noopener");
      if (!opened) {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = item.title;
        anchor.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not decrypt that item.");
    } finally {
      setBusy("");
    }
  }

  async function remove(id: string) {
    setBusy(`remove:${id}`);
    setError("");
    try {
      await removeOfflineMaterial(ownerId, id);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove that item.");
    } finally {
      setBusy("");
    }
  }

  async function clearAll() {
    if (!window.confirm("Remove every encrypted offline item saved for this profile on this device?")) return;
    setBusy("clear");
    setError("");
    try {
      await clearOfflineMaterials(ownerId);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not clear the offline library.");
    } finally {
      setBusy("");
    }
  }

  return (
    <div>
      {error && <p role="alert" className="notice-error mb-3">{error}</p>}
      {items.length === 0 ? (
        /* 9 Oct: the empty state says what this is for, gives the one
           example action, and offers one next step. */
        <div className="card p-6">
          <p className="font-bold text-foreground">Nothing saved on this device yet.</p>
          <p className="mt-1 text-sm text-foreground">
            Open a class you are in and choose <strong>Save encrypted offline</strong> beside a file to read it without a connection.
          </p>
          <Link href="/progress" className="btn-primary mt-4 inline-flex">Open your classes</Link>
        </div>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold text-foreground">{items.length} encrypted item{items.length === 1 ? "" : "s"}, up to 500 MB per profile</p>
            <button type="button" className="btn-ghost text-sm" disabled={busy === "clear"} onClick={() => void clearAll()}>
              {busy === "clear" ? "Clearing…" : "Clear this profile’s offline library"}
            </button>
          </div>
          <ul className="space-y-3">
            {items.map((item) => (
              <li key={item.id} className="card flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="truncate font-bold">{item.title}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 text-sm text-muted-foreground"><span>{Math.ceil(item.sizeBytes / 1024)} KB</span><span>Saved <SessionTime utc={new Date(item.savedAt).toISOString()} /></span></p>
                </div>
                <div className="flex gap-2">
                  <button type="button" className="btn-primary text-sm" disabled={busy === `open:${item.id}`} onClick={() => void open(item)}>{busy === `open:${item.id}` ? "Opening…" : "Open"}</button>
                  <button type="button" className="btn-ghost text-sm" disabled={busy === `remove:${item.id}`} onClick={() => void remove(item.id)}>Remove</button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
