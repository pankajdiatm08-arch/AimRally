/**
 * Local-disk storage driver — the offline counterpart to Supabase Storage.
 *
 * Files land under <MOCK_DATA_DIR>/storage/ (or mock-data/storage/ by default), which is gitignored. "Private" here
 * means the same thing it means in production: nothing is served unless a
 * signed, expiring URL is presented. The signature is a real HMAC rather
 * than a stub, so the read route exercises the same failure modes the
 * Supabase driver would.
 *
 * Never reachable in production — see index.ts.
 */
import { createHmac, timingSafeEqual } from "crypto";
import {
  createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync,
  statSync, writeFileSync,
} from "fs";
import { dirname, join, normalize, resolve, sep } from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import {
  StorageError, type StorageProvider, type StreamUploadInput, type UploadInput,
  VERIFICATION_BUCKET,
} from "./provider";

const MOCK_DATA_ROOT = process.env.MOCK_DATA_DIR
  ? resolve(process.cwd(), process.env.MOCK_DATA_DIR)
  : join(process.cwd(), "mock-data");
const ROOT = join(MOCK_DATA_ROOT, "storage");

const SECRET =
  process.env.STORAGE_LOCAL_SECRET ??
  "local-driver-only-never-used-against-real-storage";

/** Refuse anything that could escape the storage root. */
function resolveWithin(path: string): string {
  const target = normalize(join(ROOT, path));
  if (!target.startsWith(ROOT + sep)) {
    throw new StorageError("FORBIDDEN", "path escapes the storage root");
  }
  return target;
}

export function signLocalPath(path: string, expiresAtMs: number): string {
  return createHmac("sha256", SECRET).update(`${path}:${expiresAtMs}`).digest("hex");
}

/** A download signature binds both attachment mode and its safe display name. */
export function signLocalDownloadPath(path: string, expiresAtMs: number, filename: string): string {
  return createHmac("sha256", SECRET)
    .update(`${path}:${expiresAtMs}:download:${safeFilename(filename)}`)
    .digest("hex");
}

export function verifyLocalSignature(path: string, expiresAtMs: number, signature: string): boolean {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < Date.now()) return false;
  const expected = signLocalPath(path, expiresAtMs);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyLocalDownloadSignature(
  path: string, expiresAtMs: number, filename: string, signature: string,
): boolean {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs < Date.now()) return false;
  const expected = signLocalDownloadPath(path, expiresAtMs, filename);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function readLocalObject(path: string): Buffer {
  const target = resolveWithin(path);
  if (!existsSync(target)) throw new StorageError("NOT_FOUND", "no such object");
  return readFileSync(target);
}

export class LocalStorage implements StorageProvider {
  readonly driver = "local" as const;
  constructor(readonly bucket: string = VERIFICATION_BUCKET) {}

  async put({ path, body }: UploadInput): Promise<void> {
    const target = resolveWithin(join(this.bucket, path));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(body));
  }

  async putStream({ path, body }: StreamUploadInput): Promise<void> {
    const target = resolveWithin(join(this.bucket, path));
    const temporary = `${target}.uploading`;
    mkdirSync(dirname(target), { recursive: true });
    try {
      await pipeline(
        Readable.fromWeb(body as unknown as import("stream/web").ReadableStream),
        createWriteStream(temporary, { flags: "wx" })
      );
      renameSync(temporary, target);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }

  async createUploadGrant(): Promise<{ driver: "local" }> {
    return { driver: "local" };
  }

  async stat(path: string): Promise<{ sizeBytes: number; contentType: string | null }> {
    const target = resolveWithin(join(this.bucket, path));
    if (!existsSync(target)) throw new StorageError("NOT_FOUND", "no such object");
    const extension = target.toLowerCase().split(".").pop();
    const contentType = extension === "mp4" ? "video/mp4"
      : extension === "vtt" ? "text/vtt"
      : null;
    return { sizeBytes: statSync(target).size, contentType };
  }

  async signedUrl(path: string, expiresInSeconds: number): Promise<string> {
    const scoped = `${this.bucket}/${path}`;
    const expiresAt = Date.now() + expiresInSeconds * 1000;
    const params = new URLSearchParams({
      path: scoped,
      exp: String(expiresAt),
      sig: signLocalPath(scoped, expiresAt),
    });
    return `/api/storage/local?${params.toString()}`;
  }

  async signedDownloadUrl(path: string, expiresInSeconds: number, filename: string): Promise<string> {
    const scoped = `${this.bucket}/${path}`;
    const expiresAt = Date.now() + expiresInSeconds * 1000;
    const safeName = safeFilename(filename);
    const params = new URLSearchParams({
      path: scoped,
      exp: String(expiresAt),
      download: "1",
      name: safeName,
      sig: signLocalDownloadPath(scoped, expiresAt, safeName),
    });
    return `/api/storage/local?${params.toString()}`;
  }

  async remove(path: string): Promise<void> {
    const target = resolveWithin(join(this.bucket, path));
    rmSync(target, { force: true });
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
