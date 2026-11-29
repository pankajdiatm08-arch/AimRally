import { fail } from "@/lib/api/response";
import { LOCAL_DB } from "@/lib/db";
import {
  readLocalObject, verifyLocalDownloadSignature, verifyLocalSignature,
} from "@/lib/storage/local";

export const dynamic = "force-dynamic";

/**
 * Serves an object from the local storage driver, and ONLY against a valid,
 * unexpired signature. This is the offline stand-in for a Supabase signed
 * URL, so the failure modes are the same ones: wrong signature, expired
 * link, missing object.
 *
 * Hard-gated on the local drivers — in any real environment this route does
 * not exist as far as a caller can tell.
 *
 * ⚠️  THIS SAID `MOCK_DB` AND THAT WAS THE SEVENTH INSTANCE OF THE SAME BUG.
 *
 *     `src/lib/storage/index.ts` picks its provider on `LOCAL_DB`, so on
 *     `pglite` every upload is written to local disk and every signed URL
 *     points here — and this line answered **404 to all of them**. Not just
 *     avatars: verification documents, note attachments, class materials and
 *     recordings were all unreadable on the driver the whole test strategy
 *     runs on, and nothing noticed because no test ever FETCHED a signed URL
 *     rather than merely checking one was issued.
 *
 *     `LOCAL_DB = MOCK_DB || PGLITE_DB`. `MOCK_DB` means "the CSV mock", not
 *     "not production" — see the note on it in `src/lib/db/client.ts`.
 */
export async function GET(req: Request) {
  if (!LOCAL_DB) return fail("NOT_FOUND", "Not found.", 404);

  const params = new URL(req.url).searchParams;
  const path = params.get("path");
  const exp = Number(params.get("exp"));
  const sig = params.get("sig");
  const download = params.get("download") === "1";
  const filename = params.get("name") ?? "recording.mp4";

  if (!path || !sig || !Number.isFinite(exp)) {
    return fail("VALIDATION_FAILED", "Malformed signed URL.", 400);
  }
  const valid = download
    ? verifyLocalDownloadSignature(path, exp, filename, sig)
    : verifyLocalSignature(path, exp, sig);
  if (!valid) {
    return fail("FORBIDDEN", "This link is invalid or has expired.", 403);
  }

  try {
    const body = readLocalObject(path);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": contentTypeFor(path),
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safeFilename(download ? filename : path.split("/").pop() ?? "document")}"`,
        "Cache-Control": "private, no-store",
        /*
         * ⚠️  `nosniff` IS LOAD-BEARING, NOT BOILERPLATE.
         *
         *     Everything served here is a file a stranger uploaded. Without
         *     this a browser is free to ignore the declared type and sniff
         *     the bytes — so an object stored as a `.png` whose content is
         *     markup can be executed as HTML on our own origin. The upload
         *     allowlist is the first defence; this is the one that holds
         *     when the allowlist is wrong.
         */
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return fail("NOT_FOUND", "No such document.", 404);
  }
}

function safeFilename(filename: string): string {
  const normalized = filename
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 160);
  return normalized || "recording.mp4";
}

/**
 * ⚠️  DERIVED FROM THE EXTENSION, AND THE EXTENSION IS OURS.
 *
 *     This is safe only because nothing here comes from a filename a user
 *     typed: the upload routes build every key from `imageExtensionFor()` /
 *     `extensionFor()`, which map an allowlisted content type to a fixed
 *     extension. An uploader cannot choose the suffix, so they cannot
 *     choose the type served back.
 *
 *     It matters because this used to answer `application/octet-stream` for
 *     everything, which left an `<img src>` depending on browser sniffing —
 *     and `nosniff` above, correctly, forbids exactly that. The two changes
 *     have to land together: adding `nosniff` alone would have BROKEN every
 *     image on the local drivers.
 *
 *     SVG is deliberately absent. It is a document format that executes
 *     script, and it is refused at upload for that reason; if one ever
 *     reaches disk it is served as an unopenable stream rather than rendered.
 */
function contentTypeFor(path: string): string {
  const extension = path.toLowerCase().split(".").pop() ?? "";
  const types: Record<string, string> = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
    pdf: "application/pdf", mp4: "video/mp4", vtt: "text/vtt",
  };
  return types[extension] ?? "application/octet-stream";
}
