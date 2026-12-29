import { taskApi } from "@/server/data";
import { respondToChange } from "../../../respond";

export async function POST(request: Request, { params }: RouteContext<"/api/tasks/[id]/undo">) {
  const { id } = await params;
  return respondToChange(request, ({ action, version }) => taskApi.undo(id, action, version));
}
