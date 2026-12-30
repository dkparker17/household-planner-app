import { eventApi } from "@/server/data";
import { respondToChange } from "../../../respond";

/** Undoes a deletion. */
export async function POST(request: Request, { params }: RouteContext<"/api/events/[id]/undo">) {
  const { id } = await params;
  return respondToChange(request, ({ version, date }) => eventApi.restore(id, version, date));
}
