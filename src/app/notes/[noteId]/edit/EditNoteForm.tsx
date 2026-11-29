"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import SheetSelect from "@/components/ui/SheetSelect";
import FileInput from "@/components/ui/FileInput";

const ALLOWED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);

type Initial = {
  title: string; body: string | null; vertical: string | null;
  hasAttachment: boolean; attachmentContentType: string | null;
};

export default function EditNoteForm({
  noteId, initial, verticals,
}: { noteId: string; initial: Initial; verticals: { key: string; label: string }[] }) {
  const router = useRouter();
  const [title, setTitle] = useState(initial.title);
  const [body, setBody] = useState(initial.body ?? "");
  const [vertical, setVertical] = useState(initial.vertical ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [removeAttachment, setRemoveAttachment] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const keepingExistingAttachment = initial.hasAttachment && !removeAttachment && !file;
  const canSubmit = title.trim().length >= 3 && (body.trim().length > 0 || file != null || keepingExistingAttachment);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      let attachmentPath: string | null = null;
      let attachmentContentType: string | null = null;

      if (file) {
        const form = new FormData();
        form.append("file", file);
        const uploadRes = await fetch("/api/notes/attachment-upload", { method: "POST", body: form });
        const uploadJson = await uploadRes.json();
        if (!uploadJson.ok) { setError(uploadJson.error?.message ?? "Could not upload the attachment."); return; }
        attachmentPath = uploadJson.data.storagePath;
        attachmentContentType = uploadJson.data.contentType;
      }

      const res = await fetch(`/api/notes/${noteId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title, body: body || null, vertical: vertical || null,
          attachmentPath, attachmentContentType, removeAttachment,
        }),
      });
      const json = await res.json();
      if (!json.ok) { setError(json.error?.message ?? "Could not save this note."); return; }
      router.push(`/notes/${noteId}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">Your note</h2>
        <p className="mt-1 text-sm text-muted-foreground">The title and text readers see first.</p>
        <div className="mt-4 space-y-4">
          <label className="block">
            <span className="label">Title</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
          </label>

          <label className="block">
            <span className="label">Note text</span>
            <textarea className="input min-h-48 leading-relaxed" value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} />
          </label>
        </div>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">A photo or PDF</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {initial.hasAttachment ? "Keep the current file, replace it, or remove it." : "Add a photographed page or a PDF if it helps."}
        </p>
        <div className="mt-4 space-y-4">
          {initial.hasAttachment && !file && (
            <label className="flex min-h-[2.75rem] items-center gap-2 text-sm text-foreground">
              <input type="checkbox" className="h-4 w-4" checked={removeAttachment} onChange={(e) => setRemoveAttachment(e.target.checked)} />
              Remove the current attachment
            </label>
          )}

          {/* `htmlFor`, not a wrapping label: FileInput's button is itself a
              label, and a label may not sit inside another. */}
          <div>
            <label className="label" htmlFor="note-attachment">
              {initial.hasAttachment ? "Replace attachment (optional, up to 5 MB)" : "Attach a photo or PDF (optional, up to 5 MB)"}
            </label>
            <FileInput
              id="note-attachment"
              accept="application/pdf,image/jpeg,image/png"
              onChange={(e) => {
                const picked = e.target.files?.[0] ?? null;
                if (picked && !ALLOWED_TYPES.has(picked.type)) {
                  setError("Upload a PDF, JPEG or PNG.");
                  setFile(null);
                  // Cleared, so the picker does not go on naming a refused file.
                  e.target.value = "";
                  return;
                }
                setError("");
                setFile(picked);
              }}
            />
          </div>
        </div>
      </section>

      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold">Track</h2>
        <p className="mt-1 text-sm text-muted-foreground">Helps people preparing for the same thing find it.</p>
        {/* `htmlFor`, not a wrapping label: a SheetSelect is two controls, and
            a wrapping label names only the first — hidden on a phone. */}
        <div className="mt-4">
          <label className="label" htmlFor="note-vertical">Track (optional)</label>
          <SheetSelect
            id="note-vertical"
            label="Track (optional)"
            value={vertical}
            onValueChange={setVertical}
            groups={[{ options: [{ value: "", label: "No specific track" }, ...verticals.map((v) => ({ value: v.key, label: v.label }))] }]}
          />
        </div>
      </section>

      {error && <p role="alert" className="text-sm font-semibold text-destructive">{error}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn-primary" disabled={!canSubmit || busy} onClick={() => void submit()}>
          {busy ? "Saving…" : "Save changes"}
        </button>
        <Link href={`/notes/${noteId}`} className="btn-ghost">Cancel</Link>
      </div>
    </div>
  );
}
