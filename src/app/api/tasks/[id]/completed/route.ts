import { taskApi } from "@/server/data";
import { respondToChange } from "../../../respond";

export async function PUT(request: Request, { params }: RouteContext<"/api/tasks/[id]/completed">) {
  const { id } = await params;
  return respondToChange(request, ({ completed, today }) => taskApi.setCompleted(id, completed, today));
}
