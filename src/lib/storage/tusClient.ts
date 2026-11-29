"use client";

/**
 * Minimal TUS 1.0 client for signed Supabase Storage uploads.
 *
 * Kept dependency-free so a production recording upload does not travel
 * through the Next.js process or wait for a vendor UI library. The server
 * creates the signed token; the browser sends fixed 6 MiB chunks directly
 * to the private bucket and resumes from the server's Upload-Offset after a
 * transient failure.
 */
export type TusUploadTarget = {
  driver: "supabase_tus";
  endpoint: string;
  token: string;
  apiKey: string;
  bucket: string;
  path: string;
  chunkSize: number;
};

const TUS_VERSION = "1.0.0";
const RETRY_DELAYS = [0, 1_000, 3_000, 5_000, 10_000];

function base64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function metadata(target: TusUploadTarget, contentType: string): string {
  const pairs: [string, string][] = [
    ["bucketName", target.bucket],
    ["objectName", target.path],
    ["contentType", contentType],
    ["cacheControl", "3600"],
  ];
  return pairs.map(([key, value]) => `${key} ${base64(value)}`).join(",");
}

function headers(target: TusUploadTarget): HeadersInit {
  return {
    "Tus-Resumable": TUS_VERSION,
    apikey: target.apiKey,
    "x-signature": target.token,
    "x-upsert": "false",
  };
}

async function currentOffset(location: string, target: TusUploadTarget): Promise<number> {
  const response = await fetch(location, { method: "HEAD", headers: headers(target) });
  if (!response.ok) throw new Error(`Could not resume upload (${response.status}).`);
  const offset = Number(response.headers.get("Upload-Offset") ?? "0");
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new Error("The upload server returned an invalid offset.");
  }
  return offset;
}

export async function uploadTus(
  file: File,
  target: TusUploadTarget,
  onProgress?: (percentage: number) => void
): Promise<void> {
  const created = await fetch(target.endpoint, {
    method: "POST",
    headers: {
      ...headers(target),
      "Upload-Length": String(file.size),
      "Upload-Metadata": metadata(target, file.type || "application/octet-stream"),
    },
  });
  if (!created.ok) {
    throw new Error(`Could not start the resumable upload (${created.status}).`);
  }

  const rawLocation = created.headers.get("Location");
  if (!rawLocation) throw new Error("The upload server returned no resume location.");
  const location = new URL(rawLocation, target.endpoint).toString();

  let offset = Number(created.headers.get("Upload-Offset") ?? "0");
  if (!Number.isSafeInteger(offset) || offset < 0) offset = 0;

  while (offset < file.size) {
    const end = Math.min(offset + target.chunkSize, file.size);
    const chunk = file.slice(offset, end);
    let uploaded = false;
    let lastError: unknown = null;

    for (const delay of RETRY_DELAYS) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      try {
        const response = await fetch(location, {
          method: "PATCH",
          headers: {
            ...headers(target),
            "Content-Type": "application/offset+octet-stream",
            "Upload-Offset": String(offset),
          },
          body: chunk,
        });
        if (!response.ok) throw new Error(`Upload chunk failed (${response.status}).`);
        const next = Number(response.headers.get("Upload-Offset") ?? end);
        if (!Number.isSafeInteger(next) || next <= offset || next > file.size) {
          throw new Error("The upload server returned an invalid next offset.");
        }
        offset = next;
        uploaded = true;
        onProgress?.(Math.round((offset / file.size) * 100));
        break;
      } catch (error) {
        lastError = error;
        // The request may have reached storage even when the response was
        // lost. Ask the TUS resource where it stopped before retrying.
        try {
          offset = await currentOffset(location, target);
          if (offset >= end) {
            uploaded = true;
            onProgress?.(Math.round((offset / file.size) * 100));
            break;
          }
        } catch {
          // Preserve the original error; the next retry may still recover.
        }
      }
    }

    if (!uploaded) {
      throw lastError instanceof Error ? lastError : new Error("The upload could not be resumed.");
    }
  }
}
