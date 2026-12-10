"use client";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";

/**
 * The landing page's search box. Same rule as `/search` (14 Oct, measured by
 * `probe:field-examples`): "Try “BPSC answer writing”, a partner’s name, or a
 * credential" did not fit a phone at 320, 360 or 390px, so a phone gets only
 * the topic and a wider screen the full hint. Short until mounted: the server
 * cannot know the width. `topic` comes from the one shared source.
 */
export default function HomeSearchInput({ topic }: { topic: string | null }) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const placeholder = topic
    ? (wide ? `Try “${topic}”, a partner’s name, or a credential` : `e.g. ${topic}`)
    : (wide ? "Search a topic, a partner’s name or a credential" : "A topic or a partner’s name");
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input id="home-outcome-search" name="q" className="input h-12 scroll-mt-24 pl-10" placeholder={placeholder} />
    </div>
  );
}
