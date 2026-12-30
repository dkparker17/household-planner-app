import { dashboardApi } from "@/server/data";
import { respondToChange } from "../../../respond";

/** Pins it for the person asking, or takes the pin off. */
export async function PUT(request: Request, { params }: RouteContext<"/api/dashboards/[id]/pin">) {
  const { id } = await params;
  return respondToChange(request, ({ pinned }) => dashboardApi.pin(id, pinned));
}
