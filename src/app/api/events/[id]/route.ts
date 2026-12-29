import { eventApi } from "@/server/data";
import { respond, respondToChange } from "../../respond";

type Context = RouteContext<"/api/events/[id]">;

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  return respond(eventApi.get(id));
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, ({ version, changes }) => eventApi.update(id, version, changes));
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, () => eventApi.remove(id));
}
