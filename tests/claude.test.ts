import { inspect } from "node:util";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { answerMessage } from "@/server/chat/answer";
import { connectToClaude } from "@/server/chat/claude";
import { listExchanges } from "@/server/data/chat";
import { listTasks } from "@/server/data/tasks";
import type { Viewer } from "@/server/data/viewer";
import type { Database } from "@/server/db/types";
import { message } from "./helpers/claude";
import { createTestDb } from "./helpers/db";
import { addHousehold } from "./helpers/household";
import { sendAsStream } from "./helpers/stream";

// The real SDK talking to a pretend API on this machine. Nothing leaves it.

let server: Server;
let baseURL: string;
let db: Database;
let viewer: Viewer;
let reply: Parameters<typeof message>[0][] = [];
let failWith: number | null = null;
let requests: { headers: IncomingHttpHeaders; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  db = await createTestDb();
  server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    requests.push({ headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString()) });
    if (failWith) {
      // Tells the SDK not to retry, so the test is quick.
      response.writeHead(failWith, { "content-type": "application/json", "x-should-retry": "false" });
      return response.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "private words" } }));
    }
    sendAsStream(response, message(reply.shift()!));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
beforeEach(async () => {
  [viewer] = await addHousehold(db, "Alex", "Sam");
  requests = [];
  failWith = null;
});

async function say() {
  const claude = connectToClaude({ apiKey: "test-key", model: "claude-opus-5-6", baseURL });
  const id = crypto.randomUUID();
  const heard: string[] = [];
  const sent = await answerMessage({ db, claude }, viewer, { id, text: "Add milk" }, "UTC", (event) => {
    if (event.type === "text") heard.push(event.text);
  });
  if (!sent.ok) throw new Error(sent.reason);
  await sent.finished;
  return { exchange: (await listExchanges(db, viewer, id))[0], heard };
}

it("streams words, reads tool calls and sends the settings we chose", async () => {
  reply = [
    { tools: [["create_task", { title: "Buy milk", visibility: "shared" }]] },
    { text: "Added milk to your list." },
  ];
  const { exchange, heard } = await say();
  expect(exchange).toMatchObject({ status: "done", reply: "Added milk to your list." });
  expect(heard.length).toBeGreaterThan(1);
  expect(heard.join("")).toBe("Added milk to your list.");
  expect((await listTasks(db, viewer)).map((t) => t.title)).toEqual(["Buy milk"]);

  const [first, second] = requests.map((r) => r.body);
  expect(first).toMatchObject({
    model: "claude-opus-5-6",
    stream: true,
    tool_choice: { type: "auto" },
    output_config: { effort: "medium" },
    cache_control: { type: "ephemeral" },
  });
  // Opus 5.6 refuses requests that contain these.
  for (const refused of ["thinking", "temperature", "top_p", "top_k"]) expect(first).not.toHaveProperty(refused);
  // Claude's thinking has to go back exactly as it came.
  expect(second.messages).toMatchObject([{}, { content: [{ type: "thinking", signature: expect.stringMatching(/^signature-/) }, {}] }, {}]);
});

it.each([
  [401, "setup"],
  [402, "setup"],
  [404, "setup"],
  [400, "error"],
  [429, "unavailable"],
  [529, "unavailable"],
] as const)("turns a %i from the API into a plain reason", async (status, problem) => {
  failWith = status;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { exchange } = await say();
  const logged = inspect(log.mock.calls, { depth: 9 });
  log.mockRestore();
  expect(exchange).toMatchObject({ status: "failed", problem });
  expect(logged).toContain(String(status));
  expect(logged).not.toMatch(/private words|test-key|Add milk/);
});

it("says it is unavailable when the API can't be reached", async () => {
  const good = baseURL;
  baseURL = "http://127.0.0.1:1";
  const { exchange } = await say();
  baseURL = good;
  expect(exchange).toMatchObject({ status: "failed", problem: "unavailable" });
}, 20_000);
