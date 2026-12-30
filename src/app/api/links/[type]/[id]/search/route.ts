import { linkApi, type ItemRef } from "@/server/data";
import { respondToChange } from "../../../../respond";

/** A POST, so that what someone types stays out of the server's request logs. */
export async function POST(request: Request, { params }: RouteContext<"/api/links/[type]/[id]/search">) {
  const item = (await params) as ItemRef;
  return respondToChange(request, ({ text }) => linkApi.find(item, text));
}
