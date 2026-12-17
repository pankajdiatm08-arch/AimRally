"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTerms } from "@/components/terminology/TerminologyProvider";

type Role = "learner" | "mentor" | "dual";
type LearnerState = "none" | "enrolled_paid" | "unpaid" | "waitlisted" | "refunded" | "expired";
type MentorState = "none" | "pending" | "verified" | "verified_kyc";
type PersonaSummary = {
  userId: string; username: string; fullName: string; roles: string[]; activeRole: string;
  learnerState: LearnerState; mentorState: MentorState; scenario: string; redirectTo: string;
};

const LEARNER_STATES: { value: LearnerState; label: string; hint: string }[] = [
  { value: "none", label: "Freshly registered", hint: "No classes, no orders — the first-run case" },
  { value: "enrolled_paid", label: "Enrolled and paid", hint: "A confirmed seat and a held order, ready to test attendance/rating" },
  { value: "unpaid", label: "Unpaid seat", hint: "A live reservation with no captured payment; live-room access must be refused" },
  { value: "waitlisted", label: "Waitlisted", hint: "On the waitlist for a class that is genuinely full" },
  { value: "refunded", label: "Has a refund", hint: "A processed refund on a past order, ready to test the payments page" },
  { value: "expired", label: "Expired hold", hint: "A lapsed unpaid reservation whose seat has been released" },
];
const MENTOR_STATES: { value: MentorState; label: string; hint: string }[] = [
  { value: "none", label: "Registered, unverified", hint: "Cannot publish yet" },
  { value: "pending", label: "Verification submitted", hint: "Sits in the admin verification queue" },
  { value: "verified", label: "Verified", hint: "Can publish classes" },
  { value: "verified_kyc", label: "Verified, KYC cleared", hint: "Can also receive a real payout release" },
];

/**
 * The persona factory `enableLowerEnvTestLab` declared and nothing ever
 * built — an external review's finding. Attaches new personas to the
 * EXISTING fixture sessions (a genuinely full one for "waitlisted", a
 * paid one for "enrolled" / "refunded") rather than fabricating new ones,
 * so the state is exactly as real as the seeded personas' own.
 */
