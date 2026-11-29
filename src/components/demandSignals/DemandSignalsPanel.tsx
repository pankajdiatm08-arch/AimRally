"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — "PEOPLE ASKING FOR THIS", SEEN ONLY BY THE POOL'S ORGANISER
 * ═══════════════════════════════════════════════════════════════════════
 *  Public posts by potential learners on other platforms, in any language,
 *  that ask for what this pool offers — each with where it was posted, its
 *  language, the words that matched and a "View original" link.
 *
 *  ⚠️  WHAT IT WILL NEVER DO, AND THE PANEL SAYS SO: contact anybody, read a
 *      member list, sign in anywhere, or keep a poster's name, handle,
 *      number or email. The organiser reads the original on its own
 *      platform and decides what to do there.
 */
import { useState } from "react";
import { Megaphone, Plus } from "lucide-react";
import FormError from "@/components/common/FormError";
import SheetSelect from "@/components/ui/SheetSelect";
import type { DemandBoard, DemandSignal, ImportResult } from "@/lib/demandSignals/types";
import { BAND_LABELS, DEMAND_LIMITS, type SignalStatus } from "@/lib/demandSignals/vocabulary";
import DemandSignalCard from "./DemandSignalCard";

type CallResult<T> = { ok: true; data: T } | { ok: false; message: string; code?: string };

async function call<T>(path: string, init: RequestInit = {}): Promise<CallResult<T>> {
  try {
    const res = await fetch(path, { ...init, headers: { "Content-Type": "application/json" }, credentials: "same-origin", cache: "no-store" });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string; code?: string } } | null;
    if (json?.ok) return { ok: true, data: json.data as T };
    return { ok: false, message: json?.error?.message ?? "That did not go through. Try again.", code: json?.error?.code };
  } catch {
    return { ok: false, message: "Could not reach the server. Nothing was saved — try again." };
  }
}

type Connector = { key: string; label: string; credentialFields: string[] };

