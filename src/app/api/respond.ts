import type { Refusal, TagRefusal } from "@/server/data";

type Reason = Refusal["reason"] | TagRefusal["reason"] | "signed_out";
type Result = { ok: true } | { ok: false; reason: Reason };

const STATUS: Record<Reason, number> = {
  invalid: 400,
  signed_out: 401,
  owner_only: 403,
  not_found: 404,
  conflict: 409,
  name_taken: 409,
  must_be_shared: 422,
  unknown_assignee: 422,
  unknown_tag: 422,
};

export async function respond(run: Promise<Result>) {
  const result = await run;
  return Response.json(result, {
    status: result.ok ? 200 : STATUS[result.reason],
    headers: { "Cache-Control": "private, no-store" },
  });
}

/** For requests that change something: refuses other websites, then reads the JSON body. */
export async function respondToChange(
  request: Request,
  run: (body: Record<string, unknown>) => Promise<Result>,
) {
  // The session cookie is already withheld from other sites' requests. This is a second lock.
  const from = request.headers.get("sec-fetch-site");
  if (from && from !== "same-origin") return new Response(null, { status: 403 });
  const body: unknown = await request.json().catch(() => null);
  return respond(run(body && typeof body === "object" ? { ...body } : {}));
}
