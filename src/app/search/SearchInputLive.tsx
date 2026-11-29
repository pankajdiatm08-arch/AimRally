"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

const DEBOUNCE_MS = 400;
/** Per the product decision: results start appearing from the third
 *  character onward, matching the familiar "type and see" search feel
 *  rather than requiring a full word or an explicit submit. */
const MIN_LIVE_CHARS = 3;

/**
 * The explicit "Search" button/Enter-to-submit path (the surrounding
 * `<form method="GET">` in page.tsx) is untouched and still works
 * immediately — this only ADDS a debounced live update on top of it, so
 * URL-based filters stay shareable and bookmarkable exactly as the page's
 * own comment already promises; typing just updates that same URL instead
 * of requiring an explicit click for the third character onward.
 */
export default function SearchInputLive({ initialQuery, topic = null }: { initialQuery: string; topic?: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState(initialQuery);
  // Short until mounted on a wide screen: the server cannot know the width,
  // and the full hint was cut off at 360px ("…a partner's name").
  const [wide, setWide] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 640px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  function onChange(next: string) {
    setValue(next);
    if (timer.current) clearTimeout(timer.current);

    const trimmed = next.trim();
    if (trimmed.length > 0 && trimmed.length < MIN_LIVE_CHARS) return;

    timer.current = setTimeout(() => {
      const form = document.getElementById("search-form") as HTMLFormElement | null;
      const params = new URLSearchParams();
      if (trimmed) params.set("q", trimmed);
      const vertical = (form?.elements.namedItem("vertical") as HTMLSelectElement | null)?.value;
      const language = (form?.elements.namedItem("language") as HTMLSelectElement | null)?.value;
      const free = (form?.elements.namedItem("free") as HTMLInputElement | null)?.checked;
      if (vertical) params.set("vertical", vertical);
      if (language) params.set("language", language);
      if (free) params.set("free", "1");
      router.replace(`/search?${params.toString()}`);
    }, DEBOUNCE_MS);
  }

  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-muted-foreground" aria-hidden />
      <input
        id="q"
        name="q"
        className="input pl-10 text-base"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        /*
          ⚠️  THE PLACEHOLDER IS THE ONLY PLACE ANYONE LEARNS WHAT SEARCH
              CAN DO.

              187 made a partner's name and their verified credential
              searchable — and nothing said so, which is the same as not
              having built it. A person's name and the credential they hold
              are how learners actually refer to a class between themselves:
              a name passed on by a friend, or the qualification somebody
              earned.

              A topic first, then a person, then a credential — in that
              order, because the topic is what most people arrive with.

              (3 Oct 2026: the credential example was an exam name and year.
              That is one vertical's vocabulary on a product that is not one
              vertical, so it now says "a credential" and names none.)

              (13 Oct: the topic follows the learner's field, and a phone
              gets only the topic — the rest never fitted at 360px.)
        */
        placeholder={
          topic
            ? (wide ? `${topic}, a partner's name, or a credential…` : `e.g. ${topic}`)
            : (wide ? "A topic, a partner's name, or a credential…" : "A topic or a partner's name")
        }
      />
    </div>
  );
}
