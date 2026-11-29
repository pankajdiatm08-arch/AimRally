"use client";
import { useState } from "react";
// ⚠️  V17 FIX: `Linkedin` is not exported by the installed lucide-react
//     (1.28.0) — see AssessmentAttemptClient.tsx for the same fix.
import { Copy, ExternalLink, Share2 } from "lucide-react";
import { copyText, shareOrCopy } from "@/lib/sharing/copyText";
export default function PublicResultShare({ title }: { title: string }) {
  const [message, setMessage] = useState("");
  // `copyText`/`shareOrCopy` never throw: a bare `clipboard.writeText` here
  // raised an uncaught rejection on any non-secure origin.
  const said = (ok: boolean) => setMessage(ok ? "Verification link copied." : "This browser would not let us copy — the link is in the address bar.");
  async function act(kind: "native" | "copy" | "linkedin") { const url = window.location.href; const text = `I completed “${title}”. View my verified result.`; if (kind === "linkedin") { window.open(`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`, "_blank", "noopener,noreferrer"); return; } if (kind === "native") { const outcome = await shareOrCopy(url, { title, text }); if (outcome === "shared" || outcome === "cancelled") return; said(outcome === "copied"); return; } said(await copyText(url)); }
  return <div><div className="flex flex-wrap gap-2"><button className="btn-ghost gap-2" onClick={() => void act("native")}><Share2 className="h-4 w-4" />Share</button><button className="btn-ghost gap-2" onClick={() => void act("copy")}><Copy className="h-4 w-4" />Copy link</button><button className="btn-ghost gap-2" onClick={() => void act("linkedin")}><ExternalLink className="h-4 w-4" />LinkedIn</button></div>{message && <p role="status" className="mt-2 text-xs font-medium text-muted-foreground">{message}</p>}</div>;
}
