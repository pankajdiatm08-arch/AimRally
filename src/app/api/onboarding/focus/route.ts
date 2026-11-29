import { fail,failFromError,failValidation,ok } from "@/lib/api/response";
import { learnerFocusSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * ⚠️  THIS ROUTE DOES NOT WRITE THE NAME, AND A VERSION OF IT BRIEFLY DID.
 *
 *     `/settings/profile` needed to edit `full_name`, and the first attempt
 *     extended `learnerFocusSchema` and this handler to do it — before
 *     noticing that `PATCH /api/me` has accepted `username`, `fullName`,
 *     `preferredLanguage` and `timezone` all along via `patchMeSchema`. The
 *     missing piece was never the endpoint; it was that no UI called it.
 *
 *     So this stays about the learning focus and the editor sends the name to
 *     `/api/me`. Two endpoints writing one column is how they drift.
 */
export async function GET(){const guard=await requireRole(["learner"]);if(!guard.ok)return fail(guard.code,guard.message,guard.status);try{return ok(await store().v16.learnerFocus());}catch(e){return failFromError(e);}}
export async function PUT(req:Request){const guard=await requireRole(["learner"]);if(!guard.ok)return fail(guard.code,guard.message,guard.status);const parsed=learnerFocusSchema.safeParse(await req.json().catch(()=>({})));if(!parsed.success)return failValidation(parsed.error);try{return ok(await store().v16.saveLearnerFocus({...parsed.data,institutionName:parsed.data.institutionName??null,areaOfStudy:parsed.data.areaOfStudy??null}));}catch(e){return failFromError(e);}}
