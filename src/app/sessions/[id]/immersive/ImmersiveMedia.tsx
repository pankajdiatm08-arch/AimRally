"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import FileInput from "@/components/ui/FileInput";
import { Rotate3d, Upload } from "lucide-react";
import SectionPanel from "@/components/layout/SectionPanel";

type Item = { id: string; mediaType: string; title: string; url: string | null; mimeType: string | null; visibility: string };

function Panorama({ url, title }: { url: string; title: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [x, setX] = useState(50), [drag, setDrag] = useState<{ start: number; origin: number } | null>(null);
  return (
    <div>
      <div
        ref={ref}
        role="img"
        aria-label={`360 panorama: ${title}`}
        className="h-64 cursor-grab rounded-xl bg-cover bg-center shadow-inner sm:h-96"
        style={{ backgroundImage: `url(${url})`, backgroundPosition: `${x}% center` }}
        onPointerDown={(e) => { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDrag({ start: e.clientX, origin: x }); }}
        onPointerMove={(e) => { if (!drag) return; const w = ref.current?.clientWidth || 600; setX(Math.max(0, Math.min(100, drag.origin - (e.clientX - drag.start) / w * 100))); }}
        onPointerUp={() => setDrag(null)}
      />
      <p className="mt-2 text-sm text-muted-foreground">Drag sideways to look around. For a full tour, open a linked tour.</p>
    </div>
  );
}

/*
 * 9 Oct colour pass: shared media on a brand panel (white cards on it), the
 * empty state saying what belongs here, and the two partner forms on their
 * own brand panel. Behaviour unchanged.
 */
export default function ImmersiveMedia({ sessionId, isMentor }: { sessionId: string; isMentor: boolean }) {
  const [items, setItems] = useState<Item[]>([]), [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    const r = await fetch(`/api/sessions/${sessionId}/immersive`, { cache: "no-store" });
    const j = await r.json();
    if (j.ok) setItems(j.data.items);
  }, [sessionId]);
  useEffect(() => { void load(); }, [load]);

  async function addExternal(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget; // held before the await: currentTarget is null after it
    const f = new FormData(formEl);
    const r = await fetch(`/api/sessions/${sessionId}/immersive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaType: "external_tour", title: f.get("title"), externalUrl: f.get("url"), visibility: "participants" }) });
    const j = await r.json();
    setMsg(j.ok ? "Tour link added." : j.error?.message ?? "Could not add");
    if (j.ok) { formEl.reset(); await load(); }
  }

  async function uploadPanorama(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget; // held before the await: currentTarget is null after it
    const f = new FormData(formEl);
    const file = f.get("file");
    if (!(file instanceof File)) return;
    const up = new FormData();
    up.set("sessionId", sessionId);
    up.set("file", file);
    const u = await fetch("/api/sessions/materials/upload", { method: "POST", body: up });
    const uj = await u.json();
    if (!uj.ok) { setMsg(uj.error?.message ?? "Upload failed"); return; }
    const r = await fetch(`/api/sessions/${sessionId}/immersive`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaType: "panorama360", title: f.get("title"), storagePath: uj.data.storagePath, mimeType: file.type, visibility: "participants" }) });
    const j = await r.json();
    setMsg(j.ok ? "Panorama added." : j.error?.message ?? "Could not register panorama");
    if (j.ok) { formEl.reset(); await load(); }
  }

  return (
    <div className="space-y-5">
      <SectionPanel tone="brand" icon={Rotate3d} title="Shared with this class">
        <div className="space-y-4">
          {items.map((i) => (
            <article key={i.id} className="card p-5">
              <h3 className="font-bold">{i.title}</h3>
              {i.mediaType === "panorama360" && i.url ? (
                <div className="mt-3"><Panorama url={i.url} title={i.title} /></div>
              ) : i.mediaType === "video_walkthrough" && i.url ? (
                <a className="btn-ghost mt-3 inline-flex" href={i.url} target="_blank" rel="noopener noreferrer">Open video walkthrough</a>
              ) : i.url ? (
                <a className="btn-ghost mt-3 inline-flex" href={i.url} target="_blank" rel="noopener noreferrer">Open {i.mediaType.replace("_", " ")}</a>
              ) : null}
            </article>
          ))}
          {items.length === 0 && (
            <div className="card p-5">
              <p className="font-bold text-foreground">Nothing shared yet.</p>
              <p className="mt-1 text-sm text-foreground">
                A 360° photo of a room or a link to a site tour appears here once {isMentor ? "you add one below" : "it is added"}.
              </p>
            </div>
          )}
        </div>
      </SectionPanel>

      {isMentor && (
        <SectionPanel tone="brand" icon={Upload} title="Add media">
          <div className="grid gap-4 md:grid-cols-2">
            <form onSubmit={uploadPanorama} className="card space-y-3 p-5">
              <h3 className="font-bold">Upload 360 panorama</h3>
              <label className="block"><span className="label">Media title</span><input name="title" aria-label="Media title" className="input" placeholder="Kitchen / room / site panorama" required /></label>
              <div className="block"><label className="label" htmlFor="panorama-file">360 panorama file</label><FileInput id="panorama-file" name="file" accept="image/jpeg,image/png,image/webp" required buttonLabel="Choose an image" /></div>
              <button className="btn-primary">Upload panorama</button>
            </form>
            <form onSubmit={addExternal} className="card space-y-3 p-5">
              <h3 className="font-bold">Link a professional tour</h3>
              <label className="block"><span className="label">Tour title</span><input name="title" aria-label="Tour title" className="input" placeholder="Property walkthrough" required /></label>
              <label className="block"><span className="label">External tour URL</span><input name="url" aria-label="External tour URL" className="input" type="url" placeholder="https://…" required /></label>
              {/* "separate HTTPS destination" is pinned by verify-v13. */}
              <p className="text-sm text-muted-foreground">Opens as a separate HTTPS destination, never inside this page.</p>
              <button className="btn-primary">Add tour link</button>
            </form>
          </div>
        </SectionPanel>
      )}

      {msg && <p role="status" className="text-sm font-semibold text-foreground">{msg}</p>}
    </div>
  );
}
