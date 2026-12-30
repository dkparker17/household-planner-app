import { linkApi, type ItemRef } from "@/server/data";
import { respond, respondToChange } from "../../../respond";

type Context = RouteContext<"/api/links/[type]/[id]">;

export async function GET(_request: Request, { params }: Context) {
  const item = (await params) as ItemRef; // Checked by the function it goes to.
  return respond(linkApi.list(item));
}

export async function PUT(request: Request, { params }: Context) {
  const item = (await params) as ItemRef;
  return respondToChange(request, ({ other, linked }) => linkApi.set(item, other, linked));
}
