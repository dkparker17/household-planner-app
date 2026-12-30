import { dashboardApi } from "@/server/data";
import { respondToChange } from "../../../respond";

/** Undoes a deletion. */
export async function POST(request: Request, { params }: RouteContext<"/api/dashboards/[id]/undo">) {
  const { id } = await params;
  return respondToChange(request, ({ version }) => dashboardApi.restore(id, version));
}
