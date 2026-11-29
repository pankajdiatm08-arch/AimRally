import { NextResponse } from "next/server";
import { DEMO_ACCESS_COOKIE, DEMO_ACCESS_TTL_SECONDS, verifyDemoAccessToken } from "@/lib/demo/access";

export async function GET(req: Request) {
  if (process.env.STAKEHOLDER_DEMO_MODE !== "true") {
    return new NextResponse("Not found", { status: 404 });
  }
  const url = new URL(req.url);
  const token = url.searchParams.get("token");
  const secret = process.env.STAKEHOLDER_DEMO_SIGNING_SECRET ?? "";
  if (!(await verifyDemoAccessToken(token, secret))) {
    return new NextResponse(
      "Stakeholder demo access is unavailable or has expired. Return to the main site and launch a new demo session.",
      { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Robots-Tag": "noindex, nofollow" } },
    );
  }
  const response = NextResponse.redirect(new URL("/login", req.url), 303);
  response.cookies.set({
    name: DEMO_ACCESS_COOKIE,
    value: token!,
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: DEMO_ACCESS_TTL_SECONDS,
  });
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}
