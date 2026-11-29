# Multi-stage build. `output: standalone` keeps the runtime image small.
# Ships from day one so hosting stays genuinely swappable (ADR-011).
#
# ⚠️  THE TAG IS PINNED TO A PATCH, AND ALL THREE STAGES MUST MATCH.
#
#     This was `node:22-alpine` — a floating tag. It resolves to whatever the
#     22 line happens to be on the day the image is built, so two builds of
#     the same commit can contain different Node binaries. That is the
#     opposite of a reproducible artefact, and it means a Node security fix
#     arrives silently or not at all depending on cache state.
#
#     ⚠️  AN EXTERNAL REVIEW SUGGESTED PINNING TO `20.11.0`. That would be a
#         DOWNGRADE from the 22 LTS line this image already runs, and it would
#         disagree with `package.json`'s `engines` — pinning to the wrong
#         version is worse than a floating tag, because it looks deliberate.
#
#     ⚠️  22.23.2 WAS VERIFIED AGAINST THE REGISTRY, NOT REMEMBERED.
#
#         The first attempt at this pin said `22.14.0-alpine`, written from
#         memory. **That tag does not exist** — querying the Docker Hub API
#         for published `22.x-alpine` tags returns 22.23.2, 22.23.1, 22.23.0,
#         22.22.3 and no 22.14.0 — so it would have broken the build on the
#         first `docker build`, in the name of making builds reproducible.
#
#         22.23.2 is also the July 2026 Node LTS security release, so this
#         pin picks up those fixes rather than whatever `22-alpine` happens
#         to resolve to.
#
#     ⚠️  A DIGEST (`…-alpine@sha256:…`) IS STRONGER STILL and is the right
#         end state: a tag can be re-pushed, a digest cannot. Deliberately not
#         written here for the same reason the wrong version nearly shipped —
#         a digest has to be looked up and verified, and one from memory
#         produces an image that cannot be pulled. Add it in the same change
#         that verifies it, and keep all three stages identical.
ARG NODE_IMAGE=node:22.23.2-alpine

FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# `.dockerignore` is what keeps env files, build caches and logs out of this.
# Without it, `COPY . .` pulls `.env.local` into the build context and Next
# reads it during `next build`.
COPY . .

# ⚠️  `NEXT_PUBLIC_*` IS BAKED IN AT BUILD TIME, AND THIS IMAGE USED TO BE
#     BUILT WITH NONE OF IT.
#
#     Next inlines every `NEXT_PUBLIC_*` reference into the client bundle
#     during `next build`, and evaluates `headers()` in next.config.mjs once,
#     at build. Runtime env vars on the host arrive too late for both. So the
#     image shipped with: browser sign-in reading "Add Supabase keys to
#     .env.local", NO HSTS / upgrade-insecure-requests (gated on
#     NEXT_PUBLIC_APP_ENV=production), the compiled brand instead of the
#     configured one, and a live-video CSP decided as if no provider existed.
#     Found while making hosting switchable (docs/HOSTING_SWITCH.md).
#
#     Render and Railway pass a service's environment variables to a Docker
#     build as build args — but only for names declared with ARG. Hence the
#     list. Declared, not defaulted: an unset ARG must stay UNSET, because
#     `brand.ts` and friends treat "" as a real value and would render an
#     empty product name. The RUN line below unsets any that arrived empty.
#
#     A new NEXT_PUBLIC_* variable must be added here too, or it is
#     silently absent from every Docker build.
ARG NEXT_PUBLIC_APP_ENV
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SUPPORT_EMAIL
ARG NEXT_PUBLIC_BRAND_NAME
ARG NEXT_PUBLIC_BRAND_SHORT_NAME
ARG NEXT_PUBLIC_BRAND_NAME_HI
ARG NEXT_PUBLIC_BRAND_MARK
ARG NEXT_PUBLIC_BRAND_SLOGAN
ARG NEXT_PUBLIC_BRAND_TAGLINE
ARG NEXT_PUBLIC_BRAND_DESCRIPTION
ARG NEXT_PUBLIC_POSTHOG_KEY
ARG NEXT_PUBLIC_POSTHOG_HOST
ARG NEXT_PUBLIC_REALTIMEKIT_CORE_URL
ARG NEXT_PUBLIC_REALTIMEKIT_UI_LOADER_URL
ARG NEXT_PUBLIC_ANDROID_APP_URL
ARG NEXT_PUBLIC_IOS_APP_URL
ARG NEXT_PUBLIC_LEARNER_LABEL
ARG NEXT_PUBLIC_LEARNER_LABEL_PLURAL
ARG NEXT_PUBLIC_PARTNER_LABEL
ARG NEXT_PUBLIC_PARTNER_LABEL_PLURAL
ARG NEXT_PUBLIC_ADVISOR_LABEL
ARG NEXT_PUBLIC_ADVISOR_LABEL_PLURAL
ARG NEXT_PUBLIC_CLASS_LABEL
ARG NEXT_PUBLIC_CLASS_LABEL_PLURAL
ARG NEXT_PUBLIC_SESSION_LABEL
ARG NEXT_PUBLIC_SESSION_LABEL_PLURAL
ARG NEXT_PUBLIC_CAMPAIGN_LABEL
ARG NEXT_PUBLIC_CAMPAIGN_LABEL_PLURAL
ARG NEXT_PUBLIC_POOL_LABEL
ARG NEXT_PUBLIC_POOL_LABEL_PLURAL
ARG NEXT_PUBLIC_WEBINAR_LABEL
ARG NEXT_PUBLIC_WEBINAR_LABEL_PLURAL
ARG NEXT_PUBLIC_WORKSHOP_LABEL
ARG NEXT_PUBLIC_WORKSHOP_LABEL_PLURAL
# Read by next.config.mjs's CSP at build; neither is a secret.
ARG CLOUDFLARE_REALTIMEKIT_APP_ID
ARG LIVE_PROVIDER

# ⚠️  REFUSES TO BUILD WITHOUT NEXT_PUBLIC_APP_ENV. Unset reads as
#     development, and development means payments in dry run and no HSTS —
#     an image that looks healthy and is wrong. Better a red build.
RUN test -n "$NEXT_PUBLIC_APP_ENV" \
      || { echo "NEXT_PUBLIC_APP_ENV is not set — pass it as a build arg (qa | production)"; exit 1; } \
 && for v in $(env | sed -n 's/^\(NEXT_PUBLIC_[A-Z0-9_]*\)=$/\1/p'); do unset "$v"; done \
 && npm run build

FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -g 1001 -S nodejs && adduser -S nextjs -u 1001
COPY --from=builder /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
# The scheduler client. Dependency-free, so it runs from this image with no
# node_modules: a Render/Railway cron service or a VPS crontab can use the
# SAME image with the command `node scripts/cron-tick.mjs` instead of a
# second build. See docs/HOSTING_SWITCH.md.
COPY --from=builder /app/scripts/cron-tick.mjs ./scripts/cron-tick.mjs
USER nextjs
EXPOSE 3000
ENV PORT=3000 HOSTNAME="0.0.0.0"
CMD ["node", "server.js"]
