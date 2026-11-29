"use client";
import { usePathname } from "next/navigation";
import { bottomNavSuppressedOn } from "./bottomNav";

/**
 * 253 — where the header hamburger goes for a learner on a phone.
 *
 * ⚠️  THE BAR'S "MORE" TAB REPLACES THE HAMBURGER ONLY WHERE THE BAR IS
 *     DRAWN. The bar stands down on a live class, checkout, a pay link and
 *     an exam (`bottomNavSuppressedOn`), and the layout is a server component
 *     that cannot see the pathname — so hiding the hamburger there on the
 *     flag alone left a learner on those screens with no menu and no Sign out
 *     (found 9 Oct 2026). The same predicate decides both, so exactly one of
 *     the two is reachable on every phone screen.
 */
export default function HeaderMenuSlot({
  bottomNavShown,
  children,
}: {
  bottomNavShown: boolean;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const barDrawn = bottomNavShown && !bottomNavSuppressedOn(pathname);
  return (
    <div data-header-menu-slot={barDrawn ? "bar" : "menu"} className={barDrawn ? "hidden sm:block" : ""}>
      {children}
    </div>
  );
}
