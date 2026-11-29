"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CirclePlus, Plug, Send } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";
import SheetSelect from "@/components/ui/SheetSelect";
import type { InstitutionIntegration, IntegrationOutboxItem } from "@/lib/db";

const EVENTS = [
  ["cohort.member_activated", "Member accepted the cohort"],
  ["cohort.session_attached", "Class attached to the cohort"],
  ["attendance.recorded", "Attendance recorded"],
  ["certificate.issued", "Certificate issued"],
  ["recording.published", "Recording published"],
] as const;

const EVENT_LABEL: Record<string, string> = Object.fromEntries(EVENTS);

const OUTBOX_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  processing: "Sending",
  delivered: "Delivered",
  failed: "Failed, will retry",
  dead: "Stopped retrying",
};
// Delivered is the good outcome; a failure is a SOLID red chip as well as
// words. Pending and sending are neutral facts.
const OUTBOX_STATUS_CHIP: Record<string, string> = {
  pending: "chip",
  processing: "chip",
  delivered: "chip-success",
  failed: "chip border-transparent bg-destructive text-destructive-foreground",
  dead: "chip border-transparent bg-destructive text-destructive-foreground",
};

export default function ConnectorConsole({
  institutionId,
  integrations,
  outbox,
}: {
  institutionId: string;
  integrations: InstitutionIntegration[];
  outbox: IntegrationOutboxItem[];
}) {
  const router = useRouter();
  const [kind, setKind] = useState<"signed_webhook" | "csv_export">("signed_webhook");
  const [displayName, setDisplayName] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [secretKeyRef, setSecretKeyRef] = useState("");
  const [eventTypes, setEventTypes] = useState<string[]>(EVENTS.map(([key]) => key));
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function create() {
    setBusy("create"); setMessage(""); setError("");
    try {
      const res = await fetch(`/api/institutions/${institutionId}/integrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          displayName,
          endpointUrl: kind === "signed_webhook" ? endpointUrl : null,
          secretKeyRef: kind === "signed_webhook" ? secretKeyRef.toUpperCase() : null,
          eventTypes,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save the connector.");
      setDisplayName(""); setEndpointUrl(""); setSecretKeyRef("");
      setMessage("Connector saved and paused. Check it, then enable it.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save the connector.");
    } finally { setBusy(""); }
  }

  async function setEnabled(integrationId: string, enabled: boolean) {
    setBusy(integrationId); setMessage(""); setError("");
    try {
      const res = await fetch(`/api/institutions/${institutionId}/integrations`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ integrationId, enabled }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not change the connector.");
      setMessage(enabled ? "Connector enabled." : "Connector paused. Waiting events are kept.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not change the connector.");
    } finally { setBusy(""); }
  }

  async function queueTest(integrationId: string) {
    setBusy(`test:${integrationId}`); setMessage(""); setError("");
    try {
      const res = await fetch(`/api/institutions/${institutionId}/integrations/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ integrationId }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not queue the test event.");
      setMessage("Test event queued. It will be signed and delivered shortly.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not queue the test event.");
    } finally { setBusy(""); }
  }

  return (
    <div className="space-y-8">
      {(message || error) && (
        <p role={error ? "alert" : "status"} className={error ? "notice-error" : "notice-info"}>
          {error || message}
        </p>
      )}

      {/* 9 Oct colour pass: each section is a brand SectionPanel with its
          form, list or table as a white card on it. */}
      <SectionPanel
        tone="brand"
        icon={CirclePlus}
        title="Add a connector"
        description="Webhooks are signed and retried if they fail. CSV export is a manual download. No secret is stored here."
      >
        <div className="card p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          {/* A bottom sheet on a phone, the native select from 640px up
              (SheetSelect). The label sits beside it rather than around it:
              the sheet's button and radios must not be inside another label. */}
          <div className="label">
            <label htmlFor="connector-kind">Connector type</label>
            <SheetSelect id="connector-kind" label="Connector type" className="mt-1" value={kind} onValueChange={(next) => setKind(next as typeof kind)} groups={[{ options: [{ value: "signed_webhook", label: "Signed webhook" }, { value: "csv_export", label: "Private CSV export" }] }]} />
          </div>
          <label className="label" htmlFor="connector-name">
            Display name
            <input id="connector-name" className="input mt-1" value={displayName} maxLength={120} onChange={(e) => setDisplayName(e.target.value)} placeholder="College LMS production" />
          </label>
          {kind === "signed_webhook" && (
            <>
              <label className="label sm:col-span-2" htmlFor="connector-endpoint">
                HTTPS endpoint
                <input id="connector-endpoint" className="input mt-1" type="url" value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} placeholder="https://lms.example.edu/api/learning-events" />
              </label>
              {/* No CSS text transform: the value is upper-cased as it is typed
                  (an environment-variable suffix is a genuine code), so the
                  transform only ever restated it. */}
              <label className="label sm:col-span-2" htmlFor="connector-secret-ref">
                Secret reference
                <input id="connector-secret-ref" className="input mt-1 font-mono" value={secretKeyRef} onChange={(e) => setSecretKeyRef(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ""))} placeholder="COLLEGE_PROD" />
                <span className="mt-1 block text-sm font-normal text-muted-foreground">
                  Production reads <code>LMS_INTEGRATION_SECRET_{secretKeyRef || "COLLEGE_PROD"}</code>. The value itself is never stored here.
                </span>
              </label>
            </>
          )}
        </div>

        <fieldset className="mt-5">
          <legend className="text-sm font-semibold">Events</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {EVENTS.map(([key, label]) => (
              <label key={key} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={eventTypes.includes(key)}
                  onChange={(e) => setEventTypes((current) => e.target.checked ? [...current, key] : current.filter((x) => x !== key))}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <button type="button" className="btn-primary mt-5" disabled={busy === "create" || !displayName.trim() || eventTypes.length === 0} onClick={() => void create()}>
          {busy === "create" ? "Saving…" : "Save connector"}
        </button>
        </div>
      </SectionPanel>

      <SectionPanel
        tone="brand"
        icon={Plug}
        title="Configured connectors"
        description="New and edited connectors start paused."
        actions={<a href={`/api/institutions/${institutionId}/integrations/export`} className="btn-ghost text-sm">Download current CSV</a>}
      >
        {integrations.length === 0 ? (
          <div className="card p-5 text-sm">
            <p className="font-semibold">No connectors configured.</p>
            <p className="mt-1 text-foreground">
              A connector sends attendance, certificates and recordings to your own system, for example a signed webhook to your college LMS. Add one above.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {integrations.map((integration) => (
              <li key={integration.integrationId} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="font-bold">{integration.displayName}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {integration.kind === "signed_webhook" ? integration.endpointUrl : "Private CSV export"}
                    </p>
                    {integration.kind === "signed_webhook" && (
                      <p className="mt-1 text-xs text-muted-foreground">Secret reference: {integration.secretKeyRef}</p>
                    )}
                  </div>
                  {/* The two badge classes this used were never defined in the
                      stylesheet, so the state rendered as bare text. */}
                  <span className={integration.enabled ? "chip-success" : "chip"}>{integration.enabled ? "Enabled" : "Paused"}</span>
                </div>
                {/* The events by their readable names, as the form lists them,
                    not the dotted keys joined with "·". */}
                <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Events sent">
                  {integration.eventTypes.map((key) => (
                    <li key={key} className="chip">{EVENT_LABEL[key] ?? key}</li>
                  ))}
                </ul>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className={integration.enabled ? "btn-ghost text-sm" : "btn-primary text-sm"} disabled={busy === integration.integrationId} onClick={() => void setEnabled(integration.integrationId, !integration.enabled)}>
                    {integration.enabled ? "Pause" : "Enable"}
                  </button>
                  {integration.kind === "signed_webhook" && (
                    <button type="button" className="btn-ghost text-sm" disabled={busy === `test:${integration.integrationId}`} onClick={() => void queueTest(integration.integrationId)}>
                      {busy === `test:${integration.integrationId}` ? "Queueing…" : "Queue test event"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionPanel>

      <SectionPanel
        tone="brand"
        icon={Send}
        title="Delivery outbox"
        description="Failed deliveries retry automatically and never undo anything in a class."
      >
        {outbox.length === 0 ? (
          <div className="card p-5 text-sm">
            <p className="font-semibold">No connector events yet.</p>
            <p className="mt-1 text-foreground">
              Each event sent to a connector appears here with its delivery status. Queue a test event on a webhook to see the first one.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="min-w-full text-left text-sm">
              {/* A brand-tint header row, not grey. */}
              <thead className="bg-accent text-sm font-semibold text-accent-foreground">
                <tr><th className="p-3">Event</th><th className="p-3">Connector</th><th className="p-3">Status</th><th className="p-3">Attempts</th><th className="p-3">Created</th></tr>
              </thead>
              <tbody>
                {outbox.map((event) => (
                  <tr key={event.eventId} className="border-t border-border align-top">
                    <td className="p-3"><strong>{event.eventType}</strong><span className="block text-xs text-muted-foreground">{event.entityType}:{event.entityId}</span>{event.lastError && <span className="mt-1 block max-w-md text-xs text-destructive">{event.lastError}</span>}</td>
                    <td className="p-3">{event.integrationName}</td>
                    <td className="p-3"><span className={OUTBOX_STATUS_CHIP[event.status] ?? "chip"}>{OUTBOX_STATUS_LABEL[event.status] ?? event.status}</span></td>
                    <td className="p-3">{event.attempts}</td>
                    <td className="p-3 whitespace-nowrap">{new Date(event.createdAt).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionPanel>
    </div>
  );
}
