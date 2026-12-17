import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

/**
 * ⚠️  `turbopack.root` IS PINNED DELIBERATELY — DO NOT REMOVE IT.
 *
 *     Next 15.5 infers the workspace root by looking for lockfiles, and this
 *     repository sits in a directory that contains a SECOND, older copy of
 *     the project one level up (`Desktop/mentorpool/`, 43 migrations, kept
 *     only as history). That stale copy has its own `package-lock.json`, so
 *     the inference picked the PARENT directory and warned:
 *
 *       "We detected multiple lockfiles and selected the directory of
 *        C:\...\Desktop\mentorpool\package-lock.json as the root directory."
 *
 *     That is not cosmetic. The inferred root decides how module paths and
 *     `output: "standalone"` file tracing are resolved, so letting it point
 *     at a different, older tree is how you get a dev server and a build
 *     that disagree about which files they are compiling.
 *
 *     Pinning it to this file's own directory makes the answer independent
 *     of what else happens to be lying around on disk — which matters
 *     because the parent copy is somebody's history, not something this
 *     build should be reaching into. Next 15.0 did no such inference, so
 *     this only became necessary with the 15.5 upgrade.
 */
const here = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  output: "standalone",   // required for the Docker image
  // BOTH are needed, and they are read by different things: `turbopack.root`
  // by the dev server, `outputFileTracingRoot` by `next build` when it works
  // out which files to copy into the standalone bundle. Setting only one
  // leaves dev and build disagreeing about the root — which is how a
  // standalone image ends up tracing files out of the stale parent copy.
  turbopack: { root: here },
  outputFileTracingRoot: here,
  /*
   * ⚠️  OPT-IN, FOR LOCAL VERIFICATION ONLY. Unset (every deploy, the
   *     Dockerfile, CI) this is `.next`, exactly as before.
   *
   *     Next 15.5's dev server and `next build` share `.next`, so a second
   *     server (a mock-driver instance beside the pglite one) or a production
   *     build cannot run while the first server is up — the build would
   *     rewrite chunks under a running server and serve a mix of both.
   *     `NEXT_DIST_DIR=.next-build npm run build` gives each its own tree.
   */
  distDir: process.env.NEXT_DIST_DIR || ".next",

  /**
   * ⚠️  PGLITE MUST NOT BE BUNDLED, OR `DB_DRIVER=pglite` TAKES THE WHOLE
   *     APP DOWN WITH A 500 ON EVERY PAGE.
   *
   *     PGlite ships its WASM build and its extension tarballs as real files
   *     and locates them with `new URL("./pgcrypto.tar.gz", import.meta.url)`.
   *     Bundled, Next resolves that as a static ASSET: it copies the tarball
   *     to `/_next/static/media/pgcrypto.<hash>.gz` and rewrites the URL to
   *     that public path. PGlite then hands a URL to `fs`, which wants a
   *     path:
   *
   *       TypeError: The "path" argument must be of type string or an
   *                  instance of Buffer or URL. Received an instance of URL
   *       Error: Extension bundle not found:
   *                  /_next/static/media/pgcrypto.tar.19a1d3c3.gz
   *
   *     ⚠️  THE SYMPTOM IS NOWHERE NEAR THE CAUSE. The database never boots,
   *         so `src/lib/config/flags.ts` cannot reach its store and FAILS
   *         CLOSED as rule 7 requires — every flag reads false, terminology
   *         falls back to canonical terms, and `GET /` answers 500. It
   *         presents as "the entire product is broken", from a bundler
   *         decision about a tarball.
   *
   *     Both bundlers do it: Turbopack and webpack produced the same two
   *     errors with different hashes, so this is not a `--turbo` problem and
   *     `npm run dev:webpack` is not a workaround.
   *
   *     Listing it here keeps it a runtime import out of `node_modules`, so
   *     `import.meta.url` points at a real directory on disk and the
   *     extensions load. It only ever loads on the `pglite` driver —
   *     `instance.ts` imports it inside `boot()` for exactly that reason —
   *     and production refuses to boot on that driver at all.
   */
  serverExternalPackages: ["@electric-sql/pglite"],

  /**
   * ⚠️  THE FLOATING "N" BADGE WAS NEXT'S OWN DEV OVERLAY, NOT OUR CODE —
   *     AND A REAL USER COULD NEVER SEE IT.
   *
   *     Verified rather than assumed: a production `next build` was scanned,
   *     and across 371 client bundles there are ZERO references to the
   *     dev-tools indicator. `next dev` injects it; `next build` does not
   *     emit it.
   *
   *     It also could not have been feature-flagged or made admin-only,
   *     which was the request. The overlay is mounted by the dev server
   *     outside our React tree — it never sees `feature_flags`, never sees a
   *     session, and has no notion of a role. There is exactly one switch
   *     for it and this is it.
   *
   *     Turned off because it sits on top of the UI while the product is
   *     being reviewed, and judging spacing and contrast with a badge
   *     floating over the corner is harder than it needs to be. It costs a
   *     little debugging convenience (route type, Turbopack status): delete
   *     this line to get it back.
   */
  devIndicators: false,

  /**
   * ═══════════════════════════════════════════════════════════════════════
   *  SECURITY HEADERS — one policy, every route.
   * ═══════════════════════════════════════════════════════════════════════
   *
   * ⚠️  THERE WAS NO APPLICATION-WIDE POLICY AT ALL.
   *
   *     A few routes set a header of their own — `X-Robots-Tag` on private
   *     paths, for instance — but nothing set CSP, HSTS, framing,
   *     Referrer-Policy or Permissions-Policy anywhere. For a product that
   *     handles payments, identity documents, embedded live media,
   *     user-supplied links and an admin console, that is the difference
   *     between "we thought about clickjacking" and "we didn't".
   *
   * ⚠️  `frame-ancestors 'none'` IS THE ONE THAT ACTUALLY MATTERS HERE.
   *
   *     Without it, this app can be framed by any site. Framed, an attacker
   *     overlays their own UI on a real signed-in session — the classic
   *     clickjack — and the highest-value targets are exactly the controls
   *     added recently: "Mark delivered" (releases money), the admin flag
   *     console, and refund approval. `X-Frame-Options` is kept alongside it
   *     for older browsers that ignore CSP's directive.
   *
   * ⚠️  THE CSP IS INTENTIONALLY NOT `default-src 'self'` AND HERE IS WHY.
   *
   *     Razorpay Checkout injects a script from `checkout.razorpay.com` and
   *     opens its own iframe; blocking it breaks payment entirely. So the
   *     allowlist names the vendors this product genuinely loads and nothing
   *     else. `'unsafe-inline'` on styles is required by Tailwind's runtime
   *     style injection and by Next's inlined critical CSS; `'unsafe-eval'`
   *     is NOT granted.
   *
   *     ⚠️  `script-src` carries `'unsafe-inline'` because Next's App Router
   *         emits inline bootstrap and flight-data scripts. Removing it needs
   *         per-request nonces threaded through the document — worth doing,
   *         and a bigger change than a config block. Recorded here rather
   *         than left as an unexplained weakening.
   *
   * ⚠️  HSTS IS SET IN PRODUCTION ONLY.
   *
   *     `max-age` on `http://localhost` would pin a browser to HTTPS for
   *     localhost and break every developer's machine in a way that is
   *     tedious to undo. `includeSubDomains` is deliberately omitted until
   *     the production subdomain plan is settled — it is easy to add and
   *     unpleasant to retract.
   */
  async headers() {
    const isProd = process.env.NEXT_PUBLIC_APP_ENV === "production";

    /**
     * ⚠️  THE CSP BLOCKED OUR OWN LIVE-VIDEO EMBED, AND NOTHING SAID SO.
     *
     *     `RealtimeKitEmbed.tsx` injects two <script> tags from
     *     `cdn.jsdelivr.net` and then talks to Cloudflare over HTTPS and
     *     WebSocket. `script-src` named only `checkout.razorpay.com`, so the
     *     first thing that would have happened on the day
     *     `enableCloudflareRealtimeKit` was switched on is a blocked script
     *     and a class that never opens.
     *
     *     It was invisible because the flag ships `rollout: 'none'` — the
     *     feature has never loaded in a browser, so the violation has never
     *     been reported. A CSP is only tested by the code paths you actually
     *     run.
     *
     * ⚠️  THE ORIGINS ARE DERIVED FROM THE SAME ENV VARS THE LOADER READS,
     *     with the same defaults, so the allowlist and the loader cannot
     *     drift apart. Adding a third copy of the URL is how they would.
     *
     *     They are added ONLY when RealtimeKit is actually configured
     *     (`CLOUDFLARE_REALTIMEKIT_APP_ID`, or `LIVE_PROVIDER` naming it).
     *     A deployment that does not use it keeps the tighter policy rather
     *     than carrying a CDN it never loads — fail closed, per rule 7.
     */
    const originOf = (url, fallback) => {
      try { return new URL(url ?? fallback).origin; } catch { return new URL(fallback).origin; }
    };
    const realtimeKitConfigured =
      Boolean(process.env.CLOUDFLARE_REALTIMEKIT_APP_ID) ||
      /realtimekit|cloudflare/i.test(process.env.LIVE_PROVIDER ?? "");

    const rtkScript = realtimeKitConfigured
      ? [
          originOf(
            process.env.NEXT_PUBLIC_REALTIMEKIT_CORE_URL,
            "https://cdn.jsdelivr.net/npm/@cloudflare/realtimekit@2.0.0/dist/browser.js"
          ),
          originOf(
            process.env.NEXT_PUBLIC_REALTIMEKIT_UI_LOADER_URL,
            "https://cdn.jsdelivr.net/npm/@cloudflare/realtimekit-ui@2.0.1/loader/index.es2017.js"
          ),
        ]
      : [];
    // The SFU signalling and media endpoints the client opens once it loads.
    const rtkConnect = realtimeKitConfigured
      ? [
          ...rtkScript,
          "https://*.cloudflare.com", "wss://*.cloudflare.com",
          "https://*.realtime.cloudflare.com", "wss://*.realtime.cloudflare.com",
          "https://*.dyte.in", "wss://*.dyte.in",
        ]
      : [];
    const liveKitConfigured = Boolean(process.env.LIVEKIT_URL || /livekit/i.test(process.env.LIVE_PROVIDER ?? ""));
    const liveKitConnect = liveKitConfigured
      ? (() => {
          try {
            const url = new URL(process.env.LIVEKIT_URL ?? "wss://livekit.cloud");
            return [`https://${url.hostname}`, `wss://${url.hostname}`];
          } catch {
            return ["https://*.livekit.cloud", "wss://*.livekit.cloud"];
          }
        })()
      : [];
    const zegoConfigured = Boolean(
      process.env.NEXT_PUBLIC_ZEGOCLOUD_APP_ID || process.env.ZEGOCLOUD_APP_ID
    );
    const zegoConnect = zegoConfigured
      ? [
          "https://*.zego.im", "wss://*.zego.im",
          "https://*.zego.video", "wss://*.zego.video",
          "https://*.zegocloud.com", "wss://*.zegocloud.com",
          "https://resource.zegocloud.com",
        ]
      : [];
    const join = (...parts) => parts.flat().filter(Boolean).join(" ");
    // Webpack's development React-refresh runtime uses eval for source maps.
    // Keep this strictly development-only; production must retain the tighter
    // CSP without unsafe-eval.
    const devScriptEval = !isProd ? "'unsafe-eval'" : "";

    const csp = [
      "default-src 'self'",
      /*
       * ⚠️  `checkout.razorpay.com` ALONE IS NOT ENOUGH, AND THE GAP WAS ON
       *     THE PAYMENT PATH.
       *
       *     Razorpay's checkout.js is a LOADER: once running it injects more
       *     scripts from sibling hosts. Driving a real checkout in a browser
       *     produced, verbatim:
       *
       *       Loading the script
       *       'https://cdn.razorpay.com/static/cx/razorpay-risk-detection/bundle.js'
       *       violates the following Content Security Policy directive:
       *       "script-src …"
       *
       *     Risk detection is the part of checkout that decides whether a
       *     payment looks fraudulent. Blocking it does not fail loudly — it
       *     degrades the gateway's own fraud signals on every transaction,
       *     silently, in production.
       *
       *     Found by RUNNING checkout, not by reading the config. The same
       *     mistake as the RealtimeKit CDN above, on the one flow that
       *     carries money — which is why the allowlist is now the wildcard
       *     Razorpay themselves document rather than the single host we
       *     happened to notice.
       */
      join(
        "script-src 'self' 'unsafe-inline'",
        devScriptEval,
        "https://checkout.razorpay.com https://cdn.razorpay.com https://*.razorpay.com https://sdk.cashfree.com https://va.vercel-scripts.com",
        rtkScript
      ),
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      // Supabase (REST/realtime/storage), Razorpay APIs, Cloudflare SFU.
      // Same reasoning as script-src: checkout talks to more razorpay hosts
      // than the two we first listed, and a blocked XHR during payment is
      // the worst place to discover an allowlist is too narrow.
      join(
        "connect-src 'self' https://formsubmit.co https://*.supabase.co wss://*.supabase.co",
        "https://api.razorpay.com https://lumberjack.razorpay.com https://*.razorpay.com https://sdk.cashfree.com https://api.cashfree.com https://sandbox.cashfree.com https://va.vercel-scripts.com",
        rtkConnect,
        liveKitConnect,
        zegoConnect
      ),
      // Razorpay's payment iframe, and the configured live-video host.
      "frame-src 'self' https://api.razorpay.com https://*.razorpay.com https://sdk.cashfree.com https://api.cashfree.com https://sandbox.cashfree.com",
      "media-src 'self' blob: https:",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self' https://api.cashfree.com https://sandbox.cashfree.com",
      // The clickjacking control. See the note above.
      "frame-ancestors 'none'",
      ...(isProd ? ["upgrade-insecure-requests"] : []),
    ].join("; ");

    const headers = [
      { key: "Content-Security-Policy", value: csp },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      // Deny by default; a feature that needs one asks for it explicitly.
      {
        key: "Permissions-Policy",
        value: [
          "geolocation=()",
          "payment=()",
          "usb=()",
          "magnetometer=()",
          "accelerometer=()",
          "gyroscope=()",
          // camera/microphone are NOT denied: the live room needs them, and
          // a blanket deny here silently breaks joining a class.
        ].join(", "),
      },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      { key: "X-DNS-Prefetch-Control", value: "off" },
    ];

    if (isProd) {
      headers.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000",
      });
    }

    return [{ source: "/:path*", headers }];
  },
};
