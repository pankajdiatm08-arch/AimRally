"use client";
import { useState } from "react";

/**
 * I3 — follow a topic.
 *
 * Following works with zero supply, which is why it is one of the two
 * things K1 offers on an empty deployment. It is also the cheapest
 * supply-side signal the platform has: a topic with forty followers and no
 * sessions is a recruitment target with a number attached.
 */
export default function FollowTopic({
  slug,
  label,
  initiallyFollowing,
  onFollowed,
}: {
  /** An existing topic's slug. Omit when following a brand-new term. */
  slug?: string;
  /** G8: a free-text term with no matching topic yet — creates one on follow. */
  label?: string;
  initiallyFollowing: boolean;
  /** Told the resolved slug once a label-based follow actually creates one. */
  onFollowed?: (slug: string) => void;
}) {
  const [following, setFollowing] = useState(initiallyFollowing);
  // ⚠️  A label-only follow creates a topic that did not exist a moment
  //     ago. Once the server hands back its slug, remember it — an
  //     unfollow always needs a real slug (the API refuses a label for
  //     DELETE, since "undo creating this" is not a real action), and
  //     without this the second click would resend the same label and
  //     fail.
  const [resolvedSlug, setResolvedSlug] = useState(slug);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function toggle() {
    const next = !following;
    // Optimistic: the cost of being briefly wrong is one button, and a
    // spinner on every follow makes the control feel broken.
    setFollowing(next);
    setBusy(true);
    setErr("");

    try {
      const res = await fetch("/api/topics/follow", {
        method: next ? "POST" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(resolvedSlug ? { slug: resolvedSlug } : { label }),
      });
      const json = await res.json();
      if (json.ok) {
        if (json.data?.slug) {
          setResolvedSlug(json.data.slug);
          onFollowed?.(json.data.slug);
        }
      } else {
        setFollowing(!next);
        setErr(
          json.error?.code === "UNAUTHENTICATED"
            ? "Sign in to follow this."
            : json.error?.message ?? "Could not save that."
        );
      }
    } catch {
      setFollowing(!next);
      setErr("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={following}
        className={`text-sm ${following ? "btn-ghost" : "btn-primary"}`}
      >
        {following ? "Following" : "Follow"}
      </button>
      {err && <p role="alert" className="mt-1 text-xs text-destructive">{err}</p>}
    </div>
  );
}