export default function DemandSignalsPanel({
  initial,
  matchedOn,
  connectors,
}: {
  initial: DemandBoard;
  matchedOn: Array<{ key: string; label: string; kind: string }>;
  connectors: Connector[];
}) {
  const [board, setBoard] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [showDismissed, setShowDismissed] = useState(false);

  const base = `/api/campaigns/${encodeURIComponent(board.campaign.id)}/demand-signals`;
  const active = board.signals.filter((s) => s.status !== "dismissed");
  const dismissed = board.signals.filter((s) => s.status === "dismissed");

  async function refresh() {
    const r = await call<{ board: DemandBoard }>(base);
    if (r.ok) setBoard(r.data.board);
  }

  function replace(signal: DemandSignal) {
    setBoard((b) => ({ ...b, signals: b.signals.map((s) => (s.id === signal.id ? signal : s)) }));
  }

  async function setStatus(signal: DemandSignal, status: SignalStatus) {
    setBusy(signal.id);
    setError(null);
    const r = await call<{ signal: DemandSignal }>(`${base}/${signal.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    setBusy(null);
    if (!r.ok) return setError(r.message);
    replace(r.data.signal);
    setAnnouncement(`Marked ${status === "new" ? "as new" : status}.`);
    void refresh();
  }

  async function setRemoved(signal: DemandSignal, removed: boolean) {
    setBusy(signal.id);
    setError(null);
    const r = await call<{ signal: DemandSignal }>(`${base}/${signal.id}`, {
      method: "PATCH",
      body: JSON.stringify({ sourceStatus: removed ? "removed" : "unverified" }),
    });
    setBusy(null);
    if (!r.ok) return setError(r.message);
    replace(r.data.signal);
    setAnnouncement(removed ? "Marked the original as removed." : "Marked the original as available.");
  }

  const card = (s: DemandSignal) => (
    <DemandSignalCard
      key={s.id}
      signal={s}
      busy={busy === s.id}
      canManage={board.canManage}
      onStatus={(status) => void setStatus(s, status)}
      onSourceRemoved={(removed) => void setRemoved(s, removed)}
    />
  );

  const decided = board.calibration.filter((b) => b.contacted + b.joined + b.dismissed > 0);

  return (
    /*
     * 9 Oct: the forming panel — people asking for this pool are demand
     * gathering. SectionPanel's classes by hand so the heading id and the
     * test ids stay exactly as they were; the faded `bg-muted/30` header
     * strip is gone. Posts are white cards on the tint, the forms are a
     * white card each.
     */
    <section className="section-panel section-panel-forming mt-6" aria-labelledby="demand-title" data-testid="demand-panel" data-section-tone="forming">
      <div className="flex min-w-0 items-start gap-3">
        <span className="section-panel-icon" aria-hidden>
          <Megaphone className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="eyebrow">Only you see this</p>
          <h2 id="demand-title" className="section-panel-title mt-0.5">People asking for this</h2>
          <p className="mt-1 max-w-2xl text-sm text-foreground">
            Public posts elsewhere, in any language, asking for what this pool offers. Read each on its own platform and
            decide there. Nobody is contacted for you, and nobody&apos;s name, handle, number or email is kept. Posts are
            deleted after {board.retentionDays} days.
          </p>
        </div>
      </div>
      <div className="mt-3" data-testid="demand-matched-on">
        <p className="text-xs font-semibold text-foreground">Posts are matched on</p>
        {matchedOn.length > 0 ? (
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {matchedOn.map((c) => (
              <li key={c.key} className="chip-brand badge-label">{c.label}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm">Nothing yet. This pool&apos;s title and track do not name a subject we recognise.</p>
        )}
      </div>
      {/* Spaced items, not a "·" run (9 Oct capture review). */}
      <p className="mt-3 flex flex-wrap gap-x-3 text-sm font-semibold" data-testid="demand-counts">
        <span>{board.counts.total} {board.counts.total === 1 ? "post" : "posts"}</span>
        <span>{board.counts.contacted} contacted</span>
        <span>{board.counts.joined} joined</span>
      </p>

      <div aria-live="polite" role="status" className="sr-only">{announcement}</div>
      {error && <FormError className="mt-4">{error}</FormError>}
      {notice && <p className="notice-success mt-4" role="status">{notice}</p>}

      <div className="mt-4">
        {active.length === 0 ? (
          // A white card with the dashed marigold "still gathering" edge.
          <div className="rounded-xl border border-dashed border-forming-deep/45 bg-card p-4 text-sm" data-testid="demand-empty">
            <p className="font-semibold">Nobody has been found asking for this yet.</p>
            <p className="mt-1 text-foreground">
              Add a post you have seen below. A description naming the exam, the stage (mains, interview…) and the
              subject finds more.
            </p>
          </div>
        ) : (
          <ul className="space-y-3" data-testid="demand-signals">{active.map(card)}</ul>
        )}
        {dismissed.length > 0 && (
          <div className="mt-4">
            <button type="button" className="btn-ghost btn-sm bg-card" aria-expanded={showDismissed} onClick={() => setShowDismissed((v) => !v)}>
              {showDismissed ? "Hide" : "Show"} dismissed ({dismissed.length})
            </button>
            {showDismissed && <ul className="mt-3 space-y-3">{dismissed.map(card)}</ul>}
          </div>
        )}
        {decided.length > 0 && (
          <p className="mt-4 text-xs text-foreground" data-testid="demand-calibration">
            How the matches have turned out:{" "}
            {/* The band's words, not its key ("strong"), and no "·" run. */}
            {decided.map((b) => `${BAND_LABELS[b.band]}, ${b.joined} of ${b.total} joined`).join("; ")}.
          </p>
        )}
      </div>

      {board.canManage && (
        <div className="card mt-4 p-5">
          <h3 className="text-base font-bold">Add a post you have seen</h3>
          <AddPostForm
            endpoint={base}
            onAdded={(message) => {
              setNotice(message);
              setAnnouncement(message);
              void refresh();
            }}
          />
        </div>
      )}

      {board.canManage && connectors.length > 0 && (
        <div className="card mt-4 p-5">
          <h3 className="text-base font-bold">Bring in posts from a source you have access to</h3>
          <ConnectorForm
            endpoint={`${base}/connector`}
            connectors={connectors}
            onDone={(message) => {
              setNotice(message);
              setAnnouncement(message);
              void refresh();
            }}
          />
        </div>
      )}
    </section>
  );
}

function AddPostForm({ endpoint, onAdded }: { endpoint: string; onAdded: (message: string) => void }) {
  const [url, setUrl] = useState("");
  const [noLink, setNoLink] = useState(false);
  const [text, setText] = useState("");
  const [postedAt, setPostedAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!noLink && !/^https:\/\//i.test(url.trim())) return setError("Paste the post's https:// link, or tick that it is a WhatsApp message.");
    if (text.trim().length < DEMAND_LIMITS.excerptMin) return setError("Paste the words of the post.");
    setBusy(true);
    const r = await call<{ created: boolean; removedNotice: string }>(endpoint, {
      method: "POST",
      body: JSON.stringify({
        url: noLink ? null : url.trim(),
        platform: noLink ? "whatsapp" : null,
        text,
        postedAt: postedAt || null,
      }),
    });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setUrl("");
    setText("");
    setPostedAt("");
    onAdded([r.data.created ? "Added." : "Already here — counted as seen again.", r.data.removedNotice].filter(Boolean).join(" "));
  }

  return (
    <form className="mt-3 grid gap-3" onSubmit={(e) => void submit(e)} noValidate data-testid="demand-add">
      <p className="text-sm text-muted-foreground">
        Paste only the words of the post. Leave out the poster&apos;s name, handle and contact details — they are removed
        or refused anyway.
      </p>
      <div className="min-w-0">
        <label className="label" htmlFor="demand-url">Link to the post (https)</label>
        <input
          id="demand-url"
          className="input"
          type="url"
          inputMode="url"
          value={url}
          disabled={noLink}
          maxLength={DEMAND_LIMITS.urlMax + 200}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.reddit.com/r/…/comments/…"
          autoComplete="off"
        />
      </div>
      <label className="flex min-h-[2.75rem] items-center gap-2 text-sm">
        <input type="checkbox" className="h-4 w-4" checked={noLink} onChange={(e) => setNoLink(e.target.checked)} data-testid="demand-no-link-toggle" />
        It is a WhatsApp message — there is no public link
      </label>
      <div className="min-w-0">
        <label className="label" htmlFor="demand-text">What the post says</label>
        <textarea
          id="demand-text"
          className="input min-h-[6rem]"
          value={text}
          maxLength={DEMAND_LIMITS.rawTextMax}
          onChange={(e) => setText(e.target.value)}
          dir="auto"
          aria-describedby="demand-text-help"
        />
        <p id="demand-text-help" className="mt-1 text-xs text-muted-foreground">
          Any language or script. The first {DEMAND_LIMITS.excerptMax} characters are kept.
        </p>
      </div>
      <div className="min-w-0 sm:max-w-[16rem]">
        <label className="label" htmlFor="demand-posted">When it was posted (optional)</label>
        <input id="demand-posted" className="input" type="date" value={postedAt} onChange={(e) => setPostedAt(e.target.value)} />
      </div>
      {error && <FormError>{error}</FormError>}
      <div>
        <button type="submit" className="btn-secondary btn-sm" disabled={busy}>
          <Plus className="h-4 w-4" aria-hidden /> Add this post
        </button>
      </div>
    </form>
  );
}

function ConnectorForm({ endpoint, connectors, onDone }: { endpoint: string; connectors: Connector[]; onDone: (message: string) => void }) {
  const [provider, setProvider] = useState(connectors[0]?.key ?? "");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [sources, setSources] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const chosen = connectors.find((c) => c.key === provider) ?? connectors[0];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    const list = sources.split(",").map((s) => s.trim()).filter(Boolean);
    if (list.length === 0) return setError("Name at least one source.");
    setRunning(true);
    const r = await call<{ run: ImportResult }>(endpoint, {
      method: "POST",
      body: JSON.stringify({ provider, credentials, sources: list, query: "" }),
    });
    setRunning(false);
    setCredentials({});
    if (!r.ok) return setError(r.message);
    setResult(r.data.run);
    onDone(`${r.data.run.added} added, ${r.data.run.duplicates} already here, ${r.data.run.notRelevant} not about this pool.`);
  }

  return (
    <form className="mt-3 grid gap-3" onSubmit={(e) => void submit(e)} noValidate data-testid="demand-connector">
      <p className="text-sm text-muted-foreground">
        Uses an official API with your own key. The key is used for this one request and never stored.
      </p>
      <div className="min-w-0 sm:max-w-[20rem]">
        <label className="label" htmlFor="demand-provider">Source</label>
        {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
        <SheetSelect
          id="demand-provider"
          label="Source"
          value={provider}
          onValueChange={setProvider}
          groups={[{ options: connectors.map((c) => ({ value: c.key, label: c.label })) }]}
        />
      </div>
      {chosen?.credentialFields.map((field) => (
        <div key={field} className="min-w-0 sm:max-w-[20rem]">
          <label className="label" htmlFor={`demand-cred-${field}`}>{field === "token" ? "Key or token" : field}</label>
          <input
            id={`demand-cred-${field}`}
            className="input"
            type="password"
            autoComplete="off"
            value={credentials[field] ?? ""}
            onChange={(e) => setCredentials((c) => ({ ...c, [field]: e.target.value }))}
          />
        </div>
      ))}
      <div className="min-w-0">
        <label className="label" htmlFor="demand-sources">Channels or groups to read (comma separated)</label>
        <input id="demand-sources" className="input" value={sources} onChange={(e) => setSources(e.target.value)} autoComplete="off" />
      </div>
      {error && <FormError>{error}</FormError>}
      {running && (
        <p className="notice-info" role="status" data-testid="demand-connector-running">
          Reading {sources.split(",").filter((s) => s.trim()).length} source(s)… Nothing is counted until it finishes.
        </p>
      )}
      {result && (
        <div className={result.status === "succeeded" ? "notice-success" : "notice-warning"} data-testid="demand-connector-result" data-run-status={result.status}>
          <p className="font-semibold">
            {result.status === "succeeded" ? "Every source answered." : result.status === "partial" ? "Some sources failed." : "No source answered."}
          </p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {result.sourceResults.map((s) => (
              <li key={s.source}>
                {s.source}: {s.ok ? `${s.fetched ?? 0} read` : s.error}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <button type="submit" className="btn-secondary btn-sm" disabled={running}>
          Bring in posts
        </button>
      </div>
    </form>
  );
}
