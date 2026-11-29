import { NextResponse } from "next/server";
import { failDisabled } from "@/lib/api/response";
import { isEnabled } from "@/lib/config/flags";
import { createDemoAccessToken } from "@/lib/demo/access";
import { callerKey, consume } from "@/lib/api/rateLimit";

export async function POST(req: Request) {
  const gate = consume("demoLaunch", callerKey(req));
  if (!gate.allowed) {
    return NextResponse.json(
      { ok: false, error: { code: "RATE_LIMITED", message: "Too many demo launch requests. Try again shortly." } },
      { status: 429, headers: { "Retry-After": String(gate.retryAfter) } },
    );
  }
  // 404, not 403: a dormant demo endpoint should not confirm it exists.
  if (!(await isEnabled("enableStakeholderDemo"))) return failDisabled(404);
  const base = (process.env.NEXT_PUBLIC_DEMO_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const secret = process.env.STAKEHOLDER_DEMO_SIGNING_SECRET ?? "";
  if (!/^https?:\/\//i.test(base) || secret.length < 32) {
    return NextResponse.json({ ok: false, error: { code: "NOT_CONFIGURED", message: "Stakeholder demo deployment is not configured." } }, { status: 503 });
  }
  const token = await createDemoAccessToken(secret);
  const target = new URL("/demo-access", base);
  target.searchParams.set("token", token);
  return NextResponse.redirect(target, 303);
}
