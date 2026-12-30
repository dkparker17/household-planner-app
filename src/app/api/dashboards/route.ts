import { dashboardApi } from "@/server/data";
import { respond, respondToChange } from "../respond";

export const GET = () => respond(dashboardApi.list());

export const POST = (request: Request) => respondToChange(request, (body) => dashboardApi.create(body));
