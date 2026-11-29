/**
 * ═══════════════════════════════════════════════════════════════════════
 *  STORAGE SEAM
 * ═══════════════════════════════════════════════════════════════════════
 *  One entry point, one env var, same rules on all three sides:
 *
 *      DB_DRIVER=mock       local disk under mock-data/storage/
 *      DB_DRIVER=pglite     local disk under mock-data/storage/
 *      DB_DRIVER=supabase   private Supabase Storage bucket
 *
 *  It follows the data driver deliberately. A mock database paired with a
 *  real document bucket is a configuration nobody wants by accident.
 *
 *  ⚠️  `pglite` USED TO BE MISSING FROM THAT LIST, AND FROM THE CODE.
 *
 *      This read `DB_DRIVER === "mock" ? LocalStorage : SupabaseStorage`, so
 *      on `pglite` it handed every upload to `SupabaseStorage` — with no
 *      Supabase project behind it. **`POST /api/verify/upload` answered 500
 *      on every attempt**, meaning mentor verification, the one thing a
 *      partner must do before they can teach, was completely broken on the
 *      driver the whole test strategy runs on.
 *
 *      Third instance of "there are three drivers, not two" after phone
 *      sign-in and sign-up — which is why the predicate now has a NAME
 *      (`LOCAL_DB`) instead of being spelled out ad hoc at each site. See
 *      the note on it in `src/lib/db/client.ts`.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { LOCAL_DB } from "@/lib/db";
import { LocalStorage } from "./local";
import { VERIFICATION_BUCKET, type StorageProvider } from "./provider";
import { SupabaseStorage } from "./supabase";

const instances = new Map<string, StorageProvider>();

export function storage(bucket: string = VERIFICATION_BUCKET): StorageProvider {
  const cached = instances.get(bucket);
  if (cached) return cached;

  // A static import rather than a lazy require: src/lib/db/client.ts already
  // imports the Supabase SDK unconditionally, so deferring it here saved
  // nothing — and `require` inside an ES module is a Turbopack hazard.
  // SupabaseStorage constructs no client until its first call.
  const provider: StorageProvider =
    LOCAL_DB ? new LocalStorage(bucket) : new SupabaseStorage(bucket);

  instances.set(bucket, provider);
  return provider;
}

export {
  ALLOWED_DOCUMENT_TYPES, ALLOWED_IMAGE_TYPES, MAX_DOCUMENT_BYTES, MAX_IMAGE_BYTES,
  MEDIA_BUCKET, NOTE_ATTACHMENTS_BUCKET, SIGNED_URL_TTL_SECONDS,
  StorageError, TUS_CHUNK_BYTES, VERIFICATION_BUCKET, extensionFor, imageExtensionFor,
  mediaAssetPath, noteAttachmentPath, verificationDocumentPath,
} from "./provider";
export type {
  DirectUploadGrant, StorageObjectInfo, StorageProvider, StorageDriver,
} from "./provider";
