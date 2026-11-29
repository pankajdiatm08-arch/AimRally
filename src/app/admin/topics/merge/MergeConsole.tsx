"use client";
/**
 * I2 — pick a source and a target, preview what moves, merge.
 *
 * Two independent typeaheads rather than reusing <TopicPicker>: that
 * component is a multi-select chip list with a "create new" affordance,
 * and this screen needs the opposite — pick exactly ONE existing topic per
 * side, never create one. Same debounced-search shape, different job.
 */
import { useEffect, useRef, useState } from "react";

type Suggestion = { slug: string; label: string; usageCount: number };
type Preview = {
  slug: string; label: string; status: string;
  sessions: number; followers: number; interests: number;
};
type MergeResult = {
  followersNow: number; sessionsMoved: number; followersMoved: number; interestsMoved: number;
};

export default function MergeConsole() {
  const [source, setSource] = useState<Suggestion | null>(null);
  const [target, setTarget] = useState<Suggestion | null>(null);
  const [preview, setPreview] = useState<{ source: Preview; target: Preview } | null>(null);
  const [previewErr, setPreviewErr] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<MergeResult | null>(null);

  const samePick = Boolean(source && target && source.slug === target.slug);

  useEffect(() => {
    setPreview(null);
    setPreviewErr("");
    if (!source || !target || samePick) return;

    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/admin/topics/merge?source=${encodeURIComponent(source.slug)}&target=${encodeURIComponent(target.slug)}`
        );
        const json = await res.json();
        if (cancelled) return;
        if (json.ok) setPreview(json.data);
        else setPreviewErr(json.error?.message ?? "Could not load a preview.");
      } catch {
        if (!cancelled) setPreviewErr("Could not reach the server.");
      }
    })();
    return () => { cancelled = true; };
  }, [source, target, samePick]);

  async function commit() {
    if (!source || !target) return;
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/admin/topics/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source: source.slug, target: target.slug, reason: reason.trim() }),
      });
      const json = await res.json();
      if (json.ok) setResult(json.data);
      else setErr(json.error?.message ?? "Could not merge those topics.");
    } catch {
      setErr("Could not reach the server. Nothing was merged.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setSource(null);
    setTarget(null);
    setPreview(null);
    setPreviewErr("");
    setReason("");
    setErr("");
    setResult(null);
  }

  if (result && source && target) {
    return (
      <div className="mx-auto max-w-2xl py-6">
        <p className="eyebrow">Admin · safety</p>
        <h1 className="mt-2 text-2xl font-bold">Merge topics</h1>

        <div className="card mt-6 border border-success/30 bg-success/10 p-6">
          <p className="font-bold text-success">
            &ldquo;{source.label}&rdquo; now redirects to &ldquo;{target.label}&rdquo;.
          </p>
          <ul className="mt-3 space-y-1 text-sm text-success">
            <li>{result.sessionsMoved} {result.sessionsMoved === 1 ? "class" : "classes"} moved</li>
            <li>{result.followersMoved} {result.followersMoved === 1 ? "follower" : "followers"} moved</li>
            <li>
              {result.followersNow} {result.followersNow === 1 ? "follower" : "followers"} now on
              &nbsp;&ldquo;{target.label}&rdquo;
            </li>
          </ul>
        </div>

        <button type="button" className="btn-ghost mt-5" onClick={reset}>
          Merge another pair
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl py-6">
      <p className="eyebrow">Admin · safety</p>
      <h1 className="mt-2 text-2xl font-bold">Merge topics</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        The source folds into the target: its classes, followers and learner
        interests move across, and the old slug redirects rather than
        404ing. Nothing a learner paid for is touched.
      </p>

      <div className="card grid gap-4 p-5 sm:grid-cols-2">
        <TopicSearchField
          id="merge-source"
          label="Source — folds into the target"
          excludeSlug={target?.slug}
          selected={source}
          onSelect={setSource}
          onClear={() => setSource(null)}
        />
        <TopicSearchField
          id="merge-target"
          label="Target — the survivor"
          excludeSlug={source?.slug}
          selected={target}
          onSelect={setTarget}
          onClear={() => setTarget(null)}
        />
      </div>

      {samePick && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          Pick two different topics — merging one into itself does nothing.
        </p>
      )}
      {previewErr && <p role="alert" className="mt-3 text-sm text-destructive">{previewErr}</p>}

      {preview && !samePick && (
        <>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <PreviewCard title="Will be redirected" preview={preview.source} />
            <PreviewCard title="Will survive" preview={preview.target} />
          </div>

          <div className="card mt-4 p-5">
            <p className="text-xs text-muted-foreground">
              Followers are unioned, not summed — anyone already following
              both is counted once, so the total after merging can be less
              than the two counts above added together.
            </p>

            <label className="label mt-4" htmlFor="merge-reason">Reason</label>
            <textarea
              id="merge-reason"
              className="input min-h-20"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
              placeholder="Why these are the same topic — recorded in the audit log"
            />

            {err && <p role="alert" className="mt-3 text-sm text-destructive">{err}</p>}

            <button
              type="button"
              className="btn-primary mt-4"
              disabled={busy || reason.trim().length < 10}
              onClick={() => void commit()}
            >
              {busy ? "Merging…" : `Merge into "${preview.target.label}"`}
            </button>
            {reason.trim().length > 0 && reason.trim().length < 10 && (
              <p className="mt-2 text-xs text-muted-foreground">At least 10 characters.</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function PreviewCard({ title, preview }: { title: string; preview: Preview }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      <p className="mt-1 font-bold">{preview.label}</p>
      {preview.status !== "active" && (
        <p className="mt-1 text-xs font-medium text-urgent">status: {preview.status}</p>
      )}
      <ul className="mt-2 space-y-0.5 text-sm text-muted-foreground">
        <li>{preview.sessions} {preview.sessions === 1 ? "class" : "classes"}</li>
        <li>{preview.followers} {preview.followers === 1 ? "follower" : "followers"}</li>
        <li>{preview.interests} learner{preview.interests === 1 ? "" : "s"} interested</li>
      </ul>
    </div>
  );
}

/** One combobox: search, pick, or clear to search again. Never creates. */
function TopicSearchField({
  id, label, excludeSlug, selected, onSelect, onClear,
}: {
  id: string;
  label: string;
  /** The topic already picked on the other side — offered here too otherwise. */
  excludeSlug?: string;
  selected: Suggestion | null;
  onSelect: (s: Suggestion) => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/topics?q=${encodeURIComponent(query)}`);
        const json = await res.json();
        if (json.ok) setResults(json.data.suggestions ?? []);
      } catch {
        setResults([]);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [query, selected]);

  useEffect(() => {
    const onClickAway = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClickAway);
    return () => document.removeEventListener("mousedown", onClickAway);
  }, []);

  if (selected) {
    return (
      <div>
        <p className="label">{label}</p>
        <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted px-3 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{selected.label}</p>
            {selected.usageCount > 0 && (
              <p className="text-xs text-muted-foreground">used by {selected.usageCount}</p>
            )}
          </div>
          <button type="button" className="btn-ghost shrink-0 text-xs" onClick={onClear}>
            Change
          </button>
        </div>
      </div>
    );
  }

  const filtered = results.filter((r) => r.slug !== excludeSlug);

  return (
    <div ref={boxRef} className="relative">
      <label className="label" htmlFor={id}>{label}</label>
      <input
        id={id}
        className="input"
        value={query}
        placeholder="Search topics"
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && filtered.length > 0) {
            e.preventDefault();
            onSelect(filtered[0]!);
            setOpen(false);
            setQuery("");
          }
          if (e.key === "Escape") setOpen(false);
        }}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-results`}
        aria-autocomplete="list"
      />
      {open && (
        <ul
          id={`${id}-results`}
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-card shadow-lg"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted-foreground">No matching topics.</li>
          ) : (
            filtered.map((s) => (
              <li key={s.slug}>
                <button
                  type="button"
                  onClick={() => { onSelect(s); setOpen(false); setQuery(""); }}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-primary/5"
                >
                  <span>{s.label}</span>
                  {s.usageCount > 0 && (
                    <span className="text-xs text-muted-foreground">used by {s.usageCount}</span>
                  )}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
