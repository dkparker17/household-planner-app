import { after } from "next/server";
import { chatApi, type ChatEvent } from "@/server/data";
import { readChange, respond } from "../respond";

/** Seconds. The most our Vercel plan allows; an answer stops itself earlier. */
export const maxDuration = 300;

export const GET = () => respond(chatApi.list());

/** Answers with one JSON object per line, as things happen. */
export async function POST(request: Request) {
  const body = await readChange(request);
  if (body instanceof Response) return body;

  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  // If the phone goes away, writing fails. The answer still finishes and is saved.
  const emit = (event: ChatEvent) => void writer.write(encoder.encode(`${JSON.stringify(event)}\n`)).catch(() => {});

  const result = await chatApi.send(body.id, body.text, body.timeZone, emit);
  if (!result.ok) return respond(Promise.resolve(result));
  void result.finished.then(() => writer.close().catch(() => {}));
  after(() => result.finished); // Keeps the server running until the answer is saved.
  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}
