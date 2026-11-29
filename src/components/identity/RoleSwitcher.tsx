"use client";
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  ROLE SWITCHER
 * ═══════════════════════════════════════════════════════════════════════
 *  Three deliberate behaviours:
 *
 *  1. Renders NOTHING when the user holds a single role. No dead UI for
 *     the ~95% case.
 *  2. Shows PENDING roles greyed out with their status, so a learner who
 *     applied to mentor can see progress without being able to enter.
 *  3. Switching never signs the user out. It updates the server-side
 *     preference, sets a hint cookie, refreshes server components, and
 *     routes to that role's home.
 *
 *  Security: the cookie is a hint only. Server guards re-validate it
 *  against role_memberships on every request.
 *
 *  Built on Radix's DropdownMenu (via shadcn/ui) — the same swap as
 *  AdminNav, for the same reason: focus trapping and keyboard navigation
 *  come from the primitive rather than a hand-rolled open/close div.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, GraduationCap, Presentation, ShieldCheck } from "lucide-react";
import { signOutAndReload } from "@/lib/auth/browser";
import { useIdentity, type Role } from "@/contexts/IdentityContext";
import { cn } from "@/lib/utils";
import { useTerms } from "@/components/terminology/TerminologyProvider";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// Tokens, not Tailwind's `indigo-100/800` (the old violet palette, which a
// runtime rebrand could not reach) — 8 Oct.
const ACCENT: Record<Role, string> = {
  learner: "bg-accent text-accent-foreground border-primary/25",
  mentor: "bg-urgent/15 text-urgent border-urgent/30",
  admin: "bg-muted text-foreground border-border",
};

