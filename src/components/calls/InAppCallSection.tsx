/**
 * The one line the class page mounts: `<InAppCallSection sessionId={…} />`.
 *
 * Renders NOTHING — and makes no query beyond the already-cached flag read —
 * when `enableInAppCalls` is off, when nobody is signed in, or when this
 * person has no call relationship to the class. A learner whose seat is not
 * confirmed (an unpaid checkout, a refund, a withdrawal) sees no button at
 * all, rather than a button that refuses.
 *
 * Fails quiet: a class page must never break because of an optional call
 * section, so any error here simply leaves it out.
 */
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { callTargets } from "@/lib/calls/service";
import ClassCallPanel from "./ClassCallPanel";

export default async function InAppCallSection({ sessionId }: { sessionId: string }) {
  if (!(await isEnabled("enableInAppCalls"))) return null;
  const identity = await getIdentity();
  if (!identity) return null;

  const targets = await callTargets(sessionId).catch(() => null);
  if (!targets || !targets.enabled || targets.side === null) return null;

  if (targets.side === "learner" && !targets.eligible) return null;
  if (targets.side === "partner" && targets.reason !== null && targets.reason !== "partner_calls_off") return null;

  return <ClassCallPanel sessionId={sessionId} targets={targets} />;
}
