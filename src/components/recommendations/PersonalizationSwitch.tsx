"use client";
/**
 * The learner's permanent switch for personalized ranking (227). Rendered by
 * `PersonalizationSetting` only — which renders nothing while the admin
 * switch is off — on Settings → Recommendations and on the profile step.
 *
 * Saves on change, so there is no second "save" to forget, and reverts if
 * the save is refused: the control never shows a state that is not stored.
 */
import { useId, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { useBrand } from "@/components/branding/BrandingProvider";

export const PERSONALIZATION_ENDPOINT = "/api/recommendations/personalization";

export default function PersonalizationSwitch({ initial }: { initial: boolean }) {
  const brand = useBrand();
  const id = useId();
  const labelId = `${id}-label`;
  const helpId = `${id}-help`;
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function change(next: boolean) {
    // Ignored rather than `disabled`: disabling the focused control would
    // drop keyboard focus to the page in the middle of the interaction.
    if (busy) return;
    setOn(next);
    setBusy(true);
    setMessage("Saving…");
    try {
      const res = await fetch(PERSONALIZATION_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personalized: next }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message?: string } } | null;
      if (!res.ok || json?.ok !== true) {
        setOn(!next);
        setMessage(json?.error?.message ?? "Could not save. Try again.");
        return;
      }
      setMessage(next ? "Saved. Personalized ranking is on." : "Saved. Standard ranking is on.");
    } catch {
      setOn(!next);
      setMessage("Could not save. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="card p-5"
      aria-labelledby={labelId}
      aria-busy={busy}
      data-testid="personalization-switch"
      data-personalized={on ? "on" : "off"}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <label id={labelId} htmlFor={id} className="font-bold">More personalized recommendations</label>
          <p id={helpId} className="mt-1 text-sm text-muted-foreground">
            Uses your learning focus, saved interests and what you join or dismiss on {brand.name} to rank classes.
            Off means standard ranking. You can change this any time.
          </p>
        </div>
        <Switch
          id={id}
          checked={on}
          onCheckedChange={change}
          aria-labelledby={labelId}
          aria-describedby={helpId}
          data-testid="personalization-switch-control"
        />
      </div>
      <p role="status" aria-live="polite" className="mt-2 min-h-[1rem] text-xs text-muted-foreground">{message}</p>
    </section>
  );
}
