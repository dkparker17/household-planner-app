import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import {
  finishMessage,
  listExchanges,
  recentWords,
  waitingPlans,
  startMessage,
  type Exchange,
  type NewMessage,
  type Problem,
  type SendRefusal,
  type Usage,
} from "../data/chat";
import { clockIn, isTimeZone } from "../../lib/time-zone";
import { withViewer } from "../data/access";
import { listMembers } from "../data/household";
import type { Viewer } from "../data/viewer";
import { inOrder } from "../db/in-order";
import type { Database } from "../db/types";
import type { Claude } from "./claude";
import { buildSystem } from "./prompt";
import { toolDefinitions } from "./schemas";
import { createToolbox } from "./tools";

export const MAX_ROUNDS = 8;
/** Below the platform's 5 minutes, so there is time left to save what happened. */
const TIME_LIMIT = 240_000;

/** What the browser hears while it waits. `done` is the saved result and replaces everything before it. */
export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "changed" }
  | { type: "done"; exchange: Exchange | null };

class Failed extends Error {
  constructor(readonly problem: Problem) {
    super(problem);
  }
}

type Deps = { db: Database; claude: Claude; now?: Date; timeLimit?: number };

/**
 * Accepts a message, or says why not. `finished` settles when the answer has been
 * saved. It never rejects, and it carries on if the browser goes away.
 */
export async function answerMessage(
  deps: Deps,
  viewer: Viewer,
  input: NewMessage,
  timeZone: unknown,
  emit: (event: ChatEvent) => void,
): Promise<{ ok: true; finished: Promise<void> } | SendRefusal> {
  if (!isTimeZone(timeZone)) return { ok: false, reason: "invalid" };
  const message = await withViewer(deps.db, viewer, (db) => startMessage(db, viewer, input));
  if (!message.ok) return message;
  return { ok: true, finished: finish(deps, viewer, message, timeZone, emit) };
}

async function finish(
  deps: Deps,
  viewer: Viewer,
  message: { id: string; text: string },
  timeZone: string,
  emit: (event: ChatEvent) => void,
) {
  const { db, claude } = deps;
  const usage: Usage = { rounds: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  try {
    let outcome: { reply: string } | { problem: Problem };
    try {
      outcome = { reply: await converse(deps, viewer, message, timeZone, emit, usage) };
    } catch (error) {
      outcome = { problem: explain(error) };
    }
    await withViewer(db, viewer, (db) => finishMessage(db, viewer, message.id, { ...outcome, model: claude.model, usage }));
    // On its own, so that failing to read it back can't undo saving it.
    const [exchange] = await withViewer(db, viewer, (db) => listExchanges(db, viewer, message.id));
    emit({ type: "done", exchange: exchange ?? null });
  } catch (error) {
    // Left as "working", which reads as interrupted after a few minutes.
    console.error("[chat] could not save an answer:", error instanceof Error ? error.name : "unknown error");
    emit({ type: "done", exchange: null });
  }
}

/** Asks Claude, runs the tools it wants, and repeats until it answers in words. */
async function converse(
  { db, claude, now = new Date(), timeLimit = TIME_LIMIT }: Deps,
  viewer: Viewer,
  message: { id: string; text: string },
  timeZone: string,
  emit: (event: ChatEvent) => void,
  usage: Usage,
): Promise<string> {
  const signal = AbortSignal.timeout(timeLimit);
  const [members, earlier, drafts] = await withViewer(db, viewer, (db) =>
    inOrder([
      () => listMembers(db, viewer),
      () => recentWords(db, viewer, message.id),
      () => waitingPlans(db, viewer),
    ]),
  );
  const system = buildSystem(members, timeZone, now, drafts.length);
  const today = clockIn(now.toISOString(), timeZone).slice(0, 10);
  const toolbox = createToolbox({ db, viewer, members, messageId: message.id, timeZone, today });
  // Only added to, never edited: Claude's own blocks have to go back exactly as they came.
  const messages: Anthropic.MessageParam[] = [
    ...earlier.flatMap(({ text, reply }): Anthropic.MessageParam[] => [
      { role: "user", content: text },
      { role: "assistant", content: reply },
    ]),
    { role: "user", content: message.text },
  ];
  const said: string[] = [];
  let resent = false;

  while (usage.rounds < MAX_ROUNDS) {
    usage.rounds += 1;
    const mayUseTools = usage.rounds < MAX_ROUNDS && !toolbox.usedUp();
    let started = false;
    const answer = await claude.ask(
      { system, tools: toolDefinitions, messages, mayUseTools },
      (text) => {
        // Words from separate steps are separate paragraphs.
        emit({ type: "text", text: !started && said.length > 0 ? `\n\n${text}` : text });
        started = true;
      },
      signal,
    );
    count(usage, answer.usage);

    // Tool calls are only complete, and only safe to run, when this is "tool_use".
    if (answer.stop_reason === "schema_enforcement_failed" && !resent) {
      resent = true;
      continue;
    }
    if (answer.stop_reason === "refusal") throw new Failed("declined");
    if (answer.stop_reason === "max_tokens" || answer.stop_reason === "model_context_window_exceeded") {
      throw new Failed("too_long");
    }
    const words = answer.content.flatMap((block) => (block.type === "text" ? block.text : [])).join("");
    if (words.trim()) said.push(words.trim());
    if (answer.stop_reason === "end_turn") return said.join("\n\n");

    const calls = answer.content.filter((block) => block.type === "tool_use");
    if (answer.stop_reason !== "tool_use" || calls.length === 0 || !mayUseTools) throw new Failed("error");
    signal.throwIfAborted();
    messages.push({ role: "assistant", content: answer.content });
    messages.push({ role: "user", content: await toolbox.runAll(calls) });
    emit({ type: "changed" });
  }
  throw new Failed("error");
}

function count(total: Usage, used: Anthropic.Usage) {
  total.input += used.input_tokens;
  total.output += used.output_tokens;
  total.cacheRead += used.cache_read_input_tokens ?? 0;
  total.cacheWrite += used.cache_creation_input_tokens ?? 0;
}

/** Logs codes only. Messages and tasks never go to the server's logs. */
function explain(error: unknown): Problem {
  if (error instanceof Failed) return error.problem;
  if (error instanceof Anthropic.APIUserAbortError || (error instanceof Error && error.name === "TimeoutError")) {
    return "timeout";
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (error instanceof Anthropic.APIConnectionError) return "unavailable";
  if (error instanceof Anthropic.APIError) {
    console.error("[chat] Claude API error:", error.status ?? "none", error.type ?? "unknown", error.requestID ?? "");
    if ([401, 402, 403, 404].includes(error.status ?? 0) || error.type === "billing_error") return "setup";
    return error.status === 400 || error.status === 413 ? "error" : "unavailable";
  }
  console.error("[chat] unexpected error:", error instanceof Error ? error.name : "unknown");
  return "error";
}
