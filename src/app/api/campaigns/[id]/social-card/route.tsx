import { ImageResponse } from "next/og";
import { brand } from "@/config/brand";
import { callerKey, consume } from "@/lib/api/rateLimit";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { fail, failDisabled } from "@/lib/api/response";
import { getConfig, isEnabled } from "@/lib/config/flags";
import { verticalLabel } from "@/lib/config/verticalLabel";
import { store } from "@/lib/db";
import { qrSvg } from "@/lib/sharing/qr";
import { absoluteUrl } from "@/lib/seo/site";

export const dynamic = "force-dynamic";

const FORMATS = {
  instagram: { width: 1080, height: 1080, label: "Instagram" },
  whatsapp: { width: 1080, height: 1920, label: "WhatsApp" },
  linkedin: { width: 1200, height: 627, label: "LinkedIn" },
} as const;

type CardFormat = keyof typeof FORMATS;

function money(paise: number) {
  return paise === 0 ? "Free" : `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isEnabled("enableCampaignSocialCards"))) return failDisabled();
  const gate = await consumeBoth("socialCard", callerKey(req), consume);
  if (!gate.allowed) return fail("RATE_LIMITED", "Too many campaign-card requests. Try again shortly.", 429);
  const { id } = await ctx.params;
  const campaign = await store().campaigns.summary(id);
  if (!campaign) return fail("NOT_FOUND", "No such campaign.", 404);

  const url = new URL(req.url);
  const format = url.searchParams.get("format") ?? "instagram";
  const campaignUrl = absoluteUrl(`/campaigns/${campaign.id}`);
  const download = url.searchParams.get("download") === "1";

  if (format === "qr") {
    const svg = qrSvg(campaignUrl);
    return new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="campaign-${campaign.id}-qr.svg"`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (!(format in FORMATS)) return fail("VALIDATION_FAILED", "Unknown social-card format.", 422, "format");
  const spec = FORMATS[format as CardFormat];
  const config = await getConfig();
  const domain = verticalLabel(config.verticals, campaign.verticalKey);
  const remaining = Math.max(0, campaign.floorLearners - campaign.learnerCount);
  const progress = Math.min(100, Math.round((campaign.learnerCount / Math.max(1, campaign.floorLearners)) * 100));
  const qr = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(campaignUrl))}`;

  const response = new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: spec.height > 1000 ? 84 : 58, background: "linear-gradient(145deg,#07111f 0%,#0f1f36 55%,#172554 100%)", color: "white", fontFamily: "sans-serif" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", fontSize: 28, fontWeight: 800, letterSpacing: -1 }}>{brand.name}</div>
          <div style={{ display: "flex", padding: "10px 18px", borderRadius: 999, background: "rgba(255,255,255,.12)", fontSize: 22 }}>{domain}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", marginTop: spec.height > 1000 ? 120 : 20, gap: 22 }}>
          <div style={{ display: "flex", fontSize: spec.height > 1000 ? 72 : 54, lineHeight: 1.04, fontWeight: 900, letterSpacing: -2, maxWidth: "92%" }}>{campaign.title}</div>
          {campaign.description && <div style={{ display: "flex", fontSize: spec.height > 1000 ? 32 : 25, lineHeight: 1.35, color: "rgba(255,255,255,.76)", maxWidth: "88%" }}>{campaign.description.slice(0, 220)}</div>}
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: spec.height > 1000 ? "column" : "row", gap: 28, alignItems: spec.height > 1000 ? "stretch" : "flex-end" }}>
        <div style={{ display: "flex", flex: 1, flexDirection: "column", gap: 18 }}>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            <div style={{ display: "flex", padding: "14px 18px", borderRadius: 18, background: "rgba(255,255,255,.1)", fontSize: 25, fontWeight: 800 }}>{money(campaign.perLearnerPaise)} / learner</div>
            <div style={{ display: "flex", padding: "14px 18px", borderRadius: 18, background: "rgba(255,255,255,.1)", fontSize: 25, fontWeight: 800 }}>{campaign.learnerCount} committed</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 23, fontWeight: 700 }}>
              <span>{campaign.viable ? "Threshold reached" : `${remaining} more to unlock`}</span><span>{campaign.learnerCount} / {campaign.floorLearners}</span>
            </div>
            <div style={{ display: "flex", width: "100%", height: 18, borderRadius: 999, background: "rgba(255,255,255,.14)", overflow: "hidden" }}>
              <div style={{ display: "flex", width: `${progress}%`, height: "100%", borderRadius: 999, background: "#67e8f9" }} />
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 21, color: "rgba(255,255,255,.68)" }}>{brand.slogan}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: 14, borderRadius: 24, background: "white", color: "#0f172a" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} width={spec.height > 1000 ? 260 : 170} height={spec.height > 1000 ? 260 : 170} alt="" />
          <div style={{ display: "flex", fontSize: 17, fontWeight: 800 }}>Scan to join</div>
        </div>
      </div>
    </div>,
    {
      width: spec.width,
      height: spec.height,
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="campaign-${campaign.id}-${format}.png"`,
      },
    }
  );
  return response;
}
