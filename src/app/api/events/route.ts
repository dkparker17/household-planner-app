import { eventApi } from "@/server/data";
import { respond, respondToChange } from "../respond";

/** The days to show, such as /api/events?from=2027-01-01&to=2027-01-31. */
export function GET(request: Request) {
  const days = new URL(request.url).searchParams;
  return respond(eventApi.list(days.get("from"), days.get("to")));
}

export const POST = (request: Request) => respondToChange(request, (body) => eventApi.create(body));
