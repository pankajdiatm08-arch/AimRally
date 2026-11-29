/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — THE LINK TO A POST: VALIDATED, CANONICAL, AND NEVER A PERSON
 * ═══════════════════════════════════════════════════════════════════════
 *  "View original" must open the exact post (owner's S10 P2) — and the link
 *  itself must not smuggle in what the excerpt is kept free of. Several
 *  platforms put the poster's handle IN the address:
 *
 *    x.com/<handle>/status/<id>          → stored as x.com/i/status/<id>
 *    linkedin.com/posts/<handle>_…-activity-<id>-…
 *                                        → linkedin.com/feed/update/urn:li:activity:<id>/
 *    quora.com/<question>/answer/<Name>  → the question's own address
 *
 *  Each canonical form opens the same post without naming who wrote it. A
 *  link that IS a person — a profile, wa.me/<phone number>, a Reddit /user/
 *  page — is refused, not shortened (S10 P3 is updated for the same reason).
 *
 *  Also refused: anything but https, user:pass@ addresses, IP addresses,
 *  internationalised look-alike domains, and link shorteners that hide where
 *  they go (S10 P12). Platform short links that CAN be expanded without a
 *  network call — youtu.be/<id>, redd.it/<id> — are expanded. Nothing here
 *  fetches anything: the link is never opened by the platform (no scraping).
 *
 *  Tracking parameters (utm_*, fbclid, si, igshid …) are dropped, so the same
 *  post shared twice is one signal, not two (S3 #124, S10 P11).
 *
 *  Migration 235's `demand_signal_url_ok` re-checks the canonical shapes, so
 *  the database refuses a profile link even from a caller that skipped this.
 */
import type { DemandPlatform } from "./vocabulary";
import { DEMAND_LIMITS } from "./vocabulary";

export type SourceLink = {
  url: string;
  host: string;
  platform: DemandPlatform;
  /** The platform's own id for the post, where the address carries one. */
  externalId: string | null;
};

export type LinkProblemCode =
  | "INSECURE_URL"
  | "MALFORMED_URL"
  | "SHORTENER_NOT_ALLOWED"
  | "PROFILE_LINK_NOT_ALLOWED"
  | "NOT_A_POST_LINK";

export type LinkProblem = { code: LinkProblemCode; message: string };

export type LinkResult = { ok: true; link: SourceLink } | { ok: false; problem: LinkProblem };

export const LINK_MESSAGES: Record<LinkProblemCode, string> = {
  INSECURE_URL: "Only secure https:// links are accepted. Copy the address from the browser bar.",
  MALFORMED_URL: "That is not a complete web address. Copy it from the browser bar.",
  SHORTENER_NOT_ALLOWED: "Shortened links hide where they go. Open the post and copy its full address.",
  PROFILE_LINK_NOT_ALLOWED:
    "That link points to a person, not a post. Open the post itself and copy its address — the poster's profile is never stored.",
  NOT_A_POST_LINK: "That link is a group or channel, not a post. Open the post itself and copy its address.",
};

const problem = (code: LinkProblemCode): LinkResult => ({ ok: false, problem: { code, message: LINK_MESSAGES[code] } });

/** Generic shorteners: refused, because expanding them would mean fetching them. */
const SHORTENERS = new Set([
  "bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "buff.ly", "is.gd", "cutt.ly", "rebrand.ly", "shorturl.at",
  "rb.gy", "tiny.cc", "lnkd.in", "fb.me", "fb.watch", "amzn.to", "s.id", "v.gd", "shorte.st", "bl.ink",
]);

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|igshid|igsh|si|ref|ref_src|ref_url|share_id|mibextid|rdt|context|s|feature|app|sfnsn)$/i;

/** Hostname → platform, by exact host or a subdomain of it. */
const PLATFORM_HOSTS: ReadonlyArray<[string, DemandPlatform]> = [
  ["reddit.com", "reddit"],
  ["facebook.com", "facebook"],
  ["t.me", "telegram"],
  ["telegram.me", "telegram"],
  ["x.com", "x"],
  ["twitter.com", "x"],
  ["youtube.com", "youtube"],
  ["instagram.com", "instagram"],
  ["quora.com", "quora"],
  ["linkedin.com", "linkedin"],
  ["whatsapp.com", "whatsapp"],
  ["wa.me", "whatsapp"],
];

export function platformOfHost(host: string): DemandPlatform {
  const h = host.toLowerCase();
  for (const [domain, platform] of PLATFORM_HOSTS) if (h === domain || h.endsWith(`.${domain}`)) return platform;
  return "web";
}

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function cleanQuery(u: URL, keep: readonly string[] | null): string {
  const out = new URLSearchParams();
  for (const [k, v] of u.searchParams) {
    if (TRACKING_PARAMS.test(k)) continue;
    if (keep && !keep.includes(k)) continue;
    out.append(k, v);
  }
  const q = out.toString();
  return q ? `?${q}` : "";
}

const segmentsOf = (u: URL) => u.pathname.split("/").filter(Boolean);
const looksLikeContact = (s: string) => /@|%40/.test(s);

export function parseSourceLink(raw: string): LinkResult {
  const input = String(raw ?? "").trim();
  if (!input) return problem("MALFORMED_URL");
  if (/^http:\/\//i.test(input) || /^(javascript|data|ftp|file|vbscript):/i.test(input)) return problem("INSECURE_URL");
  if (!/^https:\/\//i.test(input)) return problem(/^[a-z][a-z0-9+.-]*:/i.test(input) ? "INSECURE_URL" : "MALFORMED_URL");
  if (input.length > DEMAND_LIMITS.urlMax + 200 || /\s/.test(input)) return problem("MALFORMED_URL");

  let u: URL;
  try {
    u = new URL(input);
  } catch {
    return problem("MALFORMED_URL");
  }
  if (u.username || u.password) return problem("MALFORMED_URL");
  if (u.port && u.port !== "443") return problem("MALFORMED_URL");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return problem("MALFORMED_URL");
  if (/^\d+(\.\d+){3}$/.test(host) || host.split(".").some((label) => label.startsWith("xn--"))) return problem("MALFORMED_URL");
  if (SHORTENERS.has(host)) return problem("SHORTENER_NOT_ALLOWED");
  if (looksLikeContact(u.pathname) || looksLikeContact(u.search)) return problem("PROFILE_LINK_NOT_ALLOWED");

  const seg = segmentsOf(u);
  const done = (url: string, platform: DemandPlatform, externalId: string | null): LinkResult =>
    url.length > DEMAND_LIMITS.urlMax
      ? problem("MALFORMED_URL")
      : { ok: true, link: { url, host: new URL(url).hostname, platform, externalId } };

  /* platform short links that can be expanded without a request */
  if (host === "youtu.be") {
    const id = seg[0];
    return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? done(`https://www.youtube.com/watch?v=${id}`, "youtube", `video:${id}`) : problem("MALFORMED_URL");
  }
  if (host === "redd.it") {
    const id = seg[0];
    return id && /^[a-z0-9]{4,12}$/i.test(id) ? done(`https://www.reddit.com/comments/${id.toLowerCase()}/`, "reddit", `t3_${id.toLowerCase()}`) : problem("MALFORMED_URL");
  }

  const platform = platformOfHost(host);
  switch (platform) {
    case "reddit": {
      if (seg[0] === "u" || seg[0] === "user") return problem("PROFILE_LINK_NOT_ALLOWED");
      if (seg[0] === "r" && seg[2] === "s") return problem("SHORTENER_NOT_ALLOWED"); // /r/<sub>/s/<code> share links
      const ci = seg.indexOf("comments");
      const postId = ci >= 0 ? seg[ci + 1] : undefined;
      if (!postId || !/^[a-z0-9]{4,12}$/i.test(postId)) return problem("NOT_A_POST_LINK");
      const sub = seg[0] === "r" && seg[1] ? `r/${seg[1]}/` : "";
      const commentId = seg[ci + 3];
      const id = postId.toLowerCase();
      if (commentId && /^[a-z0-9]{4,12}$/i.test(commentId)) {
        const cid = commentId.toLowerCase();
        return done(`https://www.reddit.com/${sub}comments/${id}/_/${cid}/`, "reddit", `t1_${cid}`);
      }
      return done(`https://www.reddit.com/${sub}comments/${id}/`, "reddit", `t3_${id}`);
    }
    case "youtube": {
      if (seg[0]?.startsWith("@") || ["channel", "c", "user"].includes(seg[0] ?? "")) return problem("PROFILE_LINK_NOT_ALLOWED");
      const v = u.searchParams.get("v");
      const lc = u.searchParams.get("lc");
      if (seg[0] === "watch" && v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) {
        if (lc && /^[A-Za-z0-9_.-]{6,80}$/.test(lc)) {
          return done(`https://www.youtube.com/watch?v=${v}&lc=${lc}`, "youtube", `comment:${lc}`);
        }
        return done(`https://www.youtube.com/watch?v=${v}`, "youtube", `video:${v}`);
      }
      if (["shorts", "live"].includes(seg[0] ?? "") && seg[1] && /^[A-Za-z0-9_-]{6,20}$/.test(seg[1])) {
        return done(seg[0] === "shorts" ? `https://www.youtube.com/shorts/${seg[1]}` : `https://www.youtube.com/watch?v=${seg[1]}`, "youtube", `video:${seg[1]}`);
      }
      if (seg[0] === "post" && seg[1] && /^[A-Za-z0-9_-]{6,40}$/.test(seg[1])) {
        return done(`https://www.youtube.com/post/${seg[1]}`, "youtube", `post:${seg[1]}`);
      }
      return problem("NOT_A_POST_LINK");
    }
    case "x": {
      const si = seg.indexOf("status");
      const id = si >= 0 ? seg[si + 1] : undefined;
      if (!id || !/^\d{1,25}$/.test(id)) return seg.length <= 1 ? problem("PROFILE_LINK_NOT_ALLOWED") : problem("NOT_A_POST_LINK");
      // The handle is dropped: x.com/i/status/<id> opens the same post.
      return done(`https://x.com/i/status/${id}`, "x", id);
    }
    case "facebook": {
      if (seg[0] !== "groups") {
        return seg[0] === "permalink.php" || seg[0] === "profile.php" || seg.length <= 3 ? problem("PROFILE_LINK_NOT_ALLOWED") : problem("NOT_A_POST_LINK");
      }
      const group = seg[1];
      const kind = seg[2];
      const postId = seg[3];
      if (!group || !/^[A-Za-z0-9._-]{1,80}$/.test(group)) return problem("NOT_A_POST_LINK");
      if ((kind !== "posts" && kind !== "permalink") || !postId || !/^\d{1,25}$/.test(postId)) return problem("NOT_A_POST_LINK");
      const comment = u.searchParams.get("comment_id");
      const tail = comment && /^\d{1,25}$/.test(comment) ? `?comment_id=${comment}` : "";
      return done(`https://www.facebook.com/groups/${group}/posts/${postId}/${tail}`, "facebook", tail ? `${postId}_${comment}` : postId);
    }
    case "telegram": {
      if (seg[0]?.startsWith("+") || seg[0] === "joinchat") return problem("NOT_A_POST_LINK");
      const parts = seg[0] === "s" ? seg.slice(1) : seg;
      if (parts[0] === "c" && parts[1] && /^\d{3,20}$/.test(parts[1]) && parts[2] && /^\d{1,12}$/.test(parts[2])) {
        return done(`https://t.me/c/${parts[1]}/${parts[2]}`, "telegram", `c/${parts[1]}/${parts[2]}`);
      }
      const channel = parts[0];
      const message = parts[1];
      if (!channel || !/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(channel)) return problem("NOT_A_POST_LINK");
      if (!message || !/^\d{1,12}$/.test(message)) return problem("NOT_A_POST_LINK");
      return done(`https://t.me/${channel}/${message}`, "telegram", `${channel}/${message}`);
    }
    case "instagram": {
      const kind = seg[0];
      const code = seg[1];
      if ((kind === "p" || kind === "reel") && code && /^[A-Za-z0-9_-]{5,40}$/.test(code)) {
        return done(`https://www.instagram.com/${kind}/${code}/`, "instagram", code);
      }
      return seg.length === 1 ? problem("PROFILE_LINK_NOT_ALLOWED") : problem("NOT_A_POST_LINK");
    }
    case "quora": {
      if (seg[0] === "profile") return problem("PROFILE_LINK_NOT_ALLOWED");
      const question = seg[0];
      if (!question || !/^[A-Za-z0-9-]{3,200}$/.test(question)) return problem("NOT_A_POST_LINK");
      // An /answer/<Name> link names the person who answered: keep the question.
      return done(`https://${host}/${question}`, "quora", question);
    }
    case "linkedin": {
      if (seg[0] === "in" || seg[0] === "pub") return problem("PROFILE_LINK_NOT_ALLOWED");
      const tail = seg.join("/");
      const activity = tail.match(/(?:urn:li:activity:|activity-)(\d{10,25})/)?.[1];
      if (!activity) return seg[0] === "posts" ? problem("PROFILE_LINK_NOT_ALLOWED") : problem("NOT_A_POST_LINK");
      return done(`https://www.linkedin.com/feed/update/urn:li:activity:${activity}/`, "linkedin", activity);
    }
    case "whatsapp": {
      if (host === "wa.me") return problem("PROFILE_LINK_NOT_ALLOWED"); // wa.me/<phone number>
      if (host === "chat.whatsapp.com") return problem("NOT_A_POST_LINK"); // a group invite
      if (seg[0] === "channel" && seg[1] && /^[A-Za-z0-9]{10,40}$/.test(seg[1])) {
        const msg = seg[2] && /^\d{1,12}$/.test(seg[2]) ? `/${seg[2]}` : "";
        return done(`https://whatsapp.com/channel/${seg[1]}${msg}`, "whatsapp", `${seg[1]}${msg}`);
      }
      return problem("NOT_A_POST_LINK");
    }
    default: {
      // Any other public site: a forum thread, a blog comment. Paths that
      // name a member are refused like any profile.
      if (/(^|\/)(user|users|u|profile|profiles|member|members|author|people|@[^/]*)(\/|$)/i.test(u.pathname)) {
        return problem("PROFILE_LINK_NOT_ALLOWED");
      }
      const path = u.pathname === "/" ? "/" : u.pathname.replace(/\/{2,}/g, "/");
      return done(`https://${host}${path}${cleanQuery(u, null)}`, "web", null);
    }
  }
}
