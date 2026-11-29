import { ok } from "@/lib/api/response";
import { getConfig } from "@/lib/config/flags";

/** Public. Powers all flag-dependent rendering. Dormant verticals absent. */
export async function GET() {
  const cfg = await getConfig();
  return ok({ flags: cfg.flags, verticals: cfg.verticals, degraded: cfg.degraded });
}
