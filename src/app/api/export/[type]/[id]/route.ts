import { exportApi, type ItemRef } from "@/server/data";
import { respond } from "../../../respond";

/** With ?date=, one date of a repeating event. */
export async function GET(request: Request, { params }: RouteContext<"/api/export/[type]/[id]">) {
  const item = (await params) as ItemRef; // Checked by the function it goes to.
  return respond(exportApi.get(item, new URL(request.url).searchParams.get("date") ?? undefined));
}
