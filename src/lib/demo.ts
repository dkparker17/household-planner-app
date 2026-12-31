"use client";

import { createContext, use } from "react";
import { localDate } from "./dates";
import { NO_CONNECTION, send } from "./task-client";
import { deviceTimeZone } from "./time-zone";

export const DemoContext = createContext(false);

/** Whether this is the public demo, which has no chat and no photos of its own. */
export const useDemo = () => use(DemoContext);

type Refused = { ok: false; reason: "invalid" };

/** Answers with what went wrong, or nothing if it worked. */
async function ask(method: "POST" | "PUT", body: object): Promise<string | undefined> {
  try {
    // A new household is about 250 questions to the database: quick beside it, but slow from a computer at home.
    const answer = await send<object, Refused>(method, "/demo", body, 60_000);
    if (answer.ok) return undefined;
    return answer.reason === "signed_out" ? "This demo has ended. Reload the page to start a new one." : "That didn’t work. Reload the page and try again.";
  } catch {
    return NO_CONNECTION;
  }
}

export const demoClient = {
  start: () => ask("POST", { today: localDate(new Date()), timeZone: deviceTimeZone() }),
  switchPerson: () => ask("PUT", {}),
};
