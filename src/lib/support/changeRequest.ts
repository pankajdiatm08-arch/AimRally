/**
 * "Need to change something you can't edit here?" — a link from a class's
 * manage page or a pool's page to the support form, PRE-FILLED with what the
 * request is about. Behind `enableChangeRequestLink` (259, ships OFF).
 *
 * ⚠️  NOT AN ADMIN EDIT QUEUE (owner question, 9 Oct 2026: "will that add
 *     unnecessary overhead on admin?"). Decided: yes, a general queue would,
 *     and it would put staff in the wrong seat —
 *       · a change that affects people who paid (time, price, parts, seats)
 *         is theirs to accept or be refunded for, through reschedule and
 *         cancel, not staff's to approve;
 *       · locked things (a verified title, a delivered mark, refund terms
 *         after a sale) are locked so nobody edits them casually, staff
 *         included, and have their own reviewed admin paths;
 *       · ordinary edits are self-serve.
 *     What is left is rare, and goes where staff already work: the support
 *     centre (035), with the entity attached so nobody has to ask "which
 *     class?". No new inbox, no new authority.
 *
 * Only an id travels in the URL. The page looks the title up through the
 * viewer's own RLS, so a crafted link never reveals a class they cannot see.
 */
export type ChangeRequestKind = "class" | "pool";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function changeRequestHref(kind: ChangeRequestKind, id: string): string {
  return `/support?change=${kind}&ref=${encodeURIComponent(id)}`;
}

/** The validated request in `/support?change=…&ref=…`, or null for anything else. */
export function parseChangeRequest(params: { change?: string | string[]; ref?: string | string[] }):
  { kind: ChangeRequestKind; id: string } | null {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const kind = one(params.change);
  const id = one(params.ref)?.trim();
  if ((kind !== "class" && kind !== "pool") || !id || !UUID.test(id)) return null;
  return { kind, id: id.toLowerCase() };
}

/** What the form starts with. Subject capped at the schema's 160. */
export function changeRequestPrefill(kind: ChangeRequestKind, id: string, title: string) {
  const what = kind === "class" ? "class" : "learning pool";
  return {
    category: (kind === "class" ? "class" : "general") as "class" | "general",
    subject: `Change request: ${title}`.slice(0, 160),
    message: `About this ${what}: ${title}\n\nWhat I want to change:\n\nWhy it needs changing:\n`,
    context: { changeRequest: { kind, id } },
  };
}
