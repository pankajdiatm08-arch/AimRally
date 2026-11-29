"use client";
/**
 * The switches a user genuinely controls: preferred channel, and the two
 * optional categories. Transactional notices are rendered by the server
 * component alongside this — locked, with the reason.
 */
import { useState } from "react";
import { Bell, MessageCircle } from "lucide-react";
import { brand } from "@/config/brand";
import { OPTIONAL_CATEGORIES } from "@/lib/notifications/types";

type Preferences = {
  preferredChannel: "whatsapp" | "email";
  marketingOptIn: boolean;
  feedOptIn: boolean;
  optionalPaused: boolean;
};

const CATEGORY_FIELD: Record<string, keyof Preferences> = {
  marketing: "marketingOptIn",
  feed: "feedOptIn",
};

export default function PreferencesForm({
  initial,
  optionalSwitchedOffForEveryone = false,
}: {
  initial: Preferences;
  /** 279: the admin switch is off. The person's own choices stay editable and are kept. */
  optionalSwitchedOffForEveryone?: boolean;
}) {
  const [prefs, setPrefs] = useState<Preferences>(initial);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  async function save(patch: Partial<Preferences>) {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    setStatus("saving");
    try {
      const res = await fetch("/api/notifications/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      setStatus(json.ok ? "saved" : "error");
      if (!json.ok) setPrefs(prefs);   // put the switch back where it was
    } catch {
      setPrefs(prefs);
      setStatus("error");
    }
  }

  return (
    <div className="space-y-6">
      <fieldset className="card p-5">
        {/* Floated so the legend sits inside the card as its heading instead
            of straddling the card's top edge, which is where a fieldset puts it. */}
        <legend className="float-left flex w-full items-center gap-3 text-base font-bold text-foreground">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
            <MessageCircle className="h-5 w-5" />
          </span>
          Preferred channel
        </legend>
        {/* Each whole row is the tap target, at least 44 px tall (UI review).
            9 Oct: the chosen row is indigo (edge + tint), not just a dot. */}
        <div className="clear-both space-y-2 pt-3">
          {(["whatsapp", "email"] as const).map((channel) => (
            <label key={channel} className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-0.5 rounded-xl border border-border px-3 py-2 text-sm hover:border-primary/40 has-[:checked]:border-primary has-[:checked]:bg-accent has-[:checked]:text-accent-foreground">
              <input
                type="radio"
                name="preferredChannel"
                value={channel}
                checked={prefs.preferredChannel === channel}
                onChange={() => void save({ preferredChannel: channel })}
                className="h-5 w-5 accent-brand"
              />
              {/* Named, not `capitalize`d — that rendered the brand as "Whatsapp". */}
              <span className="font-semibold">{channel === "whatsapp" ? "WhatsApp" : "Email"}</span>
              {channel === "whatsapp" && (
                <span className="text-sm">
                  Falls back to email if delivery fails
                </span>
              )}
            </label>
          ))}
        </div>
      </fieldset>

      <section>
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground" aria-hidden>
            <Bell className="h-5 w-5" />
          </span>
          <h2 className="text-base font-bold">Optional</h2>
        </div>
        {/* 279: said plainly, so a switch that reads ON here is never mistaken
            for one that is working, and nobody thinks they turned it off. */}
        {optionalSwitchedOffForEveryone && (
          <p className="notice-info mt-3" role="status">
            {brand.name} has paused optional notifications for everyone, so none will arrive for
            now, whatever is set below. Your choices are kept for when they return. Class,
            payment, refund and account notices still arrive.
          </p>
        )}
        {/* 251: one switch to go quiet without unfollowing anyone. The choices
            below keep their state, so resuming puts everything back. */}
        <div className="card mt-3 border-primary/20 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary">
          <label htmlFor="opt-pause-all" className="flex cursor-pointer items-start gap-3 p-5">
            <input
              id="opt-pause-all"
              type="checkbox"
              checked={prefs.optionalPaused}
              onChange={(e) => void save({ optionalPaused: e.target.checked })}
              className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
            />
            <span>
              <span className="block font-bold">Pause all optional notifications</span>
              <span className="mt-1 block text-sm text-muted-foreground">
                Suggestions, offers and updates from people you follow all stop. You stay
                following them, and everything you can search and join stays the same. Class,
                payment, refund and account notices always arrive.
              </span>
            </span>
          </label>
        </div>
        {prefs.optionalPaused && (
          <p className="notice-info mt-2" role="status">
            Paused. Your choices below come back as they are when you turn this off.
          </p>
        )}
        <ul className="mt-3 space-y-3">
          {OPTIONAL_CATEGORIES.map((c) => {
            const field = CATEGORY_FIELD[c.key];
            if (!field) return null;
            const checked = Boolean(prefs[field]);
            return (
              <li key={c.key} className="card has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary">
                {/* The whole card is the label, so the tap target is the card,
                    not a 16 px box (UI review). */}
                <label htmlFor={`opt-${c.key}`} className="flex cursor-pointer items-start gap-3 p-5">
                  <input
                    id={`opt-${c.key}`}
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => void save({ [field]: e.target.checked } as Partial<Preferences>)}
                    className="mt-0.5 h-5 w-5 shrink-0 accent-brand"
                  />
                  <span>
                    <span className="block font-bold">{c.label}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{c.description}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      <p aria-live="polite" className="text-sm text-muted-foreground">
        {status === "saving" && "Saving…"}
        {status === "saved" && <span className="font-semibold text-success">Saved.</span>}
        {status === "error" && (
          <span className="font-semibold text-destructive">
            Could not save. Your previous setting is still in effect.
          </span>
        )}
      </p>
    </div>
  );
}
