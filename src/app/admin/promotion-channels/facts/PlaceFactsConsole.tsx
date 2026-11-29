"use client";
/**
 * 246 — one form per approved place for what staff have checked about it.
 *
 * Renders from its props, so `router.refresh()` after a save shows exactly
 * what Postgres now holds. The topics are 235's concepts (data); this file
 * holds no word list.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { hostnameOf } from "@/lib/promote/urls";
import { KIND_LABELS, languagesText } from "@/lib/promote/vocabulary";
import { INSIGHT_LIMITS } from "@/lib/promote/insights/vocabulary";
import type { PlaceFactsRow, TopicOption } from "@/lib/promote/insights/types";

type LinksChoice = "allowed" | "forbidden" | "unknown";

type Draft = {
  links: LinksChoice;
  members: string;
  lastActivity: string;
  lastVerified: string;
  note: string;
  topics: string[];
  reason: string;
};

const IST = "Asia/Kolkata";

/** An instant as the YYYY-MM-DD a date input holds, read in India time. */
function dateValue(iso: string | null): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? "" : new Date(ms).toLocaleDateString("en-CA", { timeZone: IST });
}

/** The start of that day in India time, as an instant. */
function instantOf(date: string): string | null {
  return date ? new Date(`${date}T00:00:00+05:30`).toISOString() : null;
}

const todayValue = (): string => new Date().toLocaleDateString("en-CA", { timeZone: IST });

function draftOf(p: PlaceFactsRow): Draft {
  return {
    links: p.linksAllowed === true ? "allowed" : p.linksAllowed === false ? "forbidden" : "unknown",
    members: p.memberCount === null ? "" : String(p.memberCount),
    lastActivity: dateValue(p.lastActivityAt),
    lastVerified: dateValue(p.lastVerifiedAt),
    note: p.activityNote ?? "",
    topics: [...p.topics],
    reason: "",
  };
}

const KIND_ORDER = ["exam", "subject", "skill", "topic", "stage"];
const KIND_HEADINGS: Record<string, string> = {
  exam: "Exams",
  subject: "Subjects",
  skill: "Skills",
  topic: "Topics",
  stage: "Stages of preparation",
};

