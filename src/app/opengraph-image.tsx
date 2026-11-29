import { ImageResponse } from "next/og";
import { brand } from "@/config/brand";

export const runtime = "edge";
export const alt = `${brand.name} — ${brand.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", padding: 80, background: "linear-gradient(135deg,#0f172a,#312e81)", color: "white" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
        <div style={{ width: 88, height: 88, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 22, background: "#6366f1", fontSize: 48, fontWeight: 900 }}>{brand.mark}</div>
        <div style={{ fontSize: 64, fontWeight: 900 }}>{brand.name}</div>
      </div>
      <div style={{ marginTop: 36, maxWidth: 980, fontSize: 36, lineHeight: 1.25, color: "#e0e7ff" }}>
        Learn live. Pool demand. Work with verified experts. Keep proof of what you achieved.
      </div>
    </div>,
    size,
  );
}
