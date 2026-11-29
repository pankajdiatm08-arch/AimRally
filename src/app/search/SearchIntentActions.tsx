"use client";
import { useState } from "react";
import { BellRing, BookmarkPlus, Share2, UsersRound } from "lucide-react";
import { shareOrCopy } from "@/lib/sharing/copyText";

export default function SearchIntentActions({
  query, vertical, language, signedIn, peerSharingEnabled, poolRequestsEnabled, defaultExpiryDays, allowExpiryOverride,
}: {
  query: string; vertical: string; language: string; signedIn: boolean; peerSharingEnabled: boolean;
  poolRequestsEnabled: boolean; defaultExpiryDays: number; allowExpiryOverride: boolean;
}) {
  const [message, setMessage] = useState(""); const [busy, setBusy] = useState(false);
  const [signalId, setSignalId] = useState<string | null>(null);
  const [holding, setHolding] = useState(false);
  const [confirmingDiscoverable, setConfirmingDiscoverable] = useState(false);
  const [expiryDays, setExpiryDays] = useState(defaultExpiryDays);

  /**
   * `vertical`/`language` are props frozen at the last page navigation —
   * the actual `<select>`s live in the server-rendered form above this
   * component (uncontrolled, `defaultValue` only) and only reach the URL
   * on explicit submit. Without this, changing a dropdown and then
   * clicking "Save privately"/"Make this search discoverable" WITHOUT
   * clicking "Search" first sent the stale pre-change values to the API —
   * a real reported bug, not a hypothetical one.
   */
  function currentFilters(): { vertical: string; language: string } {
    const verticalEl = document.getElementById("vertical") as HTMLSelectElement | null;
    const languageEl = document.getElementById("language") as HTMLSelectElement | null;
    return { vertical: verticalEl?.value ?? vertical, language: languageEl?.value ?? language };
  }

  async function save(shareWithCircles: boolean) {
    if (!signedIn) { window.location.href = "/login"; return; }
    setBusy(true); setMessage("");
    try {
      const { vertical, language } = currentFilters();
      const response = await fetch("/api/recommendations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, vertical: vertical || null, language: language || null, page: 1, limit: 10, shareWithCircles }) });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save the learning need.");
      setSignalId(json.data.signalId);
      setMessage(shareWithCircles ? "Shared privately with opted-in learning circles for 30 days." : "Saved privately to improve your recommendations.");
    }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(false); }
  }

  async function confirmDiscoverable() {
    if (!signedIn) { window.location.href = "/login"; return; }
    setBusy(true); setMessage("");
    try {
      let id = signalId;
      if (!id) {
        const { vertical, language } = currentFilters();
        const saveResponse = await fetch("/api/recommendations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query, vertical: vertical || null, language: language || null, page: 1, limit: 10, shareWithCircles: false }) });
        const saveJson = await saveResponse.json();
        if (!saveJson.ok) throw new Error(saveJson.error?.message ?? "Could not save the learning need.");
        id = saveJson.data.signalId; setSignalId(id);
      }
      const response = await fetch("/api/pool-requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ signalId: id, expiryDays: allowExpiryOverride ? expiryDays : undefined }) });
      const json = await response.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not make this search discoverable.");
      setHolding(true); setConfirmingDiscoverable(false);
      setMessage(`This search is now discoverable for ${allowExpiryOverride ? expiryDays : defaultExpiryDays} days. Someone else has to separately make the same search discoverable before you are connected — nothing is charged and no group forms until you open one.`);
    }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Could not reach the server."); }
    finally { setBusy(false); }
  }

  async function shareSearch() {
    const url = window.location.href; const data = { title: `Learning search: ${query}`, text: `I am exploring ${query} on this learning network.`, url };
    const outcome = await shareOrCopy(url, { title: data.title, text: data.text });
    if (outcome === "shared" || outcome === "cancelled") return;
    setMessage(outcome === "copied"
      ? "Search link copied."
      : "This browser would not let us copy — the link is in the address bar.");
  }

  if (!query) return null;
  return <div className="mt-4">
    <div className="scroll-shelf sm:flex-wrap sm:overflow-visible sm:pb-0">
      <button type="button" className="action-chip" disabled={busy} onClick={() => void save(false)}><BookmarkPlus className="h-4 w-4" aria-hidden />Save privately</button>
      {peerSharingEnabled && <button type="button" className="action-chip" disabled={busy} onClick={() => void save(true)}><UsersRound className="h-4 w-4" aria-hidden />Find opted-in peers</button>}
      {poolRequestsEnabled && !holding && !confirmingDiscoverable && (
        <button type="button" className="action-chip" disabled={busy} onClick={() => setConfirmingDiscoverable(true)}>
          <BellRing className="h-4 w-4" aria-hidden />Keep looking for me
        </button>
      )}
      <button type="button" className="action-chip" onClick={() => void shareSearch()}><Share2 className="h-4 w-4" aria-hidden />Share this search</button>
    </div>

    {confirmingDiscoverable && (
      <div className="w-full rounded-xl border border-border bg-muted p-4 text-sm">
        <p className="font-bold">Make this search discoverable?</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {/*
            Trimmed from 242 characters. Every fact survives — mutual opt-in,
            anonymity until a group starts, cancellable — because each one
            changes whether a person consents. The words that went were the
            ones restating the others.
          */}
          Learners searching the same thing, who also opt in, are told about each other. Your name stays hidden until you start a group. Cancel any time.
        </p>
        {allowExpiryOverride ? (
          <label className="mt-3 flex items-center gap-2 text-xs font-medium">
            Stay discoverable for
            <input type="number" min={1} max={90} className="input w-20" value={expiryDays} onChange={(e) => setExpiryDays(Math.max(1, Math.min(90, Number(e.target.value) || defaultExpiryDays)))} />
            days
          </label>
        ) : (
          <p className="mt-3 text-xs font-medium">Stays discoverable for {defaultExpiryDays} days (set by the platform).</p>
        )}
        <div className="mt-3 flex gap-2">
          <button type="button" className="btn-primary text-xs" disabled={busy} onClick={() => void confirmDiscoverable()}>Yes, make it discoverable</button>
          <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={() => setConfirmingDiscoverable(false)}>Not now</button>
        </div>
      </div>
    )}
    {message && <p role="status" className="mt-2 w-full text-xs font-medium text-muted-foreground">{message}</p>}
  </div>;
}
