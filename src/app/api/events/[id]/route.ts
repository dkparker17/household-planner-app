import { eventApi } from "@/server/data";
import { respond, respondToChange } from "../../respond";

type Context = RouteContext<"/api/events/[id]">;

/** One date of a repeating event is /api/events/ID?date=2027-01-14. */
export async function GET(request: Request, { params }: Context) {
  const { id } = await params;
  return respond(eventApi.get(id, new URL(request.url).searchParams.get("date") ?? undefined));
}

export async function PATCH(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, ({ version, changes, dates }) =>
    eventApi.update(id, version, changes, dates),
  );
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params;
  return respondToChange(request, ({ dates }) => eventApi.remove(id, dates));
}
