"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  237 — "SHARE TO YOUR OWN CHANNELS", SEEN ONLY BY THE POOL'S ORGANISER
 * ═══════════════════════════════════════════════════════════════════════
 *  Connect a channel you run with its own credential, then share this pool
 *  there in one step. Rendered by `PromoteSlot` only when Promote AND its
 *  connections flag are on and the viewer organises the pool.
 *
 *  ⚠️  THE CREDENTIAL GOES ONE WAY. It is typed into a password field, sent
 *      once, and the field is cleared. No response this panel receives
 *      carries it, and nothing here can display it again.
 *
 *  ⚠️  EVERY PLATFORM WORD ON THIS PANEL IS DATA (owner directive): the
 *      platform's name, description, help text, and what its credential and
 *      channel are called come from `promotion_connection_platforms`, which
 *      staff edit. The panel only knows WHETHER a platform can be connected.
 *
 *  ⚠️  ONE SHARE PER CLICK, EVEN A DOUBLE CLICK. The in-flight guard is a
 *      ref (set synchronously, before React re-renders), the request carries
 *      an idempotency key, and Postgres treats a second click while the
 *      first is sending as the first click.
 */
import { useRef, useState } from "react";
import { Share2 } from "lucide-react";
import SessionTime from "@/components/common/SessionTime";
import SheetSelect from "@/components/ui/SheetSelect";
import type { TransportMode } from "@/lib/promote/connections/connector";
import type { Connection, ConnectionsBoard, PlatformCopy } from "@/lib/promote/connections/types";
import type { ConnectionPlatform } from "@/lib/promote/connections/vocabulary";

export type PlatformAvailability = Record<ConnectionPlatform, { available: boolean; mode: TransportMode | null }>;

type CallResult<T> = { ok: true; data: T } | { ok: false; message: string; code?: string };

