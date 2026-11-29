"use client";
/**
 * 228 — the staff console for the Promote catalog: the review queue, the
 * list, and one form for creating and editing a place.
 *
 * Renders from its props, not from a private copy, so `router.refresh()`
 * after a change re-runs the server page with the same filters and this
 * shows exactly what Postgres now holds. Every change is audited there.
 */
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { AdminChannel } from "@/lib/promote/types";
import { hostnameOf } from "@/lib/promote/urls";
import { PLACEHOLDERS } from "@/lib/promote/templates";
import {
  JOIN_MODES,
  JOIN_MODE_LABELS,
  KIND_LABELS,
  PROMOTE_LANGUAGES,
  PROMOTE_LIMITS,
  PROMOTION_KINDS,
  languagesText,
  promoteLanguageLabel,
  type JoinMode,
  type PromotionKind,
} from "@/lib/promote/vocabulary";

type VerticalOption = { key: string; label: string; enabled: boolean };

type Draft = {
  name: string;
  kind: PromotionKind;
  url: string;
  verticalTags: string[];
  languages: string[];
  joinMode: JoinMode;
  joinInstructions: string;
  postingNotes: string;
  templates: { code: string; text: string }[];
  isActive: boolean;
  sortWeight: number;
  reason: string;
};

const BLANK: Draft = {
  name: "",
  kind: "telegram",
  url: "",
  verticalTags: [],
  languages: [],
  joinMode: "open",
  joinInstructions: "",
  postingNotes: "",
  templates: [{ code: "en", text: "{{title}}\n\n{{price}} per person. Details and how to join: {{url}}" }],
  isActive: true,
  sortWeight: 100,
  reason: "",
};

function draftFrom(c: AdminChannel): Draft {
  return {
    name: c.name,
    kind: c.kind,
    url: c.url,
    verticalTags: [...c.verticalTags],
    languages: [...c.languages],
    joinMode: c.joinMode,
    joinInstructions: c.joinInstructions ?? "",
    postingNotes: c.postingNotes ?? "",
    templates: Object.entries(c.postTemplates).map(([code, text]) => ({ code, text })),
    isActive: c.isActive,
    sortWeight: c.sortWeight,
    reason: "",
  };
}

async function send(path: string, method: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
    if (json?.ok) return null;
    return json?.error?.message ?? "That did not go through.";
  } catch {
    return "Could not reach the server. Nothing was saved.";
  }
}

const STATE_CHIP: Record<AdminChannel["state"], { label: string; className: string }> = {
  pending: { label: "Waiting for review", className: "chip-urgent" },
  approved: { label: "Approved", className: "chip-success" },
  rejected: { label: "Rejected", className: "chip" },
};

