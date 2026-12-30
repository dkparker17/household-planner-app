import { noteApi } from "@/server/data";
import { respond, respondToChange } from "../respond";

export const GET = () => respond(noteApi.list());

export const POST = (request: Request) => respondToChange(request, (body) => noteApi.create(body));
