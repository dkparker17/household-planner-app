import type { ServerResponse } from "node:http";
import type Anthropic from "@anthropic-ai/sdk";

/** Sends a finished message the way the Claude API streams one. */
export function sendAsStream(response: ServerResponse, message: Anthropic.Message) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type: string, data: object) =>
    response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);

  send("message_start", { message: { ...message, content: [], stop_reason: null } });
  for (const [index, block] of message.content.entries()) {
    const delta = (value: object) => send("content_block_delta", { index, delta: value });
    if (block.type === "text") {
      send("content_block_start", { index, content_block: { ...block, text: "" } });
      for (const text of block.text.match(/[^]{1,8}/g) ?? []) delta({ type: "text_delta", text });
    } else if (block.type === "tool_use") {
      send("content_block_start", { index, content_block: { ...block, input: {} } });
      for (const part of JSON.stringify(block.input).match(/[^]{1,8}/g) ?? []) {
        delta({ type: "input_json_delta", partial_json: part });
      }
    } else if (block.type === "thinking") {
      send("content_block_start", { index, content_block: { ...block, signature: "" } });
      delta({ type: "signature_delta", signature: block.signature });
    }
    send("content_block_stop", { index });
  }
  send("message_delta", {
    delta: { stop_reason: message.stop_reason, stop_sequence: null },
    usage: { output_tokens: message.usage.output_tokens },
  });
  send("message_stop", {});
  response.end();
}
