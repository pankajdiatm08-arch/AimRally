import Link from "next/link";
import BackLink from "@/components/common/BackLink";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { adminFiltersSchema } from "@/lib/promote/schemas";
import {
  ADMIN_STATE_FILTERS,
  KIND_LABELS,
  PROMOTE_FLAG,
  PROMOTE_LANGUAGES,
  PROMOTION_KINDS,
} from "@/lib/promote/vocabulary";
import PromotionChannelsConsole from "./PromotionChannelsConsole";

export const dynamic = "force-dynamic";
export const metadata = { title: "Promotion channels" };

/**
 * 228 — the staff catalog of public places organisers may share a pool in,
 * and the queue of places organisers have suggested.
 *
 * ⚠️  `requireScope("platform")`, not `requireAdmin()`. Postgres checks the
 *     same scope inside every function this page reaches.
 *
 * ⚠️  NOT GATED ON THE FLAG, like /admin/faq-review: the catalog is built
 *     BEFORE organisers are switched on, and switching the feature off must
 *     not remove the screen for suggestions already waiting. The page says
 *     plainly whether organisers can currently see it.
 */
type Search = Promise<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined): string | undefined => {
  const v = Array.isArray(value) ? value[0] : value;
  return v ? v : undefined;
};

const STATE_LABELS: Record<(typeof ADMIN_STATE_FILTERS)[number], string> = {
  all: "Everything",
  pending: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
  active: "Listed now",
  inactive: "Switched off",
};

export default async function AdminPromotionChannelsPage({ searchParams }: { searchParams: Search }) {
  const guard = await requireScope("platform");
  if (!guard.ok) {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-bold">Platform access required</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {guard.status === 401
            ? "Sign in with a staff account to see this page."
            : "This page is for platform staff with the platform scope."}
        </p>
        <Link href={guard.status === 401 ? "/login" : "/"} className="btn-secondary mt-5 inline-flex">
          {guard.status === 401 ? "Sign in" : "Back to the app"}
        </Link>
      </div>
    );
  }

  const sp = await searchParams;
  const parsed = adminFiltersSchema.safeParse({
    kind: first(sp.kind),
    vertical: first(sp.vertical),
    language: first(sp.language),
    state: first(sp.state),
  });
  const filters = parsed.success ? parsed.data : {};

  const data = store();
  const [list, verticals, flags] = await Promise.all([
    data.promote.adminList(filters),
    data.config.listVerticals(true),
    data.config.listFlags().catch(() => []),
  ]);
  const flag = flags.find((f) => f.key === PROMOTE_FLAG);
  const audience = (value: boolean | null | undefined) =>
    value === null || value === undefined ? (flag?.rollout === "all" ? "on (follows the master)" : "off") : value ? "on" : "off";
  const flagLine = !flag
    ? "The Promote switch was not found."
    : flag.rollout === "none"
      ? "Organisers cannot see this list yet: Promote is switched off for everyone."
      : flag.rollout === "listed"
        ? "Promote is on only for the people named on the flag."
        : `Promote is on — learners ${audience(flag.learnerEnabled)}, partners ${audience(flag.mentorEnabled)}, signed out ${audience(flag.anonymousEnabled)}.`;

  return (
    <div className="space-y-6 py-6">
      <BackLink href="/admin" label="Back to admin" />
      <div>
        <p className="eyebrow">Discovery</p>
        <h1 className="mt-1 text-2xl font-bold">Promotion channels</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Public places an organiser may share a pool in, matched by track and language. Links
          only: the platform never posts, never reads a member list and never signs in anywhere.
          A suggestion from an organiser is invisible to everyone else until it is approved here.
        </p>
        <p className="mt-2 max-w-2xl rounded-xl border border-border bg-muted/40 p-3 text-sm" data-testid="promote-admin-flag">
          {flagLine}{" "}
          <Link href="/admin/flags" className="font-semibold underline">Feature flags</Link>
          {" · "}
          <Link href="/admin/promotion-channels/facts" className="font-semibold underline">Place facts</Link>
        </p>
      </div>

      <form method="get" className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" aria-label="Filter places">
        <div>
          <label className="label" htmlFor="pc-filter-kind">Kind</label>
          <select id="pc-filter-kind" name="kind" className="input" defaultValue={filters.kind ?? ""}>
            <option value="">All kinds</option>
            {PROMOTION_KINDS.map((k) => (
              <option key={k} value={k}>{KIND_LABELS[k]}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pc-filter-vertical">Track</label>
          <select id="pc-filter-vertical" name="vertical" className="input" defaultValue={filters.vertical ?? ""}>
            <option value="">All tracks</option>
            {verticals.map((v) => (
              <option key={v.key} value={v.key}>{v.label}{v.enabled ? "" : " (not live)"}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pc-filter-language">Language</label>
          <select id="pc-filter-language" name="language" className="input" defaultValue={filters.language ?? ""}>
            <option value="">Any language</option>
            {PROMOTE_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="pc-filter-state">State</label>
          <select id="pc-filter-state" name="state" className="input" defaultValue={filters.state ?? "all"}>
            {ADMIN_STATE_FILTERS.map((s) => (
              <option key={s} value={s}>{STATE_LABELS[s]}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="btn-primary btn-sm">Apply</button>
          <Link href="/admin/promotion-channels" className="btn-ghost btn-sm">Clear</Link>
        </div>
      </form>

      <PromotionChannelsConsole
        channels={list.channels}
        pendingCount={list.pendingCount}
        verticals={verticals.map((v) => ({ key: v.key, label: v.label, enabled: v.enabled }))}
      />
    </div>
  );
}
