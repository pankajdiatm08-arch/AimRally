"use client";
/**
 * 235 — the minimal staff console: import a platform export into a pool,
 * and list / add / switch off vocabulary rows (every change audited, with a
 * reason). Signal moderation beyond this is API-level for now; see
 * docs/STATUS.md "next".
 */
import { useMemo, useState } from "react";
import FormError from "@/components/common/FormError";
import type { DemandAdminList, VocabularyAdminList } from "@/lib/demandSignals/types";
import { VOCAB_LANGUAGES } from "@/lib/demandSignals/vocabularyModel";

async function post<T>(path: string, body: unknown): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { message?: string } } | null;
    return json?.ok ? { ok: true, data: json.data as T } : { ok: false, message: json?.error?.message ?? "That did not go through." };
  } catch {
    return { ok: false, message: "Could not reach the server." };
  }
}

export default function DemandSignalsConsole({
  initialVocabulary,
  initialList,
}: {
  initialVocabulary: VocabularyAdminList | null;
  initialList: DemandAdminList | null;
}) {
  const [vocab, setVocab] = useState(initialVocabulary);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function reload() {
    const res = await fetch("/api/admin/demand-signals/vocabulary", { cache: "no-store" });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; data?: VocabularyAdminList } | null;
    if (json?.ok && json.data) setVocab(json.data);
  }

  const terms = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (vocab?.terms ?? []).filter((t) => !q || t.term.toLowerCase().includes(q) || t.conceptKey.includes(q)).slice(0, 80);
  }, [vocab, filter]);

  async function toggle(t: VocabularyAdminList["terms"][number]) {
    const reason = window.prompt(`Why switch ${t.active ? "off" : "on"} "${t.term}"?`);
    if (!reason) return;
    const r = await post("/api/admin/demand-signals/vocabulary", {
      type: "term", id: t.id, conceptKey: t.conceptKey, term: t.term, languageCode: t.languageCode, active: !t.active, reason,
    });
    if (!r.ok) return setError(r.message);
    setNotice(`"${t.term}" switched ${t.active ? "off" : "on"}.`);
    void reload();
  }

  return (
    <div className="space-y-6">
      {error && <FormError>{error}</FormError>}
      {notice && <p className="notice-success" role="status">{notice}</p>}

      <section className="card p-4" aria-labelledby="demand-import-title" data-testid="demand-admin-import">
        <h2 id="demand-import-title" className="text-lg font-bold">Import a platform export</h2>
        <ImportForm pools={initialList?.pools ?? []} onDone={(m) => setNotice(m)} onError={setError} />
      </section>

      <section className="card p-4" aria-labelledby="demand-vocab-title" data-testid="demand-admin-vocabulary">
        <h2 id="demand-vocab-title" className="text-lg font-bold">Vocabulary</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {vocab ? `${vocab.concepts.length} concepts · ${vocab.terms.length} terms · ${vocab.lexicon.length} word-list rows.` : "Could not load the vocabulary."}{" "}
          A new spelling or a new exam name is a row here — no deploy.
        </p>
        {vocab && <AddTermForm concepts={vocab.concepts.map((c) => ({ key: c.key, label: c.label }))} onSaved={(m) => { setNotice(m); void reload(); }} onError={setError} />}
        <div className="mt-4 max-w-sm">
          <label className="label" htmlFor="demand-vocab-filter">Find a term</label>
          <input id="demand-vocab-filter" className="input" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        <ul className="mt-3 divide-y divide-border text-sm" data-testid="demand-admin-terms">
          {terms.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-active={t.active ? "true" : "false"}>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-semibold" dir="auto">{t.term}</span>{" "}
                <span className="text-muted-foreground">· {t.conceptKey} · {t.languageCode}{t.active ? "" : " · off"}</span>
              </span>
              <button type="button" className="btn-ghost btn-sm" onClick={() => void toggle(t)} aria-label={`${t.active ? "Switch off" : "Switch on"} ${t.term}`}>
                {t.active ? "Switch off" : "Switch on"}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {initialList && (
        <section className="card p-4" aria-labelledby="demand-recent-title">
          <h2 id="demand-recent-title" className="text-lg font-bold">Recent signals</h2>
          <ul className="mt-2 space-y-2 text-sm" data-testid="demand-admin-signals">
            {initialList.signals.slice(0, 20).map((s) => (
              <li key={s.id} className="[overflow-wrap:anywhere]">
                <span className="font-semibold">{s.campaignTitle}</span> · {s.platform} · {s.language} · {s.score} ·{" "}
                <span dir="auto">{s.excerpt.slice(0, 120)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ImportForm({
  pools,
  onDone,
  onError,
}: {
  pools: DemandAdminList["pools"];
  onDone: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [campaignId, setCampaignId] = useState(pools[0]?.id ?? "");
  const [format, setFormat] = useState<"csv" | "json">("csv");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const r = await post<{ run: { added: number; duplicates: number; notRelevant: number; refused: number; status: string } }>(
      "/api/admin/demand-signals/import",
      { campaignId, format, content },
    );
    setBusy(false);
    if (!r.ok) return onError(r.message);
    const run = r.data.run;
    onDone(`Imported: ${run.added} added, ${run.duplicates} duplicates, ${run.notRelevant} not relevant, ${run.refused} refused.`);
  }
  return (
    <form className="mt-3 grid gap-3" onSubmit={(e) => void submit(e)}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0">
          <label className="label" htmlFor="demand-import-pool">Pool</label>
          <select id="demand-import-pool" className="input" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            {pools.map((p) => (
              <option key={p.id} value={p.id}>{p.title} ({p.signals})</option>
            ))}
          </select>
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor="demand-import-format">Format</label>
          <select id="demand-import-format" className="input" value={format} onChange={(e) => setFormat(e.target.value as "csv" | "json")}>
            <option value="csv">CSV (url, platform, text, posted_at)</option>
            <option value="json">JSON list</option>
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="demand-import-content">File contents</label>
        <textarea id="demand-import-content" className="input min-h-[6rem] font-mono text-xs" value={content} onChange={(e) => setContent(e.target.value)} dir="auto" />
      </div>
      <div>
        <button type="submit" className="btn-secondary btn-sm" disabled={busy || !campaignId || !content}>Import</button>
      </div>
    </form>
  );
}

function AddTermForm({
  concepts,
  onSaved,
  onError,
}: {
  concepts: Array<{ key: string; label: string }>;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [conceptKey, setConceptKey] = useState(concepts[0]?.key ?? "");
  const [term, setTerm] = useState("");
  const [languageCode, setLanguageCode] = useState<string>("en");
  const [reason, setReason] = useState("");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = await post("/api/admin/demand-signals/vocabulary", { type: "term", id: null, conceptKey, term, languageCode, active: true, reason });
    if (!r.ok) return onError(r.message);
    setTerm("");
    onSaved(`"${term}" added to ${conceptKey}.`);
  }
  return (
    <form className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" onSubmit={(e) => void submit(e)} data-testid="demand-admin-add-term">
      <div className="min-w-0">
        <label className="label" htmlFor="demand-term-concept">Concept</label>
        <select id="demand-term-concept" className="input" value={conceptKey} onChange={(e) => setConceptKey(e.target.value)}>
          {concepts.map((c) => (
            <option key={c.key} value={c.key}>{c.label}</option>
          ))}
        </select>
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="demand-term-text">Term</label>
        <input id="demand-term-text" className="input" value={term} onChange={(e) => setTerm(e.target.value)} dir="auto" />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="demand-term-language">Language</label>
        <select id="demand-term-language" className="input" value={languageCode} onChange={(e) => setLanguageCode(e.target.value)}>
          {VOCAB_LANGUAGES.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="demand-term-reason">Reason</label>
        <input id="demand-term-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)} />
      </div>
      <div>
        <button type="submit" className="btn-secondary btn-sm" disabled={!term.trim() || reason.trim().length < 3}>Add term</button>
      </div>
    </form>
  );
}
