import { dashboardApi } from "@/server/data";
import { respond } from "../../../respond";

/** What is in it. With `?inside=all`, what is in the dashboards inside it too. */
export async function GET(request: Request, { params }: RouteContext<"/api/dashboards/[id]/contents">) {
  const { id } = await params;
  return respond(dashboardApi.contents(id, new URL(request.url).searchParams.get("inside") === "all"));
}
