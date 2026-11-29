import { fail,failDisabled } from "@/lib/api/response";
import { isEnabled } from "@/lib/config/flags";
import { qrSvg } from "@/lib/sharing/qr";
import { siteUrl } from "@/lib/seo/site";

export async function GET(req:Request){
  if(!(await isEnabled("enableQrSharing")))return failDisabled();
  const url=new URL(req.url);const path=url.searchParams.get("path")??"/install";
  if(!path.startsWith("/")||path.startsWith("//")||path.length>180)return fail("VALIDATION_FAILED","QR links must be short same-site paths.",422,"path");
  const absolute=new URL(path,siteUrl()).toString();
  try{return new Response(qrSvg(absolute),{headers:{"Content-Type":"image/svg+xml; charset=utf-8","Cache-Control":"public, max-age=3600","X-Content-Type-Options":"nosniff"}});}catch{return fail("QR_TOO_LONG","This share link is too long for the built-in QR renderer. Use Copy link instead.",422);}
}
