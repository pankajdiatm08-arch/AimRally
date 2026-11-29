/**
 * 228 — one table of addresses, answered by two engines.
 *
 * `promote.test.ts` runs it through `isHttpsUrl` (TypeScript, used by the
 * boundary and the mock) and `promoteChannels.test.ts` runs it through
 * `public.promote_url_ok` (the CHECK constraint in Postgres). Both must give
 * the answer written here, so the three layers refuse exactly the same
 * addresses. Test data only; nothing in the product imports it.
 */
export const URL_CASES: readonly (readonly [string, boolean])[] = [
  ["https://www.reddit.com/r/bpsc", true],
  ["https://t.me/bpsc_hindi_group", true],
  ["https://chat.whatsapp.com/AbCdEf123", true],
  ["https://example.org:8443/path?q=1#top", true],
  ["HTTPS://Example.ORG/Mixed", true],
  ["http://www.reddit.com/r/bpsc", false],
  ["ftp://example.org/file", false],
  ["https://localhost/admin", false],
  ["https://user:pass@example.org/", false],
  ["https://exa mple.org/", false],
  ["https://example.org/has space", false],
  ["https://-bad.example.org/", false],
  ["javascript:alert(1)", false],
  ["", false],
  [`https://example.org/${"a".repeat(480)}`, true],
  [`https://example.org/${"a".repeat(490)}`, false],
];
