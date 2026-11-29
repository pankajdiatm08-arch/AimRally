/**
 * Supabase Storage driver. The ONLY file outside src/lib/db and
 * src/lib/auth permitted to import the Supabase SDK — this is the storage
 * portability seam.
 *
 * The bucket is PRIVATE. Uploads and signed URLs both use the service-role
 * key, because the reader is an admin looking at somebody else's documents:
 * there is no user session that should be able to reach them under RLS.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  StorageError, TUS_CHUNK_BYTES, type StorageProvider, type StreamUploadInput,
  type UploadInput, VERIFICATION_BUCKET,
} from "./provider";

let client: SupabaseClient | null = null;

function storageClient(): SupabaseClient {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !service) {
    throw new StorageError(
      "NOT_CONFIGURED",
      "Supabase Storage needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
    );
  }
  client = createClient(url, service, { auth: { persistSession: false } });
  return client;
}

export class SupabaseStorage implements StorageProvider {
  readonly driver = "supabase" as const;
  constructor(readonly bucket: string = VERIFICATION_BUCKET) {}

  async put({ path, body, contentType }: UploadInput): Promise<void> {
    const { error } = await storageClient()
      .storage.from(this.bucket)
      .upload(path, body, { contentType, upsert: true });
    if (error) throw new StorageError("UPLOAD_FAILED", error.message);
  }

  async putStream(_input: StreamUploadInput): Promise<void> {
    throw new StorageError(
      "UNSUPPORTED",
      "Large production uploads must use the signed direct-upload grant."
    );
  }

  async createUploadGrant(path: string) {
    const { data, error } = await storageClient()
      .storage.from(this.bucket)
      .createSignedUploadUrl(path, { upsert: false });
    if (error || !data?.token) {
      throw new StorageError("SIGN_UPLOAD_FAILED", error?.message);
    }

    const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const apiKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!rawUrl || !apiKey) {
      throw new StorageError("NOT_CONFIGURED", "Supabase direct upload is not configured.");
    }
    const url = new URL(rawUrl);
    const projectRef = url.hostname.split(".")[0];
    if (!projectRef) throw new StorageError("NOT_CONFIGURED", "Invalid Supabase URL.");

    return {
      driver: "supabase_tus" as const,
      endpoint: `https://${projectRef}.storage.supabase.co/storage/v1/upload/resumable`,
      token: data.token,
      apiKey,
      bucket: this.bucket,
      path,
      chunkSize: TUS_CHUNK_BYTES,
    };
  }

  async stat(path: string): Promise<{ sizeBytes: number; contentType: string | null }> {
    const slash = path.lastIndexOf("/");
    const directory = slash >= 0 ? path.slice(0, slash) : "";
    const name = slash >= 0 ? path.slice(slash + 1) : path;
    const { data, error } = await storageClient()
      .storage.from(this.bucket)
      .list(directory, { limit: 100, search: name });
    if (error) throw new StorageError("STAT_FAILED", error.message);
    const item = data?.find((candidate) => candidate.name === name);
    if (!item) throw new StorageError("NOT_FOUND", "no such object");
    const metadata = (item.metadata ?? {}) as Record<string, unknown>;
    return {
      sizeBytes: Number(metadata.size ?? 0),
      contentType: typeof metadata.mimetype === "string" ? metadata.mimetype : null,
    };
  }

  async signedUrl(path: string, expiresInSeconds: number): Promise<string> {
    const { data, error } = await storageClient()
      .storage.from(this.bucket)
      .createSignedUrl(path, expiresInSeconds);
    if (error || !data) throw new StorageError("SIGN_FAILED", error?.message);
    return data.signedUrl;
  }

  async signedDownloadUrl(path: string, expiresInSeconds: number, filename: string): Promise<string> {
    const { data, error } = await storageClient()
      .storage.from(this.bucket)
      .createSignedUrl(path, expiresInSeconds, { download: safeFilename(filename) });
    if (error || !data) throw new StorageError("SIGN_FAILED", error?.message);
    return data.signedUrl;
  }

  async remove(path: string): Promise<void> {
    const { error } = await storageClient().storage.from(this.bucket).remove([path]);
    if (error) throw new StorageError("REMOVE_FAILED", error.message);
  }
}

/** A response header must never be built from an untrusted filename. */
function safeFilename(filename: string): string {
  const normalized = filename
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 160);
  return normalized || "recording.mp4";
}
