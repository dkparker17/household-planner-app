import { demoApi, isDemo } from "@/server/data";
import { respondToChange } from "../respond";

const onlyInDemo = (answer: (request: Request) => Promise<Response>) => async (request: Request) =>
  isDemo() ? answer(request) : new Response(null, { status: 404 });

/** Makes a household for this visitor and signs them in to it. */
export const POST = onlyInDemo((request) => respondToChange(request, (visitor) => demoApi.start(visitor)));

/** Signs the visitor in as the other person of their household. */
export const PUT = onlyInDemo((request) => respondToChange(request, () => demoApi.switchPerson()));
