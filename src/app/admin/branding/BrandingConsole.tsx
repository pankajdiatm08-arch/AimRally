"use client";
import { useEffect, useRef, useState } from "react";
import {
  BRANDING_KEYS, contrastRatio, validateBrandingValue, type BrandingKeySpec,
} from "@/lib/branding/runtime";

type SaveState = { key: string; message: string; ok: boolean } | null;

export default function BrandingConsole({ flagOn }: { flagOn: boolean }) {
  /** What is STORED. Empty string means "not overridden". */
  const [stored, setStored] = useState<Record<string, string>>({});
  /** What is in the inputs. Separate, so "Reset" is possible without a reload. */
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<SaveState>(null);
  const [loaded, setLoaded] = useState(false);

  /**
   * ⚠️  TYPING BEFORE THIS FETCH LANDED USED TO BE SILENTLY DISCARDED.
   *
   *     The effect below seeds the inputs from the server. It used to call
   *     `setDraft(values)` unconditionally — so anything typed between the
   *     page becoming interactive and the fetch resolving was overwritten,
   *     with no message and no visible cause. The field simply emptied.
   *
   *     On a fast load the fetch wins the race and nobody sees it. It is a
   *     real defect for anyone on a slow connection, and it was REPRODUCED
   *     here: type a name, wait, and at ~3.5s the input resets to "" while
   *     the audit-reason field (plain local state, never seeded) keeps its
   *     text. That asymmetry is the fingerprint.
   *
   *     Worse than losing the text: the Save button reads `draft`, so an
   *     admin who typed a new name and pressed Save a moment later would
   *     have saved the OLD value believing they had changed it.
   *
   *     `touched` is a ref rather than state because the effect must read it
   *     at RESOLUTION time; a state value would be captured at mount and be
   *     false forever.
   */
  const touched = useRef(false);

  useEffect(() => {
    void fetch("/api/admin/branding")
      .then((r) => r.json())
      .then((j) => {
        if (!j.ok) return;
        const values = (j.data?.values ?? {}) as Record<string, string>;
        // `stored` is what the server holds and is always safe to update —
        // it drives the "overridden" badges, not the inputs.
        setStored(values);
        // The inputs belong to whoever is typing in them.
        if (!touched.current) setDraft(values);
      })
      .finally(() => setLoaded(true));
  }, []);

  async function save(key: string, value: string | null) {
    setBusy(key);
    setSaved(null);
    try {
      const res = await fetch("/api/admin/branding", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value, reason }),
      });
      const j = await res.json();
      if (j.ok) {
        const next = { ...stored };
        if (value === null || value.trim() === "") { delete next[key]; setDraft((d) => ({ ...d, [key]: "" })); }
        else next[key] = value.trim();
        setStored(next);
        setSaved({ key, ok: true, message: j.data?.cleared ? "Cleared — using the built-in value." : "Saved." });
      } else {
        setSaved({ key, ok: false, message: j.error?.message ?? "Could not save." });
      }
    } catch {
      setSaved({ key, ok: false, message: "Could not reach the server." });
    } finally {
      setBusy(null);
    }
  }

  const effective = (spec: BrandingKeySpec) => stored[spec.key] ?? spec.fallback;
  const bodyContrast = contrastRatio(effective(BRANDING_KEYS.find((s) => s.key === "theme.background")!),
                                     effective(BRANDING_KEYS.find((s) => s.key === "theme.foreground")!));

  const canSave = reason.trim().length >= 3;
  const themeKeys = BRANDING_KEYS.filter((s) => s.kind === "theme");
  const textKeys = BRANDING_KEYS.filter((s) => s.kind !== "theme");

  return (
    <div className="mx-auto max-w-4xl py-8">
      <h1 className="text-2xl font-bold">Brand and theme</h1>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        Change the product name, slogan, logo and palette without a deploy. Each field saves on its own
        and writes an audit row. Leaving a field empty means the built-in value is used.
      </p>

      {!flagOn && (
        <div className="notice-warning mt-5 text-sm">
          <strong>Not live yet.</strong> <code>enableRuntimeBranding</code> is switched off, so visitors see the
          built-in brand no matter what is saved here. Values are kept, so you can prepare a change and switch
          it on afterwards — and switching it back off is the fastest way to undo one.{" "}
          <a className="underline" href="/admin/flags">Open feature flags</a>
        </div>
      )}

      <div className="notice-info mt-5 text-sm">
        <strong>Two things worth knowing.</strong> A change reaches an open tab on its next navigation, not in
        place — allow about five seconds plus a refresh. And colours apply to <em>light mode only</em>: dark mode
        keeps its own hand-tuned palette, because reusing light values there destroys the contrast ratios.
      </div>

      {/* ── Text ─────────────────────────────────────────────────────────── */}
      <h2 className="mt-8 text-lg font-bold">Wording and logo</h2>
      <div className="mt-3 grid gap-4">
        {textKeys.map((spec) => {
          const value = draft[spec.key] ?? "";
          const verdict = validateBrandingValue(spec.key, value);
          const overridden = Boolean(stored[spec.key]);
          return (
            <div key={spec.key} className="card p-4">
              <label className="label" htmlFor={`brand-${spec.key}`}>{spec.label}</label>
              <input
                id={`brand-${spec.key}`}
                className="input mt-1"
                data-branding-key={spec.key}
                value={value}
                placeholder={spec.fallback || "Not set"}
                onChange={(e) => { touched.current = true; setDraft((d) => ({ ...d, [spec.key]: e.target.value })); }}
              />
              <p className="mt-1 text-xs text-muted-foreground">{spec.help}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                <code>{spec.key}</code>
                {" · "}
                {overridden
                  ? <span data-branding-state="overridden">changed from the built-in value</span>
                  : <span data-branding-state="default">using the built-in value</span>}
              </p>
              {!verdict.ok && <p className="mt-1 text-xs font-medium text-destructive">{verdict.message}</p>}
              <div className="mt-3 flex items-center gap-2">
                {/*
                  `data-branding-save` / `-clear` are test hooks, and they
                  replaced an xpath walk from the input up to its enclosing
                  card. That walk worked and was still wrong: it depended on
                  the card's class name and on the button being the first
                  `button` inside it, so any layout change would break a
                  passing test for no product reason.
                */}
                <button
                  className="btn-primary"
                  data-branding-save={spec.key}
                  disabled={!canSave || !verdict.ok || busy === spec.key || value.trim() === (stored[spec.key] ?? "")}
                  onClick={() => void save(spec.key, value)}
                >
                  {busy === spec.key ? "Saving…" : "Save"}
                </button>
                {overridden && (
                  <button
                    className="btn-ghost"
                    data-branding-clear={spec.key}
                    disabled={!canSave || busy === spec.key}
                    onClick={() => void save(spec.key, null)}
                  >
                    Use built-in
                  </button>
                )}
                {saved?.key === spec.key && (
                  <span
                    role="status"
                    data-branding-saved={spec.key}
                    className={`text-sm font-semibold ${saved.ok ? "text-emerald-700" : "text-destructive"}`}
                  >
                    {saved.message}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Colour ───────────────────────────────────────────────────────── */}
      <h2 className="mt-8 text-lg font-bold">Colour</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Each colour is three numbers — hue, saturation, lightness — for example <code>245 63% 54%</code>.
        The swatch previews what you have typed before you save it.
      </p>

      {bodyContrast !== null && bodyContrast < 4.5 && (
        <div className="notice-warning mt-3 text-sm" data-branding-contrast="fail">
          <strong>Contrast is {bodyContrast}:1.</strong> Body text needs at least 4.5:1 against the background
          to be readable. Saving this would leave pages hard or impossible to read.
        </div>
      )}

      <div className="mt-3 grid gap-4 md:grid-cols-2">
        {themeKeys.map((spec) => {
          const value = draft[spec.key] ?? "";
          const verdict = validateBrandingValue(spec.key, value);
          const overridden = Boolean(stored[spec.key]);
          const previewable = value.trim() !== "" && verdict.ok;
          return (
            <div key={spec.key} className="card p-4">
              <label className="label" htmlFor={`brand-${spec.key}`}>{spec.label}</label>
              <div className="mt-1 flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-9 w-9 shrink-0 rounded-lg border border-border"
                  // Inline style rather than a token: this previews an
                  // UNSAVED value, so it cannot come from a CSS variable.
                  // Only ever a validated `H S% L%` triple.
                  style={{ background: previewable ? `hsl(${value.trim()})` : `hsl(${spec.fallback})` }}
                />
                <input
                  id={`brand-${spec.key}`}
                  className="input"
                  data-branding-key={spec.key}
                  inputMode="text"
                  value={value}
                  placeholder={spec.fallback}
                  onChange={(e) => { touched.current = true; setDraft((d) => ({ ...d, [spec.key]: e.target.value })); }}
                />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{spec.help}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                <code>{spec.key}</code>
                {" · "}
                {overridden
                  ? <span data-branding-state="overridden">changed</span>
                  : <span data-branding-state="default">built-in {spec.fallback}</span>}
              </p>
              {!verdict.ok && <p className="mt-1 text-xs font-medium text-destructive">{verdict.message}</p>}
              <div className="mt-3 flex items-center gap-2">
                {/*
                  `data-branding-save` / `-clear` are test hooks, and they
                  replaced an xpath walk from the input up to its enclosing
                  card. That walk worked and was still wrong: it depended on
                  the card's class name and on the button being the first
                  `button` inside it, so any layout change would break a
                  passing test for no product reason.
                */}
                <button
                  className="btn-primary"
                  data-branding-save={spec.key}
                  disabled={!canSave || !verdict.ok || busy === spec.key || value.trim() === (stored[spec.key] ?? "")}
                  onClick={() => void save(spec.key, value)}
                >
                  {busy === spec.key ? "Saving…" : "Save"}
                </button>
                {overridden && (
                  <button
                    className="btn-ghost"
                    data-branding-clear={spec.key}
                    disabled={!canSave || busy === spec.key}
                    onClick={() => void save(spec.key, null)}
                  >
                    Use built-in
                  </button>
                )}
                {saved?.key === spec.key && (
                  <span role="status" className={`text-sm font-semibold ${saved.ok ? "text-emerald-700" : "text-destructive"}`}>
                    {saved.message}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Reason ───────────────────────────────────────────────────────── */}
      <div className="card mt-8 p-4">
        <label className="label" htmlFor="brand-reason">Audit reason</label>
        <input
          id="brand-reason"
          className="input mt-1 max-w-xl"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="Rebrand approved 7 Sep / correcting the slogan typo"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Required, and recorded against every change with who made it. Renaming the product in production is
          exactly the kind of change that has to be attributable afterwards.
        </p>
        {!canSave && loaded && (
          <p className="mt-2 text-xs font-medium text-muted-foreground">Give a reason to enable saving.</p>
        )}
      </div>
    </div>
  );
}