export function RoleBadge({ role, short = false }: { role: Role; short?: boolean }) {
  const terms=useTerms();
  // `short`: the last word of the partner term ("Partner"), for a phone
  // header where "Learning Partner" would push the product name out.
  const partner = short ? (terms.partner.split(" ").pop() ?? terms.partner) : terms.partner;
  const label:Record<Role,string>={learner:terms.learner,mentor:partner,admin:"Admin"};
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${ACCENT[role]}`}>
      {label[role]}
    </span>
  );
}

const ROLE_GLYPH: Record<Role, typeof GraduationCap> = {
  learner: GraduationCap,
  mentor: Presentation,
  admin: ShieldCheck,
};

/**
 * The same badge with an icon instead of the word, for the header on a narrow
 * screen. Same accent colours, so the role still reads at a glance.
 *
 * ⚠️  DECORATIVE ON PURPOSE (`aria-hidden`). The trigger's own `aria-label`
 *     already says "Switch role — currently <role>", and the open menu spells
 *     every role out, so an icon with a name of its own would be announced on
 *     top of that. The word returns from 640px up, where there is room for it.
 */
export function RoleGlyph({ role }: { role: Role }) {
  const Icon = ROLE_GLYPH[role];
  return (
    <span
      aria-hidden="true"
      className={`inline-grid h-6 w-6 place-items-center rounded-full border ${ACCENT[role]}`}
    >
      <Icon className="h-3.5 w-3.5" />
    </span>
  );
}

/**
 * Which role's AREA a path belongs to, or null for the shared product.
 *
 * ⚠️  PREFIX MATCHING ON THE SEGMENT, not `startsWith("/mentor")` — that
 *     would also claim `/mentors/<id>`, a PUBLIC partner profile that a
 *     learner reads while shopping. Labelling that page "Partner" would be
 *     the same lie in the opposite direction.
 */
export function areaRoleFor(pathname: string | null): Role | null {
  if (!pathname) return null;
  const segments = pathname.split("/").filter(Boolean);
  const first = segments[0];
  if (first === "mentor") return "mentor";
  if (first === "admin") return "admin";
  // A partner's screen under a SHARED prefix: `/sessions/<id>` is the class
  // page everyone reads, `/sessions/<id>/manage` is the teacher's alone. The
  // chip read "Learner" there for a dual-role partner (3 Oct 2026 review).
  if (first === "sessions" && segments[2] === "manage") return "mentor";
  return null;
}

export default function RoleSwitcher() {
  const { roles, activeRole, canSwitch, refresh } = useIdentity();
  const router = useRouter();
  const pathname = usePathname();
  const terms = useTerms();
  const [busy, setBusy] = useState(false);
  /* Same vocabulary as `RoleBadge`, lower-cased for mid-sentence use. */
  const roleWord: Record<Role, string> = {
    learner: terms.learnerLower,
    mentor: terms.partnerLower,
    admin: "admin",
  };

  // Single-role users see nothing at all.
  if (!canSwitch && !roles.some((r) => r.status === "pending")) return null;
  if (!activeRole) return null;

  /*
   * ⚠️  THE BADGE SAID "LEARNER" ON PARTNER-ONLY SCREENS.
   *
   *     Reported from a cross-device review, and reproduced on real
   *     Postgres: signed in as any dual-role persona, `/mentor/demand` and
   *     `/mentor/verify` both rendered correctly and the header chip read
   *     **Learner**. "What people want" — a partner's to-do list — above a
   *     badge claiming they were a learner.
   *
   *     Nothing was wrong with access. `requireRole(["mentor"])` validates
   *     against `role_memberships`, not the cookie, exactly as guards.ts
   *     intends — so the person really is allowed there. What was wrong was
   *     the LABEL: the chip reported the `active_role` cookie, which is a
   *     UI-mode preference and says nothing about the page you are on.
   *
   *     Reachable because partner nav links are gated on
   *     `activeRole === "mentor"` (correctly), so this happens on a DEEP
   *     LINK — a bookmark, the back button after switching, or a
   *     notification about a class of theirs. Not the common path, and not
   *     a rare one either.
   *
   * ⚠️  THE COOKIE IS NOT TOUCHED HERE. Rewriting a preference as a side
   *     effect of rendering a page would make a GET mutate state, and Next
   *     forbids setting a cookie during render anyway. The fix is that the
   *     badge describes WHERE YOU ARE; the menu still describes what your
   *     active mode is, and the check mark stays on it.
   *
   * ⚠️  ONLY WHEN THE ROLE IS REALLY HELD AND ACTIVE. A learner who somehow
   *     loads a partner URL must not be shown a Partner badge — that would
   *     invent a role, which is worse than mislabelling one.
   */
  const area = areaRoleFor(pathname);
  const areaHeld = area !== null && roles.some((r) => r.role === area && r.status === "active");
  const displayRole: Role = areaHeld && area !== null ? area : activeRole;
  const showingArea = displayRole !== activeRole;

  async function pick(role: Role) {
    if (role === activeRole || busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/roles/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const json = await res.json();
      if (json.ok) {
        await refresh();
        router.refresh();               // re-render server components
        router.push(json.data.redirectTo);
      }
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      await signOutAndReload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      {/*
        ⚠️  THE ACCESSIBLE NAME WAS JUST THE ROLE, WHICH IS AMBIGUOUS TO BOTH
            A SCREEN READER AND A TEST.

            The trigger rendered only `<RoleBadge>` plus a decorative chevron,
            so its accessible name was "Learner" — a button announced as a
            noun, with nothing saying it opens anything or changes anything.
            Someone hearing "Learner, button" cannot tell it switches role.

            It was also unfindable. Four buttons in this shell carry
            `aria-haspopup="menu"` (Explore, this, the compact variant, and
            "Open menu"), so the role-switching scenarios matched all four and
            failed on Playwright's strict-mode violation rather than on
            anything about switching.

            Naming it fixes both, and the `data-role-switcher` hook gives the
            steps something that does not depend on the label's wording — the
            wording is `terms`-driven and may legitimately change.
      */}
      <DropdownMenuTrigger
        // Still starts "Switch role" (the steps and journeys match on that);
        // the area/mode form is shorter, because a screen reader reads all of
        // it on every page (UI review UIR-…e4b1).
        aria-label={
          showingArea
            ? `Switch role — ${displayRole} area, ${activeRole} mode`
            : `Switch role — currently ${activeRole}`
        }
        data-role-switcher
        className="inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-xl border border-input bg-background px-2 py-1.5 text-sm font-semibold transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:min-h-0 sm:min-w-0 sm:gap-2 sm:px-3"
      >
        {/*
          ⚠️  THE WORD WAS TAKING THE ROOM THE PRODUCT'S NAME NEEDED.
              At 360px a signed-in header is: padding 20, brand, avatar 32,
              bell 44, THIS 114, menu 44, padding 20. The wordmark needs
              about 69px and was left 26, so `truncate` cut "AimRally" down
              to "A…" for every signed-in learner and partner — measured in a
              real browser after an external review reported it. The
              product's own name losing to a role label is the wrong order of
              priority. Below 640px this is an icon (about 54px in all,
              saving ~60px); the word is unchanged from 640px up.
        */}
        {/*
          ⚠️  8 Oct: A SHORT WORD AGAIN, NOT THE ICON. The design-system brief
              and its outside review both read the bare glyph as an unlabelled
              control ("the header shows the role in words"). The reason above
              no longer binds the same way: `BrandIdentity` now shows the name
              whole or the AR mark alone, never "A…", so the short word costs
              the wordmark on the narrowest phones and never cuts it.
        */}
        <span className="sm:hidden"><RoleBadge role={displayRole} short /></span>
        <span className="hidden sm:inline-flex"><RoleBadge role={displayRole} /></span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64">
        {/*
          Only when the two genuinely differ, so the ordinary case gains no
          explanatory clutter. It names the mode rather than the area,
          because the mode is what the rows below act on.
        */}
        {showingArea && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            You are in your {roleWord[displayRole]} area. Your active mode is
            still <strong>{roleWord[activeRole]}</strong>.
          </p>
        )}
        {roles.map((m) => {
          const isActive = m.status === "active";
          const isCurrent = m.role === activeRole;
          return (
            <DropdownMenuItem
              key={m.role}
              /**
               * ⚠️  The VISIBLE label here is `terms`-driven: the mentor row
               *     reads "Partner", not "Mentor". So anything matching on
               *     copy breaks when the vocabulary is retuned — and did. The
               *     role-switching scenarios looked for a menu item matching
               *     /mentor/i, found none, and reported "element(s) not
               *     found", which reads like a broken menu rather than a
               *     renamed one.
               *
               *     The role is the stable identity; the wording is product
               *     copy and is expected to change.
               */
              data-role={m.role}
              disabled={!isActive || isCurrent || busy}
              onSelect={() => void pick(m.role)}
              className={cn("flex items-center justify-between gap-2", (!isActive || isCurrent) && "cursor-not-allowed")}
            >
              <span className="flex items-center gap-2">
                <RoleBadge role={m.role} />
                {m.status === "pending" && (
                  <span className="text-xs text-urgent">Verification in progress</span>
                )}
                {m.status === "suspended" && (
                  <span className="text-xs text-destructive">Suspended</span>
                )}
              </span>
              {isCurrent && <Check aria-hidden className="h-4 w-4 text-primary" />}
            </DropdownMenuItem>
          );
        })}

        {/**
         * ⚠️  SIGN OUT LIVES HERE BECAUSE IT DID NOT LIVE ANYWHERE.
         *
         *     `POST /api/auth/signout` was built after finding that
         *     neither mode had a way to end a session — and then no
         *     control was ever added, so the route sat uncalled and the
         *     original problem stood: on a shared machine the previous
         *     person stayed signed in.
         *
         *     Found by scanning for API routes with no caller. Half a fix
         *     reads exactly like a whole one from the changelog.
         */}
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={busy} onSelect={() => void signOut()}>
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
