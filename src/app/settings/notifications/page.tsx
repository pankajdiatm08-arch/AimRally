import Link from "next/link";
import { Bell, Lock } from "lucide-react";
import BackLink from "@/components/common/BackLink";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";
import { requireAuth } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { LOCKED_CATEGORIES } from "@/lib/notifications/types";
import PreferencesForm from "./PreferencesForm";

export const metadata = { title: "Notification settings" };
// Reads `enableOptionalNotifications` (279), which toggles at runtime: never baked in.
export const dynamic = "force-dynamic";

export default async function NotificationSettings() {
  const guard = await requireAuth();

  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">{guard.message}</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const [preferences, optionalOn] = await Promise.all([
    store().notifications.preferences(guard.identity.userId),
    // 279: the admin's switch for every optional notification. Off, the
    // person's choices below are kept but nothing optional is sent, and the
    // page must say so rather than look like their own choice.
    isEnabled("enableOptionalNotifications"),
  ]);

  return (
    <div className="mx-auto max-w-2xl py-4">
      {/* Settings are reached from several places, so "back" names a place
          rather than trusting history: somebody who followed a link from an
          email has nothing to go back to. */}
      <PageHeader
        back={<BackLink href="/progress" label="Back to your progress" />}
        tone="calm"
        icon={Bell}
        eyebrow="Settings"
        title="Notifications"
        description="We message you on WhatsApp first, and by email if that doesn't get through."
      />

      <SectionPanel tone="brand">
        <PreferencesForm initial={preferences} optionalSwitchedOffForEveryone={!optionalOn} />
      </SectionPanel>

      {/*
        Transactional notices are shown, locked, WITH the reason. Hiding
        them would be indistinguishable from silently ignoring a setting —
        and Feature 26 scenario 3 requires that the user can see these are
        always sent.

        ⚠️  WORDED FROM THE READER'S SIDE, NOT OURS. The label says "Always
            sent", not "cannot be switched off". The requirement is that the
            person KNOWS these arrive — which "always sent" satisfies — and
            it does so without narrating a switch we are refusing them.
      */}
      <SectionPanel tone="success" icon={Lock} title="Always on" description="These always reach you. They carry money and commitments you have already made." className="mt-5">
        <ul className="space-y-3">
          {LOCKED_CATEGORIES.map((c) => (
            <li key={c.key} className="card border-l-4 border-l-primary bg-card p-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-bold">{c.label}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{c.description}</p>
                </div>
                {/* A chip with a lock: the grey pill this replaced was the
                    easiest thing on the page to miss. 9 Oct: brand tint and
                    brand ink, so the locked state is a word, an icon AND a
                    colour, never the colour alone. */}
                <span
                  className="chip-brand shrink-0 py-1"
                  aria-hidden
                >
                  <Lock className="h-3.5 w-3.5" />
                  Locked
                </span>
              </div>

              <div className="mt-4 flex items-center gap-3">
                <input
                  type="checkbox"
                  checked
                  disabled
                  readOnly
                  id={`locked-${c.key}`}
                  aria-describedby={`locked-${c.key}-why`}
                  className="h-5 w-5 accent-brand"
                />
                {/*
                  "On, and cannot be switched off" → "Always sent".

                  Same fact, told from the reader's side. "Cannot be switched
                  off" describes a control being denied and borrows our
                  switch vocabulary to do it; "Always sent" describes what
                  happens to them. The row is still visibly locked — checked,
                  disabled, under an "Always on" heading, with the reason
                  underneath — so nothing is hidden and no setting is being
                  silently ignored.
                */}
                <label htmlFor={`locked-${c.key}`} className="text-sm font-semibold text-foreground">
                  Always sent
                </label>
              </div>

              <p id={`locked-${c.key}-why`} className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {c.lockedReason}
              </p>
            </li>
          ))}
        </ul>
      </SectionPanel>
    </div>
  );
}
