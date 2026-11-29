/**
 * 235 — fixture posts for the fake provider. TEST DATA, not vocabulary: the
 * matcher knows none of these words from here; it reads them through the
 * vocabulary tables like any real post.
 */
import type { ConnectorPost } from "./types";

export const FAKE_POSTS: readonly ConnectorPost[] = [
  {
    url: "https://www.reddit.com/r/bpsc/comments/f",
    text: "बीपीएससी इंटरव्यू की तैयारी के लिए कोई मेंटर चाहिए, शनिवार रविवार को",
    postedAt: null,
  },
  {
    url: "https://www.reddit.com/r/bpsc/comments/f",
    text: "BPSC mains answer writing ke liye weekend batch chahiye, koi batao",
    postedAt: null,
  },
  {
    url: "https://www.reddit.com/r/learnpython/comments/f",
    text: "Looking for a Python mentor for Django interview prep",
    postedAt: null,
  },
  {
    url: null,
    platform: "whatsapp",
    text: "বিপিএসসি ইন্টারভিউ প্রস্তুতির জন্য মেন্টর দরকার",
    postedAt: null,
  },
];
