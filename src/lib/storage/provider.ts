/**
 * ═══════════════════════════════════════════════════════════════════════
 *  STORAGE PROVIDER CONTRACT — PORTABILITY SEAM #3
 * ═══════════════════════════════════════════════════════════════════════
 *  Application code stores and reads a PATH. It never sees a URL, never
 *  sees a bucket handle, and never imports a vendor SDK.
 *
 *  Why paths and not URLs, stated once: a URL outlives its own access
 *  control the moment somebody copies it into a chat. A path plus a signed
 *  URL issued per request means a leaked link stops working on its own.
 * ═══════════════════════════════════════════════════════════════════════
 */

export type StorageDriver = "local" | "supabase";

export type UploadInput = {
  /** Object path inside the private bucket. No leading slash. */
  path: string;
  body: ArrayBuffer;
  contentType: string;
};

export type StreamUploadInput = {
  path: string;
  body: ReadableStream<Uint8Array>;
  contentType: string;
};

export type StorageObjectInfo = {
  sizeBytes: number;
  contentType: string | null;
};

export type DirectUploadGrant =
  | { driver: "local" }
  | {
      driver: "supabase_tus";
      endpoint: string;
      token: string;
      apiKey: string;
      bucket: string;
      path: string;
      chunkSize: number;
    };

export interface StorageProvider {
  readonly driver: StorageDriver;
  /** Private bucket. Nothing in it is world-readable, ever. */
  readonly bucket: string;

  put(input: UploadInput): Promise<void>;
  /** Stream a large local-development upload without buffering it in RAM. */
  putStream(input: StreamUploadInput): Promise<void>;
  /** Server-created direct-upload capability. Never persist the token. */
  createUploadGrant(path: string): Promise<DirectUploadGrant>;
  /** Exact object metadata, used before binding a path to a recording. */
  stat(path: string): Promise<StorageObjectInfo>;
  /** Short-lived read URL. Callers must not persist the result. */
  signedUrl(path: string, expiresInSeconds: number): Promise<string>;
  /**
   * Short-lived attachment URL. This is intentionally distinct from
   * `signedUrl`: playback must remain inline, while a paid offline copy must
   * ask the browser to save the file. The storage provider, not a Next route,
   * serves the bytes so a multi-gigabyte recording is never buffered by the
   * application server.
   */
  signedDownloadUrl(path: string, expiresInSeconds: number, filename: string): Promise<string>;
  remove(path: string): Promise<void>;
}

/** Signed URLs live for 5 minutes: long enough to open, short enough to leak harmlessly. */
export const SIGNED_URL_TTL_SECONDS = 300;
export const TUS_CHUNK_BYTES = 6 * 1024 * 1024;

export class StorageError extends Error {
  constructor(public readonly code: string, message?: string) {
    super(message ?? code);
    this.name = "StorageError";
  }
}

/** Documents a reviewer must be able to read, and nobody else. */
export const VERIFICATION_BUCKET = "verification-documents";

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
};

export const ALLOWED_DOCUMENT_TYPES = Object.keys(EXTENSIONS);
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export function extensionFor(contentType: string): string | null {
  return EXTENSIONS[contentType] ?? null;
}

/**
 * Path layout: userId first, so an accidental prefix listing can only ever
 * expose one person's documents rather than everybody's.
 */
export function verificationDocumentPath(args: {
  userId: string;
  submissionId: string;
  kind: string;
  extension: string;
}): string {
  return `${args.userId}/${args.submissionId}/${args.kind}.${args.extension}`;
}

/**
 * An optional attachment on a published note (113) — a photographed
 * handwritten page counts, so the same PDF/JPEG/PNG allowance and 5 MB
 * ceiling as a verification document applies here too. The bucket is
 * separate: a note's attachment is world-shareable content once the note
 * is published, a verification document never is — the two must not sit
 * in the same private bucket with the same access assumptions.
 */
export const NOTE_ATTACHMENTS_BUCKET = "note-attachments";

export function noteAttachmentPath(args: {
  userId: string;
  extension: string;
}): string {
  return `${args.userId}/${crypto.randomUUID()}.${args.extension}`;
}

/**
 * Moderated media (184) — avatars today, session previews and portfolio
 * artefacts on the same rails later.
 *
 * A third bucket rather than a third use of an existing one, because the two
 * that exist have settled access assumptions this would break: a verification
 * document is never public, a note attachment is public the moment its note
 * is, and an avatar is public only after a human approves it. Three different
 * answers to "who may read this" is three buckets.
 */
export const MEDIA_BUCKET = "media";

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export function imageExtensionFor(contentType: string): string | null {
  return IMAGE_EXTENSIONS[contentType] ?? null;
}

/** The storage prefix per media kind. Underscores only — `register_media_asset` matches `^[a-z_]+/<uid>/`. */
const MEDIA_PREFIX: Record<string, string> = {
  avatar: "avatars",
  session_preview: "session_previews",
  portfolio: "portfolio",
  workshop: "workshops",
};

/**
 * `avatars/{userId}/{assetId}/original.{ext}` — **immutable**.
 *
 * ⚠️  REPLACING A PHOTOGRAPH WRITES A NEW KEY, IT NEVER OVERWRITES ONE.
 *
 *     The asset id is in the path, so every moderation verdict is permanently
 *     about the exact bytes that were reviewed. With a mutable key
 *     (`avatars/{userId}/original`) an approved row would point at whatever
 *     was uploaded most recently — an approval could be inherited by an image
 *     no human has ever seen, which is the whole failure mode moderation
 *     exists to prevent. Caching makes it worse, not better: a CDN would keep
 *     serving the approved bytes for a while and then quietly switch.
 *
 *     Kind comes first so a bucket lifecycle rule can differ per kind later.
 *     The trade against the `userId`-first layout used by verification
 *     documents is deliberate and narrower than it looks: listing `avatars/`
 *     reveals avatars, which are public once approved, whereas listing a
 *     verification prefix would reveal identity documents that never are.
 */
export function mediaAssetPath(args: {
  kind: string;
  userId: string;
  assetId: string;
  extension: string;
}): string {
  const prefix = MEDIA_PREFIX[args.kind];
  if (!prefix) throw new StorageError("VALIDATION_FAILED", `Unknown media kind: ${args.kind}`);
  return `${prefix}/${args.userId}/${args.assetId}/original.${args.extension}`;
}
