"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";

type Envelope = { ok: true } | { ok: false; error?: { message?: string } };

export default function PayoutOnboardingActions({ id }: { id: string }) {
  const router = useRouter(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null);
    const form = new FormData(event.currentTarget); const action = String(form.get("action") ?? "");
    const response = await fetch(`/api/admin/payout-onboarding/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, gatewayAccountRef: String(form.get("gatewayAccountRef") ?? "").trim() || null, kycStatus: String(form.get("kycStatus") ?? "").trim() || null, note: form.get("note") }) });
    const body = await response.json() as Envelope;
    if (!response.ok || !body.ok) setError(!body.ok ? body.error?.message || "Update failed." : "Update failed."); else router.refresh();
    setBusy(false);
  }
  return <form onSubmit={submit} className="mt-4 grid gap-3 rounded-xl border border-slate-200 bg-muted p-4 lg:grid-cols-2">
    <div><label className="label" htmlFor={`po-action-${id}`}>Action</label><select id={`po-action-${id}`} name="action" className="input"><option value="awaiting_provider">Mark sent to Razorpay</option><option value="link">Record linked account</option><option value="reject">Reject / return for correction</option></select></div>
    <div><label className="label" htmlFor={`po-ref-${id}`}>Razorpay linked-account ID</label><input id={`po-ref-${id}`} name="gatewayAccountRef" className="input" placeholder="acc_… (required only when linking)" autoComplete="off" /></div>
    <div><label className="label" htmlFor={`po-kyc-${id}`}>Provider KYC status</label><select id={`po-kyc-${id}`} name="kycStatus" className="input" defaultValue="pending"><option value="pending">Pending</option><option value="verified">Verified</option><option value="rejected">Rejected</option></select></div>
    <div><label className="label" htmlFor={`po-note-${id}`}>Audit note</label><input id={`po-note-${id}`} name="note" className="input" minLength={5} maxLength={1200} required placeholder="Dashboard action and evidence checked" /></div>
    <button className="btn-primary lg:w-fit" disabled={busy}>{busy ? "Saving…" : "Update onboarding"}</button>{error && <p role="alert" className="text-sm text-destructive lg:col-span-2">{error}</p>}
  </form>;
}
