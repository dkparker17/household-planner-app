import { calendarApi } from "@/server/data";
import { respond } from "../respond";

/** The days to show, such as /api/calendar?from=2027-01-01&to=2027-01-31. */
export function GET(request: Request) {
  const days = new URL(request.url).searchParams;
  return respond(calendarApi.list(days.get("from"), days.get("to")));
}