function ChannelForm({
  idPrefix,
  initial,
  verticals,
  submitLabel,
  onCancel,
  onSubmit,
}: {
  idPrefix: string;
  initial: Draft;
  verticals: VerticalOption[];
  submitLabel: string;
  onCancel: () => void;
  onSubmit: (draft: Draft) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [nextLanguage, setNextLanguage] = useState("");

  const unusedLanguages = PROMOTE_LANGUAGES.filter((l) => !draft.templates.some((t) => t.code === l.code));
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (draft.verticalTags.length === 0) {
      setError("Tag at least one track.");
      return;
    }
    setBusy(true);
    const failure = await onSubmit(draft);
    setBusy(false);
    if (failure) setError(failure);
  }

  return (
    <form className="card space-y-4 p-5" onSubmit={(e) => void submit(e)} noValidate data-testid="promote-admin-form">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`${idPrefix}-name`}>Name</label>
          <input id={`${idPrefix}-name`} className="input" value={draft.name} maxLength={PROMOTE_LIMITS.nameMax}
            onChange={(e) => set("name", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${idPrefix}-url`}>Address (https only)</label>
          <input id={`${idPrefix}-url`} className="input" type="url" inputMode="url" value={draft.url}
            maxLength={PROMOTE_LIMITS.urlMax} onChange={(e) => set("url", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${idPrefix}-kind`}>Kind</label>
          <select id={`${idPrefix}-kind`} className="input" value={draft.kind}
            onChange={(e) => set("kind", e.target.value as PromotionKind)}>
            {PROMOTION_KINDS.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`${idPrefix}-join`}>How people join</label>
          <select id={`${idPrefix}-join`} className="input" value={draft.joinMode}
            onChange={(e) => set("joinMode", e.target.value as JoinMode)}>
            {JOIN_MODES.map((m) => <option key={m} value={m}>{JOIN_MODE_LABELS[m]}</option>)}
          </select>
        </div>
      </div>

      <fieldset>
        <legend className="label">Tracks (at least one)</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {verticals.map((v) => (
            <label key={v.key} className="flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm">
              <input type="checkbox" checked={draft.verticalTags.includes(v.key)}
                onChange={() => set("verticalTags", toggle(draft.verticalTags, v.key))} />
              {v.label}{v.enabled ? "" : " (not live)"}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="label">Languages (none ticked means any language)</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {PROMOTE_LANGUAGES.map((l) => (
            <label key={l.code} className="flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm">
              <input type="checkbox" checked={draft.languages.includes(l.code)}
                onChange={() => set("languages", toggle(draft.languages, l.code))} />
              {l.label}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`${idPrefix}-instructions`}>How to join (shown to organisers)</label>
          <textarea id={`${idPrefix}-instructions`} className="input min-h-[4.5rem]" value={draft.joinInstructions}
            maxLength={PROMOTE_LIMITS.notesMax} onChange={(e) => set("joinInstructions", e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`${idPrefix}-notes`}>Their rules on posting</label>
          <textarea id={`${idPrefix}-notes`} className="input min-h-[4.5rem]" value={draft.postingNotes}
            maxLength={PROMOTE_LIMITS.notesMax} onChange={(e) => set("postingNotes", e.target.value)} />
        </div>
      </div>

      <fieldset className="space-y-3">
        <legend className="label">
          Post versions. Use {PLACEHOLDERS.map((p) => `{{${p}}}`).join(", ")}; every version needs {"{{url}}"}.
          An organiser copies the version in their pool&apos;s language, else English.
        </legend>
        {draft.templates.map((t, index) => (
          <div key={t.code} className="rounded-xl border border-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-semibold" htmlFor={`${idPrefix}-template-${t.code}`}>
                {promoteLanguageLabel(t.code)}
              </label>
              <button type="button" className="btn-ghost btn-sm"
                onClick={() => set("templates", draft.templates.filter((_, i) => i !== index))}>
                Remove {promoteLanguageLabel(t.code)} version
              </button>
            </div>
            <textarea id={`${idPrefix}-template-${t.code}`} className="input mt-2 min-h-[5rem]" value={t.text}
              maxLength={PROMOTE_LIMITS.templateMax}
              onChange={(e) => set("templates", draft.templates.map((x, i) => (i === index ? { ...x, text: e.target.value } : x)))} />
          </div>
        ))}
        {unusedLanguages.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="label" htmlFor={`${idPrefix}-add-version`}>Add a version in</label>
              <select id={`${idPrefix}-add-version`} className="input" value={nextLanguage}
                onChange={(e) => setNextLanguage(e.target.value)}>
                <option value="">Choose a language</option>
                {unusedLanguages.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
              </select>
            </div>
            <button type="button" className="btn-ghost btn-sm" disabled={!nextLanguage}
              onClick={() => {
                if (!nextLanguage) return;
                set("templates", [...draft.templates, { code: nextLanguage, text: "{{title}} {{url}}" }]);
                setNextLanguage("");
              }}>
              Add version
            </button>
          </div>
        )}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor={`${idPrefix}-weight`}>Order weight (higher shows first)</label>
          <input id={`${idPrefix}-weight`} className="input" type="number" min={0} max={PROMOTE_LIMITS.sortWeightMax}
            value={draft.sortWeight} onChange={(e) => set("sortWeight", Number(e.target.value))} />
        </div>
        <label className="flex items-center gap-2 text-sm sm:mt-6">
          <input type="checkbox" checked={draft.isActive} onChange={(e) => set("isActive", e.target.checked)} />
          Listed (organisers can see it)
        </label>
        <div>
          <label className="label" htmlFor={`${idPrefix}-reason`}>Reason (recorded in the audit log)</label>
          <input id={`${idPrefix}-reason`} className="input" value={draft.reason} maxLength={PROMOTE_LIMITS.reasonMax}
            onChange={(e) => set("reason", e.target.value)} />
        </div>
      </div>

      {error && <p role="alert" className="text-sm font-semibold text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="btn-primary btn-sm" disabled={busy}>{submitLabel}</button>
        <button type="button" className="btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function payload(draft: Draft) {
  return {
    name: draft.name,
    kind: draft.kind,
    url: draft.url,
    verticalTags: draft.verticalTags,
    languages: draft.languages,
    joinMode: draft.joinMode,
    joinInstructions: draft.joinInstructions,
    postingNotes: draft.postingNotes,
    postTemplates: Object.fromEntries(draft.templates.map((t) => [t.code, t.text])),
    isActive: draft.isActive,
    sortWeight: draft.sortWeight,
    reason: draft.reason,
  };
}

export default function PromotionChannelsConsole({
  channels,
  pendingCount,
  verticals,
}: {
  channels: AdminChannel[];
  pendingCount: number;
  verticals: VerticalOption[];
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const labelOf = useMemo(() => new Map(verticals.map((v) => [v.key, v.label])), [verticals]);
  const pending = channels.filter((c) => c.state === "pending");
  const others = channels.filter((c) => c.state !== "pending");

  async function act(id: string, work: () => Promise<string | null>) {
    setBusy(id);
    setError(null);
    const failure = await work();
    setBusy(null);
    if (failure) setError(failure);
    else router.refresh();
    return failure;
  }

  const reasonOf = (id: string) => (reasons[id] ?? "").trim();

  function row(c: AdminChannel) {
    const reasonId = `pc-reason-${c.id}`;
    return (
      <li key={c.id} className="card p-5" data-testid="promote-admin-channel" data-id={c.id} data-state={c.state}
        data-active={c.isActive ? "true" : "false"}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="font-bold leading-snug [overflow-wrap:anywhere]">{c.name}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {KIND_LABELS[c.kind]} · {JOIN_MODE_LABELS[c.joinMode]} ·{" "}
              <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="underline">
                {hostnameOf(c.url)}
              </a>
            </p>
            <p className="text-xs text-muted-foreground">
              {c.verticalTags.map((t) => labelOf.get(t) ?? t).join(", ")} · {languagesText(c.languages)}
              {" · "}weight {c.sortWeight}
            </p>
          </div>
          <div className="flex flex-wrap gap-1">
            <span className={STATE_CHIP[c.state].className}>{STATE_CHIP[c.state].label}</span>
            {!c.isActive && <span className="chip">Switched off</span>}
          </div>
        </div>

        {c.origin === "suggestion" && (
          <p className="mt-2 text-sm">
            Suggested by {c.createdByName ?? "an organiser"}
            {c.createdByUsername ? ` (@${c.createdByUsername})` : ""}
            {c.suggestionNote ? `: “${c.suggestionNote}”` : "."}
          </p>
        )}
        {c.rejectedReason && <p className="mt-1 text-sm text-muted-foreground">Rejected: {c.rejectedReason}</p>}
        <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{c.url}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {Object.keys(c.postTemplates).length === 0
            ? "No post versions yet — organisers get a plain default."
            : `Post versions: ${Object.keys(c.postTemplates).map(promoteLanguageLabel).join(", ")}`}
        </p>

        {editing === c.id ? (
          <div className="mt-4">
            <ChannelForm
              idPrefix={`pc-edit-${c.id}`}
              initial={draftFrom(c)}
              verticals={verticals}
              submitLabel="Save changes"
              onCancel={() => setEditing(null)}
              onSubmit={async (draft) => {
                const failure = await act(c.id, () => send(`/api/promote/admin/channels/${c.id}`, "PATCH", payload(draft)));
                if (!failure) setEditing(null);
                return failure;
              }}
            />
          </div>
        ) : (
          <div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div>
              <label className="label" htmlFor={reasonId}>
                {c.state === "pending" ? "Reason (required to reject)" : "Reason (required to switch on or off)"}
              </label>
              <input id={reasonId} className="input" maxLength={PROMOTE_LIMITS.reasonMax} value={reasons[c.id] ?? ""}
                onChange={(e) => setReasons((r) => ({ ...r, [c.id]: e.target.value }))} />
            </div>
            <div className="flex flex-wrap gap-2">
              {c.state !== "approved" && (
                <button type="button" className="btn-primary btn-sm" disabled={busy === c.id}
                  onClick={() => void act(c.id, () => send(`/api/promote/admin/channels/${c.id}/review`, "POST",
                    { decision: "approve", reason: reasonOf(c.id) || null }))}>
                  Approve
                </button>
              )}
              {c.state !== "rejected" && (
                <button type="button" className="btn-secondary btn-sm"
                  disabled={busy === c.id || reasonOf(c.id).length < PROMOTE_LIMITS.reasonMin}
                  onClick={() => void act(c.id, () => send(`/api/promote/admin/channels/${c.id}/review`, "POST",
                    { decision: "reject", reason: reasonOf(c.id) }))}>
                  Reject
                </button>
              )}
              <button type="button" className="btn-ghost btn-sm"
                disabled={busy === c.id || reasonOf(c.id).length < PROMOTE_LIMITS.reasonMin}
                onClick={() => void act(c.id, () => send(`/api/promote/admin/channels/${c.id}/active`, "POST",
                  { active: !c.isActive, reason: reasonOf(c.id) }))}>
                {c.isActive ? "Switch off" : "Switch on"}
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setEditing(c.id)}>Edit</button>
            </div>
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" data-testid="promote-admin-pending">
          {pendingCount === 0 ? "No suggestions waiting." : `${pendingCount} ${pendingCount === 1 ? "suggestion" : "suggestions"} waiting for review.`}
        </p>
        {!creating && (
          <button type="button" className="btn-primary btn-sm" onClick={() => setCreating(true)} data-testid="promote-admin-add">
            Add a place
          </button>
        )}
      </div>

      {creating && (
        <ChannelForm
          idPrefix="pc-new"
          initial={BLANK}
          verticals={verticals}
          submitLabel="Add and list it"
          onCancel={() => setCreating(false)}
          onSubmit={async (draft) => {
            const failure = await act("new", () => send("/api/promote/admin/channels", "POST", payload(draft)));
            if (!failure) setCreating(false);
            return failure;
          }}
        />
      )}

      {pending.length > 0 && (
        <section aria-labelledby="pc-pending-title">
          <h2 id="pc-pending-title" className="text-lg font-bold">Waiting for review</h2>
          <ul className="mt-3 space-y-4">{pending.map(row)}</ul>
        </section>
      )}

      <section aria-labelledby="pc-all-title">
        <h2 id="pc-all-title" className="text-lg font-bold">Places</h2>
        {others.length === 0 ? (
          <p className="mt-2 rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">
            Nothing matches these filters. Add a place, or clear the filters.
          </p>
        ) : (
          <ul className="mt-3 space-y-4">{others.map(row)}</ul>
        )}
      </section>
    </div>
  );
}
