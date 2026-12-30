import { searchApi } from "@/server/data";
import { respondToChange } from "../respond";

/** A POST, so that what someone types stays out of the server's request logs. */
export async function POST(request: Request) {
  return respondToChange(request, ({ text }) => searchApi.find(text));
}