export default function TestLabConsole({ enabled, initialPersonas }: { enabled: boolean; initialPersonas: PersonaSummary[] }) {
  const terms = useTerms();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<Role>("learner");
  const [learnerState, setLearnerState] = useState<LearnerState>("none");
  const [mentorState, setMentorState] = useState<MentorState>("none");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [created, setCreated] = useState<{ userId: string; redirectTo: string } | null>(null);
  const [savedPersonas, setSavedPersonas] = useState(initialPersonas);

  const wantsLearner = role === "learner" || role === "dual";
  const wantsMentor = role === "mentor" || role === "dual";
  const ready = username.trim().length >= 3 && fullName.trim().length >= 2;

  async function create() {
    setBusy(true);
    setErr("");
    setCreated(null);
    try {
      const res = await fetch("/api/admin/test-lab/personas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: username.trim(),
          fullName: fullName.trim(),
          role,
          learnerState: wantsLearner ? learnerState : "none",
          mentorState: wantsMentor ? mentorState : "none",
        }),
      });
      const json = await res.json();
      if (json.ok) {
        setCreated(json.data);
        setSavedPersonas((current) => [...current, {
          userId: json.data.userId,
          username: username.trim().toLowerCase(),
          fullName: fullName.trim(),
          roles: role === "dual" ? ["learner", "mentor"] : [role],
          activeRole: wantsMentor && (mentorState === "verified" || mentorState === "verified_kyc") ? "mentor" : "learner",
          learnerState: wantsLearner ? learnerState : "none",
          mentorState: wantsMentor ? mentorState : "none",
          scenario: "Test Lab persona",
          redirectTo: json.data.redirectTo,
        }].sort((a, b) => a.username.localeCompare(b.username)));
        setUsername("");
        setFullName("");
      } else {
        setErr(json.error?.message ?? "Could not create the persona.");
      }
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  async function signInAs(userId: string, redirectTo: string) {
    setBusy(true);
    try {
      const res = await fetch("/api/admin/test-lab/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const json = await res.json();
      if (json.ok) {
        router.push(redirectTo);
        router.refresh();
      } else {
        setErr(json.error?.message ?? "Could not sign in as that persona.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 py-2">
      <div>
        <p className="eyebrow">Platform operations</p>
        <h1 className="mt-2 text-3xl font-bold">Test Lab</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Create a synthetic identity in a chosen state — no manual sign-up, no manual
          enrolment. Payment-state personas use a fresh local fixture; waitlisted
          personas use a class that is genuinely full.
        </p>
      </div>

      {!enabled && (
        <div className="card p-5">
          <p className="text-sm font-semibold">
            Switched off at the moment — the Test Lab is off rather than missing.
          </p>
          <a href="/admin/flags" className="btn-ghost mt-3 inline-flex text-sm">
            Turn it on in Release controls
          </a>
        </div>
      )}

      {enabled && (
        <div className="card space-y-5 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="tl-username">Username</label>
              <input id="tl-username" className="input" value={username}
                onChange={(e) => setUsername(e.target.value)} placeholder="e.g. testlab-042" />
            </div>
            <div>
              <label className="label" htmlFor="tl-fullname">Full name</label>
              <input id="tl-fullname" className="input" value={fullName}
                onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Test Persona 42" />
            </div>
          </div>

          <div>
            <span className="label">Role</span>
            <div role="radiogroup" aria-label="Role" className="mt-1 flex gap-2">
              {(["learner", "mentor", "dual"] as const).map((r) => (
                <button key={r} type="button" role="radio" aria-checked={role === r}
                  onClick={() => setRole(r)}
                  className={role === r ? "btn-primary text-sm capitalize" : "btn-ghost text-sm capitalize"}>
                  {r === "mentor" ? terms.partner : r === "dual" ? `${terms.learner} + ${terms.partner}` : terms.learner}
                </button>
              ))}
            </div>
          </div>

          {wantsLearner && (
            <div>
              <span className="label">Learner state</span>
              <div role="radiogroup" aria-label="Learner state" className="mt-1 grid gap-2 sm:grid-cols-2">
                {LEARNER_STATES.map((s) => (
                  <button key={s.value} type="button" role="radio" aria-checked={learnerState === s.value}
                    onClick={() => setLearnerState(s.value)}
                    className={`rounded-xl border-2 p-3 text-left transition ${
                      learnerState === s.value ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary"
                    }`}>
                    <span className="text-sm font-bold">{s.label}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">{s.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {wantsMentor && (
            <div>
              <span className="label">{terms.partner} state</span>
              <div role="radiogroup" aria-label={`${terms.partner} state`} className="mt-1 grid gap-2 sm:grid-cols-2">
                {MENTOR_STATES.map((s) => (
                  <button key={s.value} type="button" role="radio" aria-checked={mentorState === s.value}
                    onClick={() => setMentorState(s.value)}
                    className={`rounded-xl border-2 p-3 text-left transition ${
                      mentorState === s.value ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary"
                    }`}>
                    <span className="text-sm font-bold">{s.label}</span>
                    <span className="mt-1 block text-xs text-muted-foreground">{s.hint}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <button className="btn-primary" disabled={busy || !ready} onClick={() => void create()}>
            {busy ? "Creating…" : "Create persona"}
          </button>

          {created && (
            <div className="rounded-xl border border-success/30 bg-success/10 p-4">
              <p className="text-sm font-semibold text-success">
                Test persona created
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Synthetic ID: <code>{created.userId}</code>
              </p>
              <button
                className="btn-primary mt-3 text-sm"
                disabled={busy}
                onClick={() => void signInAs(created.userId, created.redirectTo)}
              >
                Sign in as this persona
              </button>
            </div>
          )}

          {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
        </div>
      )}

      {enabled && savedPersonas.length > 0 && (
        <section className="card p-6" aria-labelledby="saved-test-personas-title">
          <div>
            <p className="eyebrow">Persisted test data</p>
            <h2 id="saved-test-personas-title" className="mt-2 text-xl font-bold">Saved review personas</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              These identities live in the selected mock-data directory, so they survive a restart and can be reused for regression journeys.
            </p>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {savedPersonas.map((persona) => (
              <article key={persona.userId} className="rounded-2xl border border-border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">{persona.fullName}</h3>
                    <p className="text-xs text-muted-foreground">@{persona.username}</p>
                  </div>
                  <span className="rounded-full bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-800">
                    {persona.activeRole}
                  </span>
                </div>
                <p className="mt-3 text-sm">{persona.scenario}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {persona.roles.join(" + ") || "pending"}
                  {persona.learnerState !== "none" ? ` · ${persona.learnerState.replaceAll("_", " ")}` : ""}
                  {persona.mentorState !== "none" ? ` · ${persona.mentorState.replaceAll("_", " ")}` : ""}
                </p>
                <button
                  type="button"
                  className="btn-ghost mt-4 w-full text-sm"
                  disabled={busy}
                  onClick={() => void signInAs(persona.userId, persona.redirectTo)}
                >
                  Sign in as this persona
                </button>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
