import { chatApi } from "@/server/data";
import { respondToChange } from "../../../respond";

export async function POST(request: Request, { params }: RouteContext<"/api/chat/confirmations/[id]">) {
  const { id } = await params;
  return respondToChange(request, ({ approve, today }) => chatApi.decide(id, approve, today));
}
