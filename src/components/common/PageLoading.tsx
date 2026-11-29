import { Loader2 } from "lucide-react";

/**
 * The loading state the deleted root `loading.tsx` used to provide, kept in
 * one place so the segment-scoped copies cannot drift apart.
 */
export default function PageLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[50vh] flex-col items-center justify-center gap-3 py-16"
    >
      <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden />
      <p className="text-sm font-semibold text-muted-foreground">{label}</p>
    </div>
  );
}