async function save(channelId: string, draft: Draft): Promise<{ error: string | null; unchanged: boolean }> {
  try {
    const res = await fetch(`/api/promote/admin/place-facts/${channelId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        linksAllowed: draft.links === "allowed" ? true : draft.links === "forbidden" ? false : null,
        memberCount: draft.members.trim() === "" ? null : Number(draft.members),
        lastActivityAt: instantOf(draft.lastActivity),
        lastVerifiedAt: instantOf(draft.lastVerified),
        activityNote: draft.note.trim() || null,
        topics: draft.topics,
        reason: draft.reason,
      }),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as
      | { ok?: boolean; data?: { unchanged?: boolean }; error?: { message?: string } }
      | null;
    if (json?.ok) return { error: null, unchanged: json.data?.unchanged === true };
    return { error: json?.error?.message ?? "That did not go through.", unchanged: false };
  } catch {
    return { error: "Could not reach the server. Nothing was saved.", unchanged: false };
  }
}

function PlaceForm({
  place,
  concepts,
  trackLabels,
}: {
  place: PlaceFactsRow;
  concepts: TopicOption[];
  trackLabels: string;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft>(() => draftOf(place));
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const id = `pf-${place.id}`;
  const labelOf = useMemo(() => new Map(concepts.map((c) => [c.key, c.label])), [concepts]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const toggleTopic = (key: string) =>
    setDraft((d) => ({
      ...d,
      topics: d.topics.includes(key) ? d.topics.filter((t) => t !== key) : [...d.topics, key].sort(),
    }));

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return concepts.filter((c) => !q || c.label.toLowerCase().includes(q) || c.key.includes(q));
  }, [concepts, filter]);

  const members = draft.members.trim();
  const membersBad = members !== "" && !/^\d{1,10}$/.test(members);
  const reasonBad = draft.reason.trim().length < INSIGHT_LIMITS.reasonMin;
  const tooMany = draft.topics.length > INSIGHT_LIMITS.maxTopics;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (membersBad || reasonBad || tooMany) {
      setMessage({
        tone: "error",
        text: membersBad
          ? "A member count is a whole number, or leave it empty."
          : tooMany
            ? `A place has at most ${INSIGHT_LIMITS.maxTopics} topics.`
            : "Say why these facts changed. It is recorded in the audit log.",
      });
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await save(place.id, draft);
    setBusy(false);
    if (result.error) {
      setMessage({ tone: "error", text: result.error });
      return;
    }
    setMessage({ tone: "ok", text: result.unchanged ? "Nothing changed, so nothing was recorded." : "Saved and recorded in the audit log." });
    setDraft((d) => ({ ...d, reason: "" }));
    router.refresh();
  }

  return (
    <li className="card p-5" data-testid="place-facts" data-channel={place.id}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="break-words text-lg font-bold">{place.name}</h2>
          <p className="text-sm text-muted-foreground">
            {KIND_LABELS[place.kind]} · {hostnameOf(place.url)} · {trackLabels} · {languagesText(place.languages)}
          </p>
        </div>
        {!place.isActive && <span className="chip">Switched off</span>}
      </div>
      {place.postingNotes && (
        <p className="mt-2 rounded-xl bg-muted/40 p-3 text-sm"><span className="font-semibold">Posting notes:</span> {place.postingNotes}</p>
      )}

      <form className="mt-4 grid gap-4 lg:grid-cols-2" onSubmit={submit} aria-label={`Facts about ${place.name}`}>
        <fieldset className="min-w-0">
          <legend className="label">Do its rules allow links?</legend>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-2">
            {(
              [
                ["allowed", "Allowed"],
                ["forbidden", "Not allowed"],
                ["unknown", "Not checked"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="flex min-h-[2.75rem] items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`${id}-links`}
                  value={value}
                  className="h-4 w-4"
                  checked={draft.links === value}
                  onChange={() => set("links", value)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="min-w-0">
          <label className="label" htmlFor={`${id}-members`}>Members</label>
          <input
            id={`${id}-members`}
            className="input"
            inputMode="numeric"
            value={draft.members}
            onChange={(e) => set("members", e.target.value)}
            aria-invalid={membersBad}
            aria-describedby={`${id}-members-note`}
          />
          <p id={`${id}-members-note`} className="mt-1 text-xs text-muted-foreground">As shown on the place. Leave empty if you have not checked.</p>
        </div>

        <div className="min-w-0">
          <label className="label" htmlFor={`${id}-activity`}>Last activity seen</label>
          <input id={`${id}-activity`} type="date" className="input" max={todayValue()} value={draft.lastActivity} onChange={(e) => set("lastActivity", e.target.value)} />
        </div>

        <div className="min-w-0">
          <label className="label" htmlFor={`${id}-verified`}>Last checked by staff</label>
          <div className="flex flex-wrap gap-2">
            <input id={`${id}-verified`} type="date" className="input min-w-0 flex-1" max={todayValue()} value={draft.lastVerified} onChange={(e) => set("lastVerified", e.target.value)} />
            <button type="button" className="btn-secondary btn-sm" onClick={() => set("lastVerified", todayValue())}>Today</button>
          </div>
        </div>

        <div className="min-w-0 lg:col-span-2">
          <label className="label" htmlFor={`${id}-note`}>Note for organisers</label>
          <textarea
            id={`${id}-note`}
            className="input min-h-[4.5rem]"
            maxLength={INSIGHT_LIMITS.noteMax}
            value={draft.note}
            onChange={(e) => set("note", e.target.value)}
          />
          <p className="mt-1 text-xs text-muted-foreground">{draft.note.length} of {INSIGHT_LIMITS.noteMax} characters. Shown under the place&apos;s score.</p>
        </div>

        <fieldset className="min-w-0 lg:col-span-2">
          <legend className="label">What it is about ({draft.topics.length} of at most {INSIGHT_LIMITS.maxTopics})</legend>
          {draft.topics.length > 0 && (
            <ul className="mt-1 flex flex-wrap gap-2" aria-label="Chosen topics">
              {draft.topics.map((key) => (
                <li key={key}>
                  <button type="button" className="chip-brand" onClick={() => toggleTopic(key)} aria-label={`Remove ${labelOf.get(key) ?? key}`}>
                    {labelOf.get(key) ?? key} ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <label className="sr-only" htmlFor={`${id}-filter`}>Find a topic</label>
          <input
            id={`${id}-filter`}
            className="input mt-2"
            placeholder="Find a topic"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="mt-2 max-h-64 space-y-3 overflow-y-auto rounded-xl border border-border p-3">
            {KIND_ORDER.map((kind) => {
              const options = visible.filter((c) => c.kind === kind);
              if (options.length === 0) return null;
              return (
                <div key={kind}>
                  <p className="text-xs font-semibold text-muted-foreground">{KIND_HEADINGS[kind] ?? kind}</p>
                  <div className="mt-1 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
                    {options.map((c) => (
                      <label key={c.key} className="flex min-h-[2.75rem] items-center gap-2 text-sm">
                        <input type="checkbox" className="h-4 w-4" checked={draft.topics.includes(c.key)} onChange={() => toggleTopic(c.key)} />
                        {c.label}
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
            {visible.length === 0 && <p className="text-sm text-muted-foreground">No topic matches that.</p>}
          </div>
        </fieldset>

        <div className="min-w-0 lg:col-span-2">
          <label className="label" htmlFor={`${id}-reason`}>Why are you changing this?</label>
          <input
            id={`${id}-reason`}
            className="input"
            maxLength={INSIGHT_LIMITS.reasonMax}
            value={draft.reason}
            onChange={(e) => set("reason", e.target.value)}
            aria-describedby={`${id}-reason-note`}
          />
          <p id={`${id}-reason-note`} className="mt-1 text-xs text-muted-foreground">Required. Recorded in the audit log with what changed.</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
          <button type="submit" className="btn-primary" disabled={busy} data-testid="place-facts-save">
            {busy ? "Saving…" : "Save facts"}
          </button>
          <p role="status" aria-live="polite" className={`text-sm font-semibold ${message?.tone === "error" ? "text-destructive" : ""}`}>
            {message?.text ?? ""}
          </p>
        </div>
      </form>
    </li>
  );
}

export default function PlaceFactsConsole({
  places,
  concepts,
  verticals,
}: {
  places: PlaceFactsRow[];
  concepts: TopicOption[];
  verticals: { key: string; label: string }[];
}) {
  const trackName = (key: string) => verticals.find((v) => v.key === key)?.label ?? key;
  if (places.length === 0) {
    return <p className="card p-5 text-sm text-muted-foreground">No approved places yet. Approve or add one in Promotion channels first.</p>;
  }
  return (
    <ul className="space-y-4">
      {places.map((p) => (
        <PlaceForm key={p.id} place={p} concepts={concepts} trackLabels={p.verticalTags.map(trackName).join(", ")} />
      ))}
    </ul>
  );
}
