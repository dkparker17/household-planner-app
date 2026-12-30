import { noteApi } from "@/server/data";
import { respondToChange } from "../../../respond";

/** Undoes a deletion. */
export async function POST(request: Request, { params }: RouteContext<"/api/notes/[id]/undo">) {
  const { id } = await params;
  return respondToChange(request, ({ version }) => noteApi.restore(id, version));
}
