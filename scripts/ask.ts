import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

async function read(question: string, hidden: boolean): Promise<string> {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal.");
  // Whatever readline would echo goes nowhere if the answer is a secret.
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: hidden ? silent : process.stdout, terminal: true, historySize: 0 });
  lines.on("SIGINT", () => {
    console.log("\nStopped.");
    process.exit(1);
  });
  // Only now, because until readline has taken over, the terminal itself shows whatever is pasted.
  process.stdout.write(question);
  try {
    return (await lines.question("")).trim();
  } finally {
    lines.close();
    if (hidden) process.stdout.write("\n");
  }
}

export const ask = (question: string) => read(question, false);
export const askSecretly = (question: string) => read(question, true);
