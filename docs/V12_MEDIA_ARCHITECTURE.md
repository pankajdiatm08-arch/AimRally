# V12 live media architecture

> ### ⚠️ Corrected 6 Sep 2026 — the join API runs on **Render**
>
> `wrangler.jsonc` exists but there is **no wrangler, opennext or cloudflare
> package installed**, so it cannot be deployed with this project's toolchain.
> `render.yaml` + `Dockerfile` are the real target — see `ENVIRONMENTS.md`.
>
> **What is genuinely built here is the budget guard, and it is stronger than
> the prose suggests.** Migration **086** makes it a database invariant, not a
> deployment convention:
>
> | | Configured default |
> |---|---|
> | `monthly_budget_microusd` | `3000000` = **USD 3.00** |
> | `video_microusd_per_minute` | `2000` = **USD 0.002** |
> | `audio_microusd_per_minute` | `500` = **USD 0.0005** (75% cheaper) |
> | `video_soft_limit_bps` | `8000` = **80%**, then degrade video → audio |
> | `max_reserved_minutes_per_person` | `480`, CHECK-constrained to 10–480 |
>
> A reservation is serialised in Postgres and taken for the full duration
> *before* a token is minted, reused on reconnect, and the in-product text
> room survives the hard ceiling. That is a stronger design than a static
> per-class default, and it holds regardless of where the app is hosted.
>
> ⚠️ The operator instruction further down — rerun `budget:verify` after a
> price change — **names a command that was never built**. `scripts/budget-env.mjs`
> is a helper library: it exports arg/env parsing and a `run()` wrapper, has no
> `main()` and reads no argv. So the one documented procedure guarding against
> a media-cost overrun cannot be run. `npm run docs:verify` now fails on
> phantom commands like this one, so the class of rot is caught going forward,
> but this specific verifier still needs writing.

## Production topology

```text
Browser
  -> MentorPool join API on Render
       -> Supabase: identity, class permission, feature flags, budget reservation
       -> RealtimeKit: ephemeral participant token
  -> RealtimeKit WebRTC SFU: audio/video transport
  -> MentorPool: chat, questions, pulse, attendance and learning state
```

MentorPool, not the media provider, remains authoritative for class membership, role, time-present attendance, certificates, recordings, support and payment state.

## Provider ladder

`LIVE_PROVIDER=auto` uses this order:

1. Cloudflare RealtimeKit when configured and enabled.
2. Other explicitly configured private providers already supported by the seam.
3. A configured private Jitsi host.
4. The private in-product text/questions/pulse room.

It never silently creates a room on a public Jitsi service.

## Token and identity safety

- The browser never reads or writes `live_provider_participants` directly.
- Migration 087 makes provider participant mappings service-bound under RLS.
- The authenticated join route first proves class membership and effective flags.
- RealtimeKit receives a pseudonymous participant identifier rather than email or phone.
- The token is returned only for the current join and is not stored in Postgres.
- The embed moves a fragment token into session storage and removes it from the URL.

## Feature controls

The live path checks independent controls for:

- RealtimeKit provider access.
- Video.
- Audio.
- Private text fallback.
- Provider fallback.
- Low-bandwidth mode.

A learner's audio-first cookie can only reduce video to audio. It cannot turn on a provider or media capability disabled by the effective global, audience or per-user feature settings.

## Hard budget ceiling

Migration 086 provides an audited monthly budget configuration and conservative reservation ledger:

- Reserve the full scheduled participant duration before issuing a metered token.
- Serialize concurrent reservations in Postgres.
- Reuse the same reservation on reconnect.
- Prefer video below the configured soft threshold.
- Fall back to audio when video allowance is exhausted.
- Preserve the private MentorPool text room at the hard ceiling.

Default planning values are configurable and currently model:

- USD 3 monthly media ceiling.
- USD 0.002 per video participant-minute.
- USD 0.0005 per audio participant-minute.
- 80% video soft threshold.
- 480-minute maximum reservation.

Provider prices change. The operator must update both the database configuration and deployment budget assumptions, then rerun `budget:verify` — never built (see `npm run docs:verify`).

## Low-connectivity behavior

- Browser online/offline state is visible.
- Waiting-room polling continues with bounded retries.
- Reconnect requests a fresh provider token.
- Attendance heartbeat remains capped and only runs while the room is open.
- A learner may choose audio-first before joining or while waiting.
- Provider failure does not remove text, questions, pulse or class records.

## Recordings and subtitles

RealtimeKit provider-side recording/export is intentionally not claimed as connected in this release. Existing MentorPool recording upload, private access, multilingual WebVTT tracks, retention and exact-second resume remain available through the storage seam.

`enableR2MediaStorage` is planned and non-toggleable. A future R2 slice must include direct upload, path binding, signed access, replacement cleanup, retention, quota monitoring and restore before it is marked connected.

Google Sheets is not a storage or streaming backend.

## Client SDK assets

The default RealtimeKit web-component/module URLs are pinned to exact versions on jsDelivr. To remove that optional runtime dependency, copy the approved assets to Cloudflare-controlled static hosting and configure:

```dotenv
NEXT_PUBLIC_REALTIMEKIT_COMPONENT_URL=https://assets.example.com/realtimekit-ui.js
NEXT_PUBLIC_REALTIMEKIT_MODULE_URL=https://assets.example.com/realtimekit-core.js
```

## Why no database sharding or Neon

Supabase/Postgres is the single transactional source of truth. Adding Neon would introduce a second identity/transaction boundary, cross-database consistency, duplicate migrations and additional backup/monitoring cost. First scale with indexes, projections, pagination, bounded queries and measured connection pooling. Partition or shard only after observed saturation and a stable partition key exist.

## Why no Netflix/Hotstar design for classes

Netflix and Hotstar optimize one-way pre-encoded/broadcast distribution. MentorPool classes require bidirectional low-latency interaction. WebRTC/SFU is therefore the primary transport. A future high-attendance broadcast mode may export RTMP/HLS while keeping a smaller interactive stage and MentorPool text/question return channel.
