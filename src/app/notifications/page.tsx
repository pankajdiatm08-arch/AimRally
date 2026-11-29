import Link from "next/link";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { notificationHref } from "@/lib/notifications/href";
import { renderTemplate } from "@/lib/notifications/templates";
import { paidSessionIdsFor, payloadWithSeatState } from "@/lib/notifications/seatState";
import type { NotificationEventType } from "@/lib/notifications/types";
import NotificationsList from "./NotificationsList";
import { Bell } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import SectionPanel from "@/components/layout/SectionPanel";

export const metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

const PAGE_SIZE = 30;

export default async function NotificationsPage() {
  const identity = await getIdentity();

  if (!identity) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Sign in required</h1>
        <p className="mt-2 text-sm text-muted-foreground">Your notifications are private to you.</p>
        <Link href="/login" className="btn-primary mt-5 inline-flex">Sign in</Link>
      </div>
    );
  }

  const records = await store().notifications.list(identity.userId, PAGE_SIZE, 0);

  // A "pay to confirm your seat" notice must stop asking once the seat is
  // paid for. The stored payload cannot know — see `seatState.ts`.
  const paidSessionIds = await paidSessionIdsFor(identity.userId, records);

  const initial = records.map((n) => {
    const eventType = n.eventType as NotificationEventType;
    const message = renderTemplate(eventType, payloadWithSeatState(n, paidSessionIds));
    return {
      id: n.id,
      eventType: n.eventType,
      subject: message.subject,
      body: message.body,
      // The template may override the event's default — a confirmed class
      // that still needs paying for is "Action needed", not "Done".
      tone: message.tone ?? null,
      read: n.readAt !== null,
      createdAt: n.createdAt,
      href: notificationHref(eventType, n.entityId),
    };
  });

  return (
    <div className="mx-auto max-w-2xl py-6">
      <PageHeader tone="calm" icon={Bell} eyebrow="Notifications" title="All notifications"
        description="Everything we have told you, newest first. Unread ones are marked." />
      <SectionPanel tone="brand">
        <NotificationsList initial={initial} pageSize={PAGE_SIZE} />
      </SectionPanel>
    </div>
  );
}
