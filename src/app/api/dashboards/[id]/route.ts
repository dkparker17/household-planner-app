import { dashboardApi } from "@/server/data";
import { respond, respondToChange } from "../../respond";

type Context = RouteContext<"/api/dashboards/[id]">;

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  return respond(dashboardApi.get(id));
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, ({ version, changes, takeOut }) => dashboardApi.update(id, version, changes, takeOut));
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, () => dashboardApi.remove(id));
}
