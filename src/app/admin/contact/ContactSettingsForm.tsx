"use client";
import { useState } from "react";
import { CONTACT_EMAIL_RE, CONTACT_PHONE_RE } from "@/lib/legal/contact";

type Settings = { supportEmail: string | null; supportPhone: string | null; postalAddress: string | null };

/** The same shapes 284's CHECKs enforce, as messages rather than a `23514`. */
function problems(d: { email: string; phone: string; address: string }): string[] {
  const out: string[] = [];
  const email = d.email.trim();
  const phone = d.phone.trim();
  const address = d.address.trim();
  if (email && (email.length < 6 || !CONTACT_EMAIL_RE.test(email))) out.push("The email must be a single address such as help@example.in.");
  if (phone && !CONTACT_PHONE_RE.test(phone.replace(/\s+/g, " "))) out.push("The phone is digits, spaces or hyphens, optionally starting with +.");
  if (address && (address.length < 10 || address.length > 400)) out.push("The postal address is 10 to 400 characters.");
  return out;
}

export default function ContactSettingsForm({ initial, fallbackEmail }: { initial: Settings; fallbackEmail: string }) {
  const [email, setEmail] = useState(initial.supportEmail ?? "");
  const [phone, setPhone] = useState(initial.supportPhone ?? "");
  const [address, setAddress] = useState(initial.postalAddress ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const issues = problems({ email, phone, address });
  const canSave = reason.trim().length >= 3 && issues.length === 0 && !busy;

  async function save() {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/contact-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supportEmail: email, supportPhone: phone, postalAddress: address, reason }),
      });
      const j = await res.json();
      if (j.ok) {
        setEmail(j.data?.supportEmail ?? "");
        setPhone(j.data?.supportPhone ?? "");
        setAddress(j.data?.postalAddress ?? "");
        setResult({ ok: true, message: "Saved. The contact page shows it on its next load." });
      } else {
        setResult({ ok: false, message: j.error?.message ?? "Could not save." });
      }
    } catch {
      setResult({ ok: false, message: "Could not reach the server." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl py-8">
      <h1 className="text-2xl font-bold">Contact details</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        What the public contact page shows. Only lines that are filled in appear there, and nothing needs a
        deploy. Leave a field empty to remove that line. With no email set, the page shows{" "}
        <code>{fallbackEmail}</code>, the built-in support address.
      </p>

      <div className="card mt-6 grid gap-4 p-5">
        <div>
          <label className="label" htmlFor="contact-email">Support email</label>
          <input id="contact-email" className="input mt-1" type="email" autoComplete="off"
            value={email} placeholder={fallbackEmail} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="contact-phone">Support phone</label>
          <input id="contact-phone" className="input mt-1" type="tel" autoComplete="off"
            value={phone} placeholder="+91 00000 00000" onChange={(e) => setPhone(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="contact-address">Postal address</label>
          <textarea id="contact-address" className="input mt-1 min-h-24" rows={3}
            value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        {issues.length > 0 && (
          <ul className="text-sm font-medium text-destructive">
            {issues.map((i) => <li key={i}>{i}</li>)}
          </ul>
        )}
        <div>
          <label className="label" htmlFor="contact-reason">Audit reason</label>
          <input id="contact-reason" className="input mt-1" value={reason}
            placeholder="Publishing the support line for launch" onChange={(e) => setReason(e.target.value)} />
          <p className="mt-1 text-xs text-muted-foreground">Required, and recorded against the change with who made it.</p>
        </div>
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={!canSave} onClick={() => void save()}>
            {busy ? "Saving…" : "Save contact details"}
          </button>
          {result && (
            <span role="status" className={`text-sm font-semibold ${result.ok ? "text-emerald-700" : "text-destructive"}`}>
              {result.message}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
