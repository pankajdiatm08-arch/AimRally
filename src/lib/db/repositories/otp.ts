/**
 * Phone verification challenges.
 *
 * Both operations are security-definer RPCs, not table writes. The reason is
 * that `phone_verifications` has no client select policy at all — an OTP
 * hash is nobody's business, including its owner's — and because
 * `profiles.phone_verified` must only ever be set by a successful
 * redemption, never by a route that decides it feels right.
 */
import { assertOk, assertVerdict, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

export function otpRepo(client: ClientGetter) {
  return {
    async request(
      phone: string,
      codeHash: string,
      ttlSeconds: number
    ): Promise<{ sendsRemaining: number; expiresInSeconds: number }> {
      const sb = await client();
      const { data, error } = await sb.rpc("request_phone_otp", {
        p_phone: phone, p_code_hash: codeHash, p_ttl_secs: ttlSeconds,
      });
      assertOk(error);
      const r = (data ?? {}) as { sends_remaining?: number; expires_in_seconds?: number };
      return {
        sendsRemaining: r.sends_remaining ?? 0,
        expiresInSeconds: r.expires_in_seconds ?? ttlSeconds,
      };
    },

    /** The only path that sets profiles.phone_verified. */
    async verify(phone: string, codeHash: string): Promise<void> {
      const sb = await client();
      const { data, error } = await sb.rpc("verify_phone_otp", {
        p_phone: phone, p_code_hash: codeHash,
      });
      assertOk(error);
      // 272: a wrong code is a returned verdict, so its attempt is counted.
      assertVerdict(data);
    },
  };
}

export type OtpRepo = ReturnType<typeof otpRepo>;
