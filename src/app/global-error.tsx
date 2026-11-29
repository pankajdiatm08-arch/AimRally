"use client";
import { useEffect } from "react";

/**
 * The last resort: an error thrown by the ROOT LAYOUT itself.
 *
 * ⚠️  THIS ONE REPLACES `<html>` AND `<body>`, SO IT CANNOT USE ANYTHING
 *     FROM THE APP.
 *
 *     `error.tsx` renders INSIDE the layout, so it keeps the header, the
 *     fonts and the Tailwind stylesheet. This file renders INSTEAD of the
 *     layout — which is precisely the case where the layout is what broke —
 *     so there is no `globals.css`, no theme tokens, no `brand`, no
 *     `<SiteFooter>`. Importing any of them would risk throwing again inside
 *     the handler for a throw, and Next has nowhere left to go after that.
 *
 *     Hence the inline styles and the hardcoded wordmark. Both are normally
 *     rule violations here — the product name is `brand.name`, never a
 *     literal — and both are correct in this one file, for the same reason a
 *     lifeboat is not built to the standard of the ship.
 *
 *     The realistic trigger is the root layout's own data: it awaits
 *     `getIdentity()`, `getConfig()` and a profile read on every request. A
 *     store outage is caught and fails closed, but a genuine throw there
 *     lands here.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[global-error]", error.digest ?? "(no digest)", error.message);
  }, [error]);

  return (
    // en-IN, not en: Indian English, and the language a browser uses to lay out date fields (dd/mm/yyyy rather than the US mm/dd/yyyy the outside review saw, 9 Oct).
    <html lang="en-IN">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          // System stack only: the app's font is loaded by the layout that
          // just failed.
          fontFamily:
            "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
          background: "#fdfcfa",
          color: "#12152b",
        }}
      >
        <main
          style={{ maxWidth: "32rem", padding: "2rem", textAlign: "center" }}
        >
          {/*
            ⚠️  NO CLAIM ABOUT MONEY. THIS BOUNDARY CANNOT PROVE ONE.

                This said "No payment or change you made has been lost",
                which sounds cautious and is still a financial assertion —
                and a false one in the case that matters: a mutation commits,
                the render then throws, and the learner is told nothing
                changed while their order exists and their money is held.

                A global boundary knows less than any other code in the
                product: the root layout failed, so there is no session, no
                store, no way to check anything. The only honest thing it can
                say is that the action MAY have counted, and where to look.
          */}
          <h1 style={{ fontSize: "1.75rem", fontWeight: 800, margin: "0 0 0.75rem" }}>
            Something went wrong displaying this page
          </h1>
          <p style={{ fontSize: "0.95rem", lineHeight: 1.6, margin: "0 0 0.75rem" }}>
            We couldn&apos;t finish displaying this page. Your last action may
            already have been recorded.
          </p>
          <p style={{ fontSize: "0.95rem", lineHeight: 1.6, margin: "0 0 1.5rem" }}>
            If this happened during a payment or refund, check{" "}
            <a href="/orders" style={{ color: "#1c2763", fontWeight: 600 }}>
              Your payments
            </a>{" "}
            before trying again, to avoid an unnecessary duplicate attempt.
          </p>

          <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              onClick={reset}
              style={{
                // 44px min height: the touch-target policy still applies, and
                // this is the one control on the page.
                minHeight: "44px",
                padding: "0.6rem 1.25rem",
                borderRadius: "0.75rem",
                border: "none",
                background: "#1c2763",
                color: "#ffffff",
                fontWeight: 700,
                fontSize: "0.95rem",
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            {/*
              ⚠️  A PLAIN `<a>`, AND THE LINT RULE IS WRONG HERE.

                  `@next/next/no-html-link-for-pages` wants `<Link>`, which is
                  correct everywhere else and unsafe in this one file.
                  `<Link>` does a CLIENT-SIDE navigation through the router —
                  the same router living inside the tree that just failed hard
                  enough to destroy the root layout. If it is broken, the one
                  escape route on the page silently does nothing.

                  `<a href="/">` forces a full document load: new request, new
                  React tree, nothing inherited from the broken one. That is
                  the only navigation guaranteed to work from here.
            */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{
                minHeight: "44px",
                display: "inline-flex",
                alignItems: "center",
                padding: "0.6rem 1.25rem",
                borderRadius: "0.75rem",
                border: "1px solid #d8d4cc",
                color: "#12152b",
                fontWeight: 600,
                fontSize: "0.95rem",
                textDecoration: "none",
              }}
            >
              Go to the home page
            </a>
          </div>

          {error.digest && (
            <p style={{ marginTop: "2.5rem", fontSize: "0.75rem", opacity: 0.7 }}>
              Reference <code>{error.digest}</code>
            </p>
          )}
        </main>
      </body>
    </html>
  );
}
