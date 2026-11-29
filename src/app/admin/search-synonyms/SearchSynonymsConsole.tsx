"use client";
import { useEffect, useState } from "react";

type Synonym = { term: string; canonical: string; updatedAt: string };

export default function SearchSynonymsConsole() {
  const [rows, setRows] = useState<Synonym[]>([]);
  const [term, setTerm] = useState("");
  const [canonical, setCanonical] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load() {
    const res = await fetch("/api/admin/search-synonyms");
    const json = await res.json();
    if (json.ok) setRows(json.data);
  }

  useEffect(() => { void load(); }, []);

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/search-synonyms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ term, canonical, reason }),
      });
      const json = await res.json();
      if (json.ok) {
        setTerm("");
        setCanonical("");
        await load();
        setMessage(`Saved. Searches containing "${term}" now also match "${canonical}".`);
      } else {
        setMessage(json.error?.message ?? "Could not save.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function remove(existingTerm: string) {
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch("/api/admin/search-synonyms", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ term: existingTerm, reason }),
      });
      const json = await res.json();
      if (json.ok) {
        await load();
        setMessage(`Removed "${existingTerm}".`);
      } else {
        setMessage(json.error?.message ?? "Could not remove.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl py-8">
      <h1 className="text-2xl font-bold">Search synonyms</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        A term on the left is treated as the phrase on the right everywhere a
        search is tokenised — this is what lets a learner searching &ldquo;CV
        review&rdquo; match a pool request for &ldquo;resume feedback&rdquo;.
        Lower-case words only. Longer phrases are applied before shorter ones.
      </p>

      <div className="card mt-6 p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Term</span>
            <input className="input mt-1" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="cv" />
          </label>
          <label className="block">
            <span className="label">Canonical (what it means)</span>
            <input className="input mt-1" value={canonical} onChange={(e) => setCanonical(e.target.value)} placeholder="resume" />
          </label>
        </div>
        <label className="label mt-3 block" htmlFor="synonym-reason">Audit reason</label>
        <input
          id="synonym-reason"
          className="input max-w-xl"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Learners searching CV and resume were not matching each other"
        />
        <div className="mt-4">
          <button
            className="btn-primary"
            disabled={busy || !term.trim() || !canonical.trim() || reason.trim().length < 3}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save synonym"}
          </button>
        </div>
      </div>

      {message && <p role="status" className="mt-4 text-sm font-semibold">{message}</p>}

      <table className="mt-6 w-full text-sm">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-2">Term</th>
            <th className="py-2">Canonical</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.term} className="border-t border-border">
              <td className="py-2 font-mono">{row.term}</td>
              <td className="py-2 font-mono">{row.canonical}</td>
              <td className="py-2 text-right">
                <button
                  className="btn-ghost text-xs"
                  disabled={busy || reason.trim().length < 3}
                  title={reason.trim().length < 3 ? "Enter an audit reason above first" : undefined}
                  onClick={() => void remove(row.term)}
                >
                  Remove
                </button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr><td colSpan={3} className="py-4 text-center text-muted-foreground">No synonyms yet.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
