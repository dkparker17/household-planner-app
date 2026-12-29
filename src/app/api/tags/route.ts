import { tagApi } from "@/server/data";
import { respond, respondToChange } from "../respond";

export const GET = () => respond(tagApi.list());

export const POST = (request: Request) => respondToChange(request, (body) => tagApi.create(body));
