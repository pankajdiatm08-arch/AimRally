import { fail, failFromError, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import { closeLiveRoom } from "@/lib/live";

export const dynamic = "force-dynamic";

async function sweep(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail("FORBIDDEN", "Scheduled room cleanup is not configured.", 403);
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return fail("FORBIDDEN", "Invalid scheduled cleanup credentials.", 403);
  }
  try {
    const expired = await serviceStore().liveDelivery.expireLiveRooms();
    const providerResults = await Promise.all(expired.map(async (room) => {
      try {
        return await closeLiveRoom(room.provider, room.roomRef);
      } catch (error) {
        console.error(`[live] scheduled provider cleanup failed for ${room.sessionId}`, error);
        return false;
      }
    }));
    return ok({ closed: expired.length, providerCleanupSucceeded: providerResults.filter(Boolean).length });
  } catch (error) {
    return failFromError(error);
  }
}

export const POST = sweep;
export const GET = sweep;
