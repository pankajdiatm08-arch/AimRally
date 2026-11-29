/**
 * 237 — the Supabase Vault half of the secrets seam (`src/lib/secrets`).
 *
 * ⚠️  ONLY MEANINGFUL THROUGH `serviceStore()`. The three functions are
 *     granted to `service_role` alone and also refuse any other JWT role in
 *     their bodies. A request-scoped store calling these gets FORBIDDEN.
 *
 * ⚠️  NO VALUE IS EVER IN AN ERROR FROM HERE. The SQL raises codes and
 *     sentences that name no secret, and `src/lib/secrets/vault.ts` drops
 *     even those in favour of its own code.
 */
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

export function secretsRepo(client: ClientGetter) {
  return {
    /** Store a value in Vault for one owner and purpose. Returns `vault:<uuid>`. */
    async vaultPut(ownerId: string, purpose: string, value: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("secret_vault_put", { p_owner_id: ownerId, p_purpose: purpose, p_value: value });
      assertOk(error);
      return String(data ?? "");
    },

    /** The value, only for its owner and purpose. */
    async vaultReveal(ref: string, ownerId: string, purpose: string): Promise<string> {
      const sb = await client();
      const { data, error } = await sb.rpc("secret_vault_reveal", { p_ref: ref, p_owner_id: ownerId, p_purpose: purpose });
      assertOk(error);
      return String(data ?? "");
    },

    /** Delete (or, where the role may not delete, overwrite). Idempotent. */
    async vaultDestroy(ref: string): Promise<boolean> {
      const sb = await client();
      const { data, error } = await sb.rpc("secret_vault_destroy", { p_ref: ref });
      assertOk(error);
      return data === true;
    },
  };
}

export type SecretsRepo = ReturnType<typeof secretsRepo>;
