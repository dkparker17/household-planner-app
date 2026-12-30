import "server-only";
import Anthropic from "@anthropic-ai/sdk";

export type Ask = {
  system: Anthropic.TextBlockParam[];
  tools: Anthropic.Tool[];
  messages: Anthropic.MessageParam[];
  /** False on the last round, so Claude has to answer in words. */
  mayUseTools: boolean;
};

/** One request to Claude. Tests pass a fake, so they need no key and cost nothing. */
export type Claude = {
  model: string;
  ask(request: Ask, onText: (text: string) => void, signal: AbortSignal): Promise<Anthropic.Message>;
};

export function connectToClaude(options: { apiKey: string; model: string; baseURL?: string }): Claude {
  const { model, ...connection } = options;
  // The SDK retries short outages by itself.
  const client = new Anthropic({ ...connection, timeout: 120_000 });
  return {
    model,
    ask({ system, tools, messages, mayUseTools }, onText, signal) {
      return client.messages
        .stream(
          {
            model,
            // Room for a draft of a dashboard with everything in it.
            max_tokens: 16_000,
            system,
            tools,
            messages,
            tool_choice: { type: mayUseTools ? "auto" : "none" },
            output_config: { effort: "medium" },
            // Later rounds repeat everything before them, so they read it from the cache.
            cache_control: { type: "ephemeral" },
          },
          { signal },
        )
        .on("text", onText)
        .finalMessage();
    },
  };
}
