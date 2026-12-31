import { getAuth } from "@/server/auth";
import { isDemo } from "@/server/data";

/** The demo signs in through /api/demo, and has none of these addresses. */
const handler = (request: Request) => (isDemo() ? new Response(null, { status: 404 }) : getAuth().handler(request));

export { handler as GET, handler as POST };
