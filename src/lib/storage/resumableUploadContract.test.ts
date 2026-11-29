import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";

/**
 * Supabase's signed-token TUS flow uses the ordinary resumable endpoint with
 * the token in `x-signature`. A plausible-looking `/resumable/sign` suffix
 * returns no TUS resource at all, so pin the vendor contract in a source scan
 * until a credential-backed storage integration test can run in QA.
 */
describe("signed resumable-upload contract", () => {
  const provider = readFileSync(join(process.cwd(), "src/lib/storage/supabase.ts"), "utf8");
  const client = readFileSync(join(process.cwd(), "src/lib/storage/tusClient.ts"), "utf8");
  // The chunk-size constant lives with the other seam constants, not in the
  // client that merely receives it via TusUploadTarget.chunkSize — the
  // original assertion checked tusClient.ts, where the literal never appears.
  const providerConstants = readFileSync(join(process.cwd(), "src/lib/storage/provider.ts"), "utf8");

  it("uses the direct storage hostname and the documented resumable endpoint", () => {
    expect(provider).toContain(".storage.supabase.co/storage/v1/upload/resumable`");
    expect(provider).not.toContain("/storage/v1/upload/resumable/sign");
  });

  it("sends the signed upload token as x-signature", () => {
    expect(client).toContain('"x-signature": target.token');
  });

  it("keeps the provider-required six MiB chunk size", () => {
    expect(providerConstants).toContain("TUS_CHUNK_BYTES = 6 * 1024 * 1024");
    expect(provider).toContain("TUS_CHUNK_BYTES");
  });
});
