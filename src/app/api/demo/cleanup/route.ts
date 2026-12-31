import { demoApi, isDemo } from "@/server/data";
import { respond } from "../../respond";

/**
 * Called once a day by Vercel, so that ended demos are also deleted when nobody visits. It needs no
 * password: whoever calls it, it deletes only what had to go anyway.
 */
export async function GET() {
  return isDemo() ? respond(demoApi.cleanUp()) : new Response(null, { status: 404 });
}
