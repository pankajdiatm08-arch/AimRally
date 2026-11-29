"use client";
/**
 * The student's side of a join code (156).
 *
 * ⚠️  ONE REFUSAL FOR EVERY KIND OF BAD CODE, AND THE COPY MUST NOT LEAK
 *     WHICH. Expired, exhausted, switched off and never-existed all come
 *     back as the same message — telling somebody "that code has expired"
 *     confirms it once existed, which is how another institution's codes
 *     get discovered by elimination. The message points at the person who
 *     gave them the code, which is the useful next step anyway.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock3 } from "lucide-react";
import FormError from "@/components/common/FormError";

export default function JoinCohortForm({ initialCode }: { initialCode: string }) {
  const router = useRouter();
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<null | {
    cohortId: string;
    outcome: "joined" | "pending_approval" | "already_member";
  }>(null);

  async function submit() {
    setBusy(true); setError(""); setOutcome(null);
    try {
      const res = await fetch("/api/cohorts/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const json = await res.json();
      if (json.ok) {
        setOutcome(json.data);
        if (json.data.outcome !== "pending_approval") {
          router.refresh();
        }
      } else {
        setError(json.error?.message ?? "That code is not valid.");
      }
    } catch {
      setError("Could not reach the server. Nothing has changed.");
    } finally {
      setBusy(false);
    }
  }

  if (outcome) {
    return (
      <div className="card p-5">
        {/* The state as a word, by meaning: in = solid leaf, already in =
            solid indigo, waiting on someone else = the indigo tint (was grey),
            always with an icon and a word — never colour alone. */}
        <p className="mb-3">
          {outcome.outcome === "pending_approval" ? (
            <span className="chip-brand"><Clock3 aria-hidden className="h-3.5 w-3.5" />Waiting for approval</span>
          ) : outcome.outcome === "already_member" ? (
            <span className="chip-brand-solid"><CheckCircle2 aria-hidden className="h-3.5 w-3.5" />Already a member</span>
          ) : (
            <span className="chip-success"><CheckCircle2 aria-hidden className="h-3.5 w-3.5" />Joined</span>
          )}
        </p>
        <h2 className="text-xl font-bold">
          {outcome.outcome === "pending_approval"
            ? "Sent — someone there will approve it"
            : outcome.outcome === "already_member"
              ? "You are already on this group"
              : "You are on the group"}
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {outcome.outcome === "pending_approval"
            ? "You will see the group once they say yes. Nothing is charged either way."
            : "You can now see this group's classes. Joining does not book you onto any of them or charge you anything."}
        </p>
        <a href={`/cohorts/${outcome.cohortId}`} className="btn-primary mt-5 inline-flex">
          {outcome.outcome === "pending_approval" ? "See the group" : "Open the group"}
        </a>
      </div>
    );
  }

  return (
    <div className="card p-5">
      <label className="label" htmlFor="join-code">Your code</label>
      <input
        id="join-code"
        // Monospace stays — it keeps 0/O and 1/I apart in a code somebody
        // types off a message. 0.3em tracking pulled it into separate letters
        // ("A B C D 2 3 4 5") that read as disjointed from the rest of the
        // form; 0.15em keeps each character distinct without that.
        className="input font-mono text-lg tracking-[0.15em]"
        value={code}
        maxLength={32}
        autoCapitalize="characters"
        autoComplete="off"
        placeholder="ABCD2345"
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        onKeyDown={(e) => { if (e.key === "Enter" && code.trim().length >= 4) void submit(); }}
      />
      <p className="mt-2 text-sm text-muted-foreground">
        Your college or coaching centre gives you this. It is not case sensitive.
      </p>

      <button
        type="button"
        // Full width on a phone, like every other single-action form here
        // (sign-in, sign-up, recovery); its natural width from `sm` up.
        className="btn-primary mt-4 w-full sm:w-auto"
        disabled={busy || code.trim().length < 4}
        onClick={() => void submit()}
      >
        {busy ? "Checking…" : "Join"}
      </button>

      {error && <FormError className="mt-3">{error}</FormError>}
    </div>
  );
}
