import { type DashboardRefusal, type DemoRefusal, type EventRefusal, isDemo, type Refusal, type TagRefusal } from "@/server/data";

type ChatReason = "already_sent" | "busy" | "daily_limit" | "chat_off" | "decided" | "expired";
type PhotoReason = "photo_too_big" | "not_a_photo" | "no_photos_in_demo";
type DemoReason = DemoRefusal["reason"] | "demo_bot" | "demo_limit";
type Reason = Refusal["reason"] | DashboardRefusal["reason"] | EventRefusal["reason"] | TagRefusal["reason"] | PhotoReason | DemoReason | ChatReason | "signed_out";
type Result = { ok: true } | { ok: false; reason: Reason };

const STATUS: Record<Reason, number> = {
  invalid: 400,
  page_too_long: 422,
  unknown_block: 422,
  signed_out: 401,
  owner_only: 403,
  not_found: 404,
  conflict: 409,
  name_taken: 409,
  which_dates: 422,
  all_dates_only: 422,
  too_long_to_repeat: 422,
  resets_dates: 409,
  must_be_shared: 422,
  unknown_dashboard: 422,
  private_dashboard: 422,
  inside_itself: 422,
  takes_out_shared: 409,
  unknown_assignee: 422,
  unknown_person: 422,
  unknown_tag: 422,
  ends_before_start: 422,
  needs_due_date: 422,
  time_needs_date: 422,
  already_sent: 409,
  busy: 409,
  photo_too_big: 413,
  not_a_photo: 415,
  no_photos_in_demo: 403,
  demo_bot: 403,
  demo_limit: 403,
  demo_visitor_limit: 429,
  demo_busy: 429,
  demo_all_taken: 503,
  decided: 409,
  expired: 410,
  daily_limit: 429,
  chat_off: 503,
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
  const body = await readChange(request);
  return body instanceof Response ? body : respond(run(body));
}

/** The session cookie is already withheld from other sites' requests. This is a second lock. */
export function isFromOtherSite(request: Request): boolean {
  const from = request.headers.get("sec-fetch-site");
  return from !== null && from !== "same-origin";
}

/** Far more than anyone types in a demo, and far less than the longest page of the household app. */
const MOST_IN_DEMO = 100_000;

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The body of a request that changes something, or the refusal to send back. */
export async function readChange(request: Request): Promise<Record<string, unknown> | Response> {
  if (isFromOtherSite(request)) return new Response(null, { status: 403 });
  const text = await request.text().catch(() => "");
  if (isDemo() && text.length > MOST_IN_DEMO) return respond(Promise.resolve({ ok: false, reason: "demo_limit" }));
  const body = parse(text);
  return body && typeof body === "object" ? { ...body } : {};
}
