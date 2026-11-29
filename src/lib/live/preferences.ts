/**
 * A user-controlled media preference. This cookie can only reduce media
 * capability (video -> audio); it never grants access or bypasses a flag.
 */
export const LIVE_MEDIA_PREFERENCE_COOKIE = "mp_live_media";
export type LiveMediaPreference = "auto" | "audio";

export function liveMediaPreferenceFromCookieHeader(
  cookieHeader: string | null | undefined
): LiveMediaPreference {
  if (!cookieHeader) return "auto";
  for (const part of cookieHeader.split(";")) {
    const [rawName, ...rawValue] = part.trim().split("=");
    if (rawName !== LIVE_MEDIA_PREFERENCE_COOKIE) continue;
    const value = decodeURIComponent(rawValue.join("=") || "");
    return value === "audio" ? "audio" : "auto";
  }
  return "auto";
}
