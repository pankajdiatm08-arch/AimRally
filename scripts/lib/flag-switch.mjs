/**
 * ═══════════════════════════════════════════════════════════════════════
 *  Turning a feature flag on FOR A TEST — master AND audiences, then back
 * ═══════════════════════════════════════════════════════════════════════
 *  CLAUDE.md: "turning the master on does not necessarily reach a learner:
 *  `enableCohorts.learner_enabled` is an explicit `false` (037). Anything
 *  toggling a flag for a test must set the audience too, or it asserts
 *  against a door it never opened."
 *
 *  Fourteen probes had their own master-only `setFlag`. On the CSV mock
 *  that worked (its resolver ignored audiences); on real Postgres the ones
 *  touching a flag with explicit audiences failed against FEATURE_DISABLED
 *  — and one PASSED vacuously because of it. This is the shared version,
 *  so the next probe does not grow a fifteenth copy.
 *
 *  `flagSwitch(base, cookieFor)` returns `{ set(key, on), restore() }`.
 *  `restore()` puts back exactly what was read before the first change —
 *  the ROLLOUT (not just `enabled`, which is derived from it) and every
 *  audience INCLUDING `null` ("follow the master"). It used to skip nulls,
 *  so a flag whose audiences inherited came back with all three pinned on:
 *  inert while the master is off, but no longer the row it found, and on a
 *  real project (QA) that is residue in somebody else's configuration.
 *
 *  Ordering never widens exposure mid-restore: a master going back OFF is
 *  switched off first (audiences are moot under it); a master staying ON
 *  has its audiences narrowed first.
 */
const AUDIENCES = [
  { api: "learner", field: "learnerEnabled" },
  { api: "mentor", field: "mentorEnabled" },
  { api: "anonymous", field: "anonymousEnabled" },
];

export function flagSwitch(base, cookieFor, label = "probe") {
  const saved = [];

  async function patch(body) {
    const cookie = await cookieFor("admin");
    const r = await fetch(`${base}/api/admin/flags`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ ...body, reason: `${label}: ${body.key}` }),
    });
    const j = await r.json().catch(() => ({}));
    if (!j.ok) throw new Error(`could not set ${body.key}: ${j.error?.code} ${j.error?.message}`);
  }

  async function read(key) {
    const cookie = await cookieFor("admin");
    const r = await fetch(`${base}/api/admin/flags`, { headers: { cookie }, cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    const rows = j?.data?.flags ?? j?.data ?? [];
    return Array.isArray(rows) ? rows.find((f) => f.key === key) : undefined;
  }

  return {
    async set(key, on) {
      const before = await read(key);
      if (before && !saved.some((f) => f.key === key)) saved.push({ key, before });
      if (on) {
        // Master first: an audience on a flag whose master is off resolves off.
        await patch({ scope: "flag", key, enabled: true });
        for (const { api } of AUDIENCES) await patch({ audience: api, key, enabled: true });
      } else {
        await patch({ scope: "flag", key, enabled: false });
      }
    },
    async restore() {
      for (const { key, before } of [...saved].reverse()) {
        const audiences = async () => {
          for (const { api, field } of AUDIENCES) {
            if (before[field] !== undefined) await patch({ audience: api, key, enabled: before[field] }).catch(() => {});
          }
        };
        const hasRollout = ["none", "listed", "all"].includes(before.rollout);
        const master = () =>
          (hasRollout
            ? patch({ key, rollout: before.rollout })
            : patch({ scope: "flag", key, enabled: before.enabled === true })
          ).catch(() => {});
        const masterWasOn = hasRollout ? before.rollout !== "none" : before.enabled === true;
        if (masterWasOn) { await audiences(); await master(); } else { await master(); await audiences(); }
      }
      return saved.map((f) => f.key);
    },
  };
}
