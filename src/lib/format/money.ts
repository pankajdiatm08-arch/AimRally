/**
 * Pure formatting, deliberately split out of `components/money/Money.tsx`.
 *
 * ⚠️  THAT FILE IS "use client" (its default export, `MoneyPosition`, calls
 *     the `useTerms()` hook) — which means Next treats every export from it,
 *     including this pure string-formatter, as client-only. A SERVER
 *     component calling `rupees()` directly in JSX (checkout, orders,
 *     invoices — most money screens are server components) throws
 *     "Attempted to call rupees() from the server but rupees is on the
 *     client" at runtime, not at build time. Found live-testing the
 *     checkout flow. `rupees()` has no hook, no browser API and nothing
 *     that needs a client boundary, so it belongs in a plain module both
 *     server and client code can call.
 */

/** Display only. Money arrives as integer paise and is never computed with. */
export function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}
