import { tagApi } from "@/server/data";
import { respondToChange } from "../../respond";

type Context = RouteContext<"/api/tags/[id]">;

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, (body) => tagApi.update(id, body));
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, () => tagApi.remove(id));
}