async function call<T>(path: string, init: RequestInit = {}): Promise<CallResult<T>> {
  try {
    const res = await fetch(path, {
      ...init,
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as
      | { ok?: boolean; data?: T; error?: { message?: string; code?: string } }
      | null;
    if (json?.ok) return { ok: true, data: json.data as T };
    return { ok: false, message: json?.error?.message ?? "That did not go through. Try again.", code: json?.error?.code };
  } catch {
    return { ok: false, message: "Could not reach the server. Nothing was saved. Try again." };
  }
}

type ShareView = { text: string | null; at: string | null; dryRun: boolean; replayed: boolean };

export default function PromoteConnectionsPanel({
  campaignId,
  initial,
  availability,
}: {
  campaignId: string;
  initial: ConnectionsBoard;
  availability: PlatformAvailability;
}) {
  const [board, setBoard] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [shared, setShared] = useState<Record<string, ShareView>>({});
  const inFlight = useRef<Record<string, string>>({});

  const platforms = board.platforms;
  const firstAvailable = platforms.find((p) => availability[p.platform]?.available)?.platform ?? platforms[0]?.platform;
  const [platform, setPlatform] = useState<ConnectionPlatform | undefined>(firstAvailable);
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState("");
  const [credential, setCredential] = useState("");

  const copyOf = (p: ConnectionPlatform | undefined): PlatformCopy | undefined => platforms.find((x) => x.platform === p);
  const selected = copyOf(platform);
  const selectedAvailable = platform ? availability[platform]?.available === true : false;
  const dryRun = Object.values(availability).some((a) => a.mode === "dry-run");

  async function refresh(): Promise<void> {
    const result = await call<{ board: ConnectionsBoard }>(`/api/promote/connections?campaignId=${encodeURIComponent(campaignId)}`);
    if (result.ok) setBoard(result.data.board);
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    if (!platform || busy) return;
    setError(null);
    setBusy("connect");
    try {
      const result = await call<{ connection: Connection }>(`/api/promote/connections`, {
        method: "POST",
        body: JSON.stringify({ platform, label: label.trim(), target: target.trim(), credential: credential.trim() }),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setCredential("");
      setLabel("");
      setTarget("");
      await refresh();
      setAnnouncement(`${result.data.connection.label} connected.`);
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(c: Connection) {
    if (busy) return;
    setError(null);
    setBusy(c.id);
    try {
      const result = await call(`/api/promote/connections/${encodeURIComponent(c.id)}`, { method: "DELETE" });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await refresh();
      setAnnouncement(`${c.label} disconnected. Its token was deleted.`);
    } finally {
      setBusy(null);
    }
  }

  async function share(c: Connection) {
    if (inFlight.current[c.id]) return;
    const key = crypto.randomUUID();
    inFlight.current[c.id] = key;
    setError(null);
    setBusy(c.id);
    try {
      const result = await call<{
        share: { finishedAt: string | null; status: string };
        text: string | null;
        dryRun: boolean;
        replayed: boolean;
      }>(`/api/promote/connections/${encodeURIComponent(c.id)}/share`, {
        method: "POST",
        body: JSON.stringify({ campaignId, idempotencyKey: key }),
      });
      if (!result.ok) {
        setError(result.message);
        await refresh();
        return;
      }
      setShared((cur) => ({
        ...cur,
        [c.id]: { text: result.data.text, at: result.data.share.finishedAt, dryRun: result.data.dryRun, replayed: result.data.replayed },
      }));
      await refresh();
      setAnnouncement(result.data.replayed ? "That share was already on its way." : `Shared to ${c.label}.`);
    } finally {
      delete inFlight.current[c.id];
      setBusy(null);
    }
  }

  return (
    /*
     * 9 Oct: a brand panel (SectionPanel's classes by hand, ids and test
     * hooks kept); the faded header strip is gone and each part is a white
     * card on the tint.
     */
    <section
      className="section-panel section-panel-brand mt-6"
      aria-labelledby="promote-connections-title"
      data-testid="promote-connections"
      data-dry-run={dryRun ? "true" : "false"}
      data-section-tone="brand"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="section-panel-icon" aria-hidden>
          <Share2 className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className="eyebrow">Only you see this</p>
          <h2 id="promote-connections-title" className="section-panel-title mt-0.5">Share to your own channels</h2>
          <p className="mt-1 max-w-2xl text-sm text-foreground">
            Connect a channel you run, then share this pool there in one step. Its key is stored encrypted and never
            shown again, to you or anyone else. Disconnecting deletes it.
          </p>
        </div>
      </div>
      {dryRun && (
        <p className="mt-3 rounded-xl border border-l-4 border-primary/25 border-l-primary bg-card p-3 text-sm font-semibold" data-testid="promote-connections-dry-run">
          Practice mode: nothing is actually posted.
        </p>
      )}

      <div aria-live="polite" role="status" className="sr-only">{announcement}</div>
      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-destructive/30 bg-card p-3 text-sm font-semibold text-destructive" data-testid="promote-connections-error">
          {error}
        </p>
      )}

      <div className="card mt-5 p-5">
        <h3 className="text-base font-bold">Connected</h3>
        {board.connections.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground" data-testid="promote-connections-empty">
            Nothing connected yet.
          </p>
        ) : (
          <ul className="mt-3 space-y-3" data-testid="promote-connections-list">
            {board.connections.map((c) => {
              const copy = copyOf(c.platform);
              const last = shared[c.id];
              return (
                <li
                  key={c.id}
                  className="min-w-0 rounded-xl border border-border bg-card p-4"
                  data-testid="promote-connection"
                  data-id={c.id}
                  data-status={c.status}
                  data-target={c.target}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="font-bold leading-snug [overflow-wrap:anywhere]">{c.label}</h4>
                      {/* Spaced items, not a "·" run (9 Oct capture review). */}
                      <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        <span>{copy?.label ?? c.platform}</span>
                        <span className="min-w-0">{c.target}</span>
                        {c.accountName ? <span>Posts as @{c.accountName}</span> : null}
                      </p>
                    </div>
                    <span className={c.status === "active" ? "chip-success shrink-0" : "chip-urgent shrink-0"}>
                      {c.status === "active" ? "Connected" : "Needs reconnecting"}
                    </span>
                  </div>
                  {c.status !== "active" && (
                    <p className="mt-2 text-sm" data-testid="promote-connection-needs-reconnect">
                      The platform stopped accepting this token, so it was deleted. Disconnect, then connect again with a new one.
                    </p>
                  )}
                  {c.sharedHereAt && (
                    <p className="mt-2 text-xs text-muted-foreground" data-testid="promote-connection-shared-here">
                      This pool was shared here <SessionTime utc={c.sharedHereAt} />
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="btn-primary btn-sm max-w-full"
                      onClick={() => void share(c)}
                      disabled={busy === c.id || c.status !== "active"}
                      data-testid="promote-connection-share"
                    >
                      <span className="truncate">Share this pool to {c.label}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={() => void disconnect(c)}
                      disabled={busy === c.id}
                      aria-label={`Disconnect ${c.label} and delete its token`}
                      data-testid="promote-connection-disconnect"
                    >
                      Disconnect
                    </button>
                  </div>
                  {last?.text && (
                    <details className="mt-3 rounded-lg border border-primary/25 bg-accent px-3 py-2 text-sm text-foreground" open>
                      <summary className="cursor-pointer font-semibold" data-testid="promote-connection-result">
                        {last.dryRun ? "Dry run: this is what would have been posted" : "Posted"}
                        {last.at ? <span className="ml-3 font-normal"><SessionTime utc={last.at} /></span> : null}
                      </summary>
                      <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="promote-connection-posted-text">
                        {last.text}
                      </p>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-xs text-muted-foreground" data-testid="promote-connections-quota">
          {board.sharesLastHour} of {board.limits.sharesPerOwnerPerHour} posts used in the last hour. Each channel takes at most{" "}
          {board.limits.sharesPerConnectionPerHour} an hour.
        </p>
      </div>

      <div className="card mt-5 p-5">
        <h3 className="text-base font-bold">Connect a channel</h3>
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => void connect(e)} noValidate data-testid="promote-connect-form">
          <div className="min-w-0 sm:col-span-2">
            <label className="label" htmlFor="promote-connect-platform">Platform</label>
            {/* A bottom sheet on a phone, the native select from 640px up (SheetSelect). */}
            <SheetSelect
              id="promote-connect-platform"
              label="Platform"
              value={platform ?? ""}
              onValueChange={(next) => setPlatform(next as ConnectionPlatform)}
              describedBy="promote-connect-platform-note"
              groups={[{ options: platforms.map((p) => ({
                value: p.platform,
                label: `${p.label}${availability[p.platform]?.available ? "" : " (not available yet)"}`,
              })) }]}
            />
            <p id="promote-connect-platform-note" className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]" data-testid="promote-connect-platform-note">
              {selected?.description}
            </p>
          </div>

          {selectedAvailable ? (
            <>
              <div className="min-w-0">
                <label className="label" htmlFor="promote-connect-label">Name</label>
                <input
                  id="promote-connect-label"
                  className="input"
                  value={label}
                  maxLength={120}
                  onChange={(e) => setLabel(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="min-w-0">
                <label className="label" htmlFor="promote-connect-target">{selected?.targetLabel}</label>
                <input
                  id="promote-connect-target"
                  className="input"
                  value={target}
                  maxLength={200}
                  onChange={(e) => setTarget(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div className="min-w-0 sm:col-span-2">
                <label className="label" htmlFor="promote-connect-credential">{selected?.credentialLabel}</label>
                <input
                  id="promote-connect-credential"
                  className="input"
                  type="password"
                  value={credential}
                  maxLength={4096}
                  onChange={(e) => setCredential(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="promote-connect-credential-note"
                />
                <p id="promote-connect-credential-note" className="mt-1 text-xs text-muted-foreground">
                  Sent once, stored encrypted, never shown again.
                </p>
              </div>
              {selected?.helpText ? (
                <details className="min-w-0 rounded-lg border border-primary/25 bg-accent px-3 py-2 text-sm text-foreground sm:col-span-2">
                  <summary className="cursor-pointer font-semibold">How to set this up</summary>
                  <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="promote-connect-help">{selected.helpText}</p>
                </details>
              ) : null}
              <div className="sm:col-span-2">
                <button type="submit" className="btn-secondary btn-sm" disabled={busy === "connect"} data-testid="promote-connect-submit">
                  Connect
                </button>
              </div>
            </>
          ) : (
            <p className="sm:col-span-2 text-sm font-semibold" data-testid="promote-connect-unavailable">
              Not available yet. Nothing can be connected for this platform.
            </p>
          )}
        </form>
      </div>
    </section>
  );
}
