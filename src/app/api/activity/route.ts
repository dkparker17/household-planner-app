import { activityApi } from "@/server/data";
import { respond } from "../respond";

export const GET = () => respond(activityApi.list());
