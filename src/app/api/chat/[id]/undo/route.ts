import { chatApi } from "@/server/data";
import { respondToChange } from "../../../respond";

export async function POST(request: Request, { params }: RouteContext<"/api/chat/[id]/undo">) {
  const { id } = await params;
  return respondToChange(request, () => chatApi.undo(id));
}
