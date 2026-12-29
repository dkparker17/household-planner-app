import type Anthropic from "@anthropic-ai/sdk";
import type { Ask, Claude } from "@/server/chat/claude";

type Content = { text?: string; tools?: [name: string, input: unknown][]; stop?: Anthropic.StopReason };
/** What the fake says next. A function can look at the request, for example to use an ID from a tool result. */
export type Turn = Content | ((request: Ask) => Content | Promise<Content>);

let next = 0;

export function message({ text, tools = [], stop }: Content): Anthropic.Message {
  const content = [
    // The real one sends these, and expects them back unchanged.
    { type: "thinking", thinking: "", signature: `signature-${(next += 1)}` },
    ...(text ? [{ type: "text", text, citations: null }] : []),
    ...tools.map(([name, input]) => ({ type: "tool_use", id: `toolu_${(next += 1)}`, name, input })),
  ];
  return {
    id: `msg_${(next += 1)}`,
    type: "message",
    role: "assistant",
    model: "fake",
    content,
    stop_reason: stop ?? (tools.length > 0 ? "tool_use" : "end_turn"),
    stop_sequence: null,
    usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 3, cache_creation_input_tokens: 2 },
  } as unknown as Anthropic.Message;
}

/** Follows a script, so tests need no key and cost nothing. Records every request it was sent. */
export function fakeClaude(...turns: Turn[]): Claude & { asked: Ask[] } {
  const asked: Ask[] = [];
  return {
    model: "fake",
    asked,
    async ask(request, onText, signal) {
      // A copy, because the conversation keeps growing afterwards.
      asked.push(structuredClone(request));
      const turn = turns[asked.length - 1];
      if (!turn) throw new Error("The script has no more turns.");
      const reply = message(typeof turn === "function" ? await turn(request) : turn);
      signal.throwIfAborted();
      for (const block of reply.content) if (block.type === "text") onText(block.text);
      return reply;
    },
  };
}

/** The results of the last step's tool calls, as Claude would read them. */
export function results(request: Ask): { isError: boolean; body: Record<string, unknown> }[] {
  const last = request.messages.at(-1)!.content;
  if (typeof last === "string") return [];
  return last.flatMap((block) =>
    block.type === "tool_result"
      ? [{ isError: block.is_error === true, body: JSON.parse(block.content as string) }]
      : [],
  );
}
