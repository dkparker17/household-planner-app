import { appearanceApi } from "@/server/data";
import { respondToChange } from "../respond";

export const PATCH = (request: Request) => respondToChange(request, (changes) => appearanceApi.update(changes));
