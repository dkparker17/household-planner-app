import { taskApi } from "@/server/data";
import { respond, respondToChange } from "../respond";

export const GET = () => respond(taskApi.list());

export const POST = (request: Request) => respondToChange(request, (body) => taskApi.create(body));
