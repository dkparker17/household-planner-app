import { eventApi } from "@/server/data";
import { respondToChange } from "../respond";

export const POST = (request: Request) => respondToChange(request, (body) => eventApi.create(body));
