import { noteApi } from "@/server/data";
import { respond, respondToChange } from "../../respond";

type Context = RouteContext<"/api/notes/[id]">;

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  return respond(noteApi.get(id));
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, ({ version, changes }) => noteApi.update(id, version, changes));
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, () => noteApi.remove(id));
}
