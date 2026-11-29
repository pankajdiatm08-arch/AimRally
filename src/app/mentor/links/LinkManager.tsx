"use client";
/**
 * The mentor's own view of their links, including the review state.
 *
 * The rejection message from the server is shown verbatim. It explains the
 * specific objection — a mentor told only "invalid URL" will try another
 * shortener; one told "shorteners hide where they go" pastes the real link.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Link2 } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import { MAX_PROFILE_LINKS } from "@/lib/mentors/links";
import type { ProfileLink } from "@/lib/db";

/*
 * 9 Oct colour pass: the two outcomes are SOLID (live leaf, rejected red),
 * and waiting is information — the indigo tint, not orange, which is for
 * things that expire or need you. Whole class strings, never built ones.
 */
const STATUS: Record<ProfileLink["status"], { label: string; tone: string }> = {
  pending_review: { label: "Awaiting review", tone: "chip-brand" },
  approved: { label: "Live on your profile", tone: "chip-success" },
  rejected: { label: "Rejected", tone: "chip border-transparent bg-destructive text-destructive-foreground" },
};

const PLATFORM_LABEL: Record<ProfileLink["platform"], string> = {
  linkedin: "LinkedIn", youtube: "YouTube", github: "GitHub", x: "X",
  kaggle: "Kaggle", credly: "Credly", researchgate: "ResearchGate", digilocker: "DigiLocker", website: "Website",
};

export default function LinkManager({ initial }: { initial: ProfileLink[] }) {
  const router = useRouter();
  const [links, setLinks] = useState(initial);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const slotsUsed = links.filter((l) => l.status !== "rejected").length;
  const atLimit = slotsUsed >= MAX_PROFILE_LINKS;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/mentor/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error.message);
        return;
      }
      setLinks((prev) => [...prev, json.data.link]);
      setUrl("");
      setNotice("Added. It goes live once a reviewer has checked the destination.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/mentor/links/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error.message);
        return;
      }
      setLinks((prev) => prev.filter((l) => l.id !== id));
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionPanel tone="brand" icon={Link2} title="Your links">
      <ul className="space-y-3">
        {links.length === 0 && (
          <li className="card p-5 text-sm">
            <p className="font-semibold">No links yet.</p>
            <p className="mt-1 text-foreground">
              Learners look you up before they book. Add your LinkedIn profile or YouTube channel below so they can see your work.
            </p>
          </li>
        )}
        {links.map((l) => (
          <li key={l.id} className="card p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-bold">{PLATFORM_LABEL[l.platform]}</p>
                {/* Full URL, not a truncated label — the mentor should see
                    exactly what was stored after normalisation. */}
                <p className="mt-0.5 break-all text-sm text-muted-foreground">{l.url}</p>
                {l.reviewerNote && (
                  <p className="mt-1 text-sm font-medium text-destructive">
                    Reviewer: {l.reviewerNote}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={STATUS[l.status].tone}>
                  {STATUS[l.status].label}
                </span>
                <button
                  type="button"
                  onClick={() => void remove(l.id)}
                  disabled={busy}
                  className="btn-danger btn-sm"
                >
                  Remove
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <form onSubmit={add} className="card mt-4 p-5">
        <label className="label" htmlFor="new-link">
          Add a link ({slotsUsed} of {MAX_PROFILE_LINKS} used)
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id="new-link"
            className="input flex-1"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.linkedin.com/in/your-handle, https://kaggle.com/you, or your own website"
            inputMode="url"
            disabled={atLimit || busy}
            required
          />
          <button type="submit" className="btn-primary" disabled={atLimit || busy || url.length < 4}>
            {busy ? "Checking…" : "Add"}
          </button>
        </div>

        {atLimit && (
          <p className="mt-2 text-sm font-medium text-urgent">
            You have used all {MAX_PROFILE_LINKS} slots. Remove one to add
            another — rejected links do not count.
          </p>
        )}

        {error && (
          <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm font-semibold text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <p aria-live="polite" className="mt-3 text-sm font-semibold text-success">
            {notice}
          </p>
        )}
      </form>
    </SectionPanel>
  );
}
