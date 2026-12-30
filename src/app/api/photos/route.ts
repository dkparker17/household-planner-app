import { MAX_PHOTO_BYTES } from "@/lib/photo";
import { isSignedIn, photoApi } from "@/server/data";
import { isFromOtherSite, respond, respondToChange } from "../respond";

/** Your own photo. The body is the file itself. */
export async function PUT(request: Request) {
  if (isFromOtherSite(request)) return new Response(null, { status: 403 });
  if (!(await isSignedIn())) return respond(Promise.resolve({ ok: false, reason: "signed_out" }));
  const file = await readUpTo(request, MAX_PHOTO_BYTES);
  return respond(file ? photoApi.save(file) : Promise.resolve({ ok: false, reason: "photo_too_big" }));
}

export const DELETE = (request: Request) => respondToChange(request, () => photoApi.remove());

/** Stops as soon as there is too much, whatever size the request claimed to be. */
async function readUpTo(request: Request, limit: number): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > limit) {
      await reader?.cancel();
      return null;
    }
    parts.push(part.value);
  }
  return Buffer.concat(parts);
}
