"use client";
/**
 * 228 — the two small forms inside the Promote panel.
 *
 *   AddMyChannelForm   one of the organiser's own places, as a LINK. A name,
 *                      an address and a kind. There is no field for a
 *                      password, a token or a member list, because the
 *                      feature never signs in anywhere.
 *   SuggestPlaceForm   a public place for the shared list. It waits for a
 *                      person to check it, and nobody else sees it until then.
 *
 * Both validate the address in the browser with the same rule the server
 * and the database use, so a person is told what is wrong before a round
 * trip — and the server refuses it anyway if the browser is bypassed.
 */
import { useState } from "react";
import { Plus, Send } from "lucide-react";
import SheetSelect from "@/components/ui/SheetSelect";
import { channelUrlProblem } from "@/lib/promote/urls";
import {
  JOIN_MODES,
  JOIN_MODE_LABELS,
  KIND_LABELS,
  PROMOTE_LANGUAGES,
  PROMOTE_LIMITS,
  PROMOTION_KINDS,
  type JoinMode,
  type PromotionKind,
} from "@/lib/promote/vocabulary";

type Submit<T> = (input: T) => Promise<string | null>;

export type MyChannelDraft = {
  label: string;
  url: string;
  kind: PromotionKind;
  languages: string[];
};

export type SuggestionDraft = {
  name: string;
  url: string;
  kind: PromotionKind;
  joinMode: JoinMode;
  languages: string[];
  note: string | null;
};

/* Bottom sheets on a phone, native selects from 640px up (SheetSelect). Each
   `label` is the words of the `<label htmlFor>` beside it, as the sheet's title. */
function LanguageSelect({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <SheetSelect
      id={id}
      label="Language"
      value={value}
      onValueChange={onChange}
      groups={[{ options: [{ value: "", label: "Any language" }, ...PROMOTE_LANGUAGES.map((l) => ({ value: l.code, label: l.label }))] }]}
    />
  );
}

function KindSelect({ id, value, onChange }: { id: string; value: PromotionKind; onChange: (v: PromotionKind) => void }) {
  return (
    <SheetSelect
      id={id}
      label="Kind of place"
      value={value}
      onValueChange={(next) => onChange(next as PromotionKind)}
      groups={[{ options: PROMOTION_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] })) }]}
    />
  );
}

export function AddMyChannelForm({ onSubmit, defaultLanguage }: { onSubmit: Submit<MyChannelDraft>; defaultLanguage: string }) {
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<PromotionKind>("telegram");
  const [language, setLanguage] = useState(defaultLanguage);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (label.trim().length < PROMOTE_LIMITS.labelMin) {
      setError("Give it a name you will recognise.");
      return;
    }
    const problem = channelUrlProblem(url);
    if (problem) {
      setError(problem.message);
      return;
    }
    setBusy(true);
    const failure = await onSubmit({ label: label.trim(), url: url.trim(), kind, languages: language ? [language] : [] });
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    setLabel("");
    setUrl("");
  }

  return (
    <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => void submit(e)} noValidate data-testid="promote-add-my-channel">
      <div className="min-w-0">
        <label className="label" htmlFor="promote-my-label">Name</label>
        <input
          id="promote-my-label"
          className="input"
          value={label}
          maxLength={PROMOTE_LIMITS.labelMax}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="My college BPSC group"
          autoComplete="off"
        />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-my-url">Address (https)</label>
        <input
          id="promote-my-url"
          className="input"
          type="url"
          inputMode="url"
          value={url}
          maxLength={PROMOTE_LIMITS.urlMax}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://t.me/your_group"
          autoComplete="off"
        />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-my-kind">Kind of place</label>
        <KindSelect id="promote-my-kind" value={kind} onChange={setKind} />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-my-language">Language</label>
        <LanguageSelect id="promote-my-language" value={language} onChange={setLanguage} />
      </div>
      {error && (
        <p role="alert" className="text-sm font-semibold text-destructive sm:col-span-2">{error}</p>
      )}
      <div className="sm:col-span-2">
        <button type="submit" className="btn-secondary btn-sm" disabled={busy}>
          <Plus className="h-4 w-4" aria-hidden /> Add to my channels
        </button>
      </div>
    </form>
  );
}

export function SuggestPlaceForm({
  onSubmit,
  trackLabel,
  defaultLanguage,
}: {
  onSubmit: Submit<SuggestionDraft>;
  trackLabel: string;
  defaultLanguage: string;
}) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [kind, setKind] = useState<PromotionKind>("telegram");
  const [joinMode, setJoinMode] = useState<JoinMode>("open");
  const [language, setLanguage] = useState(defaultLanguage);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(false);
    if (name.trim().length < PROMOTE_LIMITS.nameMin) {
      setError("Give the place its public name.");
      return;
    }
    const problem = channelUrlProblem(url);
    if (problem) {
      setError(problem.message);
      return;
    }
    setBusy(true);
    const failure = await onSubmit({
      name: name.trim(),
      url: url.trim(),
      kind,
      joinMode,
      languages: language ? [language] : [],
      note: note.trim() ? note.trim() : null,
    });
    setBusy(false);
    if (failure) {
      setError(failure);
      return;
    }
    setName("");
    setUrl("");
    setNote("");
    setDone(true);
  }

  return (
    <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => void submit(e)} noValidate data-testid="promote-suggest">
      <p className="text-sm text-muted-foreground sm:col-span-2">
        Suggested for {trackLabel}. Someone here checks that it is public and genuinely about
        this before anyone else sees it.
      </p>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-suggest-name">Name of the place</label>
        <input
          id="promote-suggest-name"
          className="input"
          value={name}
          maxLength={PROMOTE_LIMITS.nameMax}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
        />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-suggest-url">Address (https)</label>
        <input
          id="promote-suggest-url"
          className="input"
          type="url"
          inputMode="url"
          value={url}
          maxLength={PROMOTE_LIMITS.urlMax}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.reddit.com/r/..."
          autoComplete="off"
        />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-suggest-kind">Kind of place</label>
        <KindSelect id="promote-suggest-kind" value={kind} onChange={setKind} />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-suggest-join">How people join</label>
        <SheetSelect
          id="promote-suggest-join"
          label="How people join"
          value={joinMode}
          onValueChange={(next) => setJoinMode(next as JoinMode)}
          groups={[{ options: JOIN_MODES.map((m) => ({ value: m, label: JOIN_MODE_LABELS[m] })) }]}
        />
      </div>
      <div className="min-w-0">
        <label className="label" htmlFor="promote-suggest-language">Language</label>
        <LanguageSelect id="promote-suggest-language" value={language} onChange={setLanguage} />
      </div>
      <div className="min-w-0 sm:col-span-2">
        <label className="label" htmlFor="promote-suggest-note">Why it fits (optional)</label>
        <textarea
          id="promote-suggest-note"
          className="input min-h-[4.5rem]"
          value={note}
          maxLength={PROMOTE_LIMITS.suggestionNoteMax}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm font-semibold text-destructive sm:col-span-2">{error}</p>
      )}
      {done && (
        <p role="status" className="text-sm font-semibold text-success sm:col-span-2">
          Sent. It shows as waiting below until someone has checked it.
        </p>
      )}
      <div className="sm:col-span-2">
        <button type="submit" className="btn-secondary btn-sm" disabled={busy}>
          <Send className="h-4 w-4" aria-hidden /> Suggest this place
        </button>
      </div>
    </form>
  );
}
