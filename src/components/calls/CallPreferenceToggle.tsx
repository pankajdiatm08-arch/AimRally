"use client";
/**
 * A partner's own switch: "Allow in-app calls from learners in my classes".
 * Default OFF. Used on the class page (where the question comes up) and on
 * /settings/calls (where settings live).
 */
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import { callApi } from "./callApi";

export default function CallPreferenceToggle(props: { initial: boolean; refreshOnChange?: boolean }) {
  const terms = useTerms();
  const router = useRouter();
  const id = useId();
  const [allowed, setAllowed] = useState(props.initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: boolean) {
    setSaving(true);
    setError(null);
    const res = await callApi.setPreference(next);
    setSaving(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setAllowed(res.data.allowLearnerCalls);
    // The class page lists who can be called; it changes with this switch.
    if (props.refreshOnChange) router.refresh();
  }

  return (
    <div className="rounded-xl border border-border p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor={id} className="font-bold">
            Allow in-app calls from learners in my classes
          </Label>
          <p id={`${id}-help`} className="mt-1 text-xs text-muted-foreground">
            Learners with a confirmed seat can call you inside the app, and you can call them. Neither
            number is ever shown, calls are never recorded, and they only reach you while you have the
            app open. As a {terms.partner}, you can switch this off at any time.
          </p>
        </div>
        <Switch
          id={id}
          checked={allowed}
          disabled={saving}
          onCheckedChange={(next) => void change(next)}
          aria-describedby={`${id}-help`}
          data-call-preference-toggle=""
        />
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
