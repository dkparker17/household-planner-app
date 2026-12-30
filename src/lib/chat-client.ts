import type { Activity, BatchUndo, ChatEvent, Decision, Exchange, SendRefusal } from "@/server/data";
import { localDate } from "./dates";
import { send, type SignedOut } from "./task-client";

type Refused<T> = Extract<T, { ok: false }>;
export type ChatRefusal = SendRefusal | { ok: false; reason: "chat_off" } | SignedOut;

/** Calls `onEvent` for each line as it arrives. A piece of the stream can end anywhere, even inside a letter. */
export async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: ChatEvent) => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split("\n");
    rest = lines.pop()!; // Not finished yet.
    for (const line of lines) if (line) onEvent(JSON.parse(line));
  }
}

export const chatClient = {
  list: () => send<{ available: boolean; exchanges: Exchange[] }, never>("GET", "/chat"),
  activity: () => send<{ activity: Activity[] }, never>("GET", "/activity"),
  decide: (id: string, approve: boolean) =>
    send<Omit<Extract<Decision, { ok: true }>, "ok">, Refused<Decision>>("POST", `/chat/confirmations/${id}`, {
      approve,
      today: localDate(new Date()), // It may finish a task that repeats.
    }),
  undo: (id: string) =>
    send<Omit<Extract<BatchUndo, { ok: true }>, "ok">, Refused<BatchUndo>>("POST", `/chat/${id}/undo`, {}),

  /**
   * Returns a refusal, or null once the server has the message, even if the connection
   * drops partway: the server finishes anyway. Throws if it may never have arrived.
   */
  async send(id: string, text: string, onEvent: (event: ChatEvent) => void): Promise<ChatRefusal | null> {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, text, timeZone }),
      signal: AbortSignal.timeout(300_000),
    });
    const type = response.headers.get("content-type") ?? "";
    if (response.ok && response.body && type.includes("ndjson")) {
      await readEvents(response.body, onEvent).catch(() => {});
      return null;
    }
    if (!type.includes("application/json")) throw new Error(`Unexpected response: ${response.status}`);
    return response.json();
  },
};
