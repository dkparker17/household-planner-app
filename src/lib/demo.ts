"use client";

import { createContext, use } from "react";
import type { DemoRefusal } from "@/server/data";
import { localDate } from "./dates";
import { NO_CONNECTION, send } from "./task-client";
import { deviceTimeZone } from "./time-zone";

export const DemoContext = createContext(false);

/** Whether this is the public demo, which has no chat and no photos of its own. */
export const useDemo = () => use(DemoContext);

type Refused = { ok: false; reason: "invalid" | "demo_bot" } | DemoRefusal;

const PROBLEMS: Partial<Record<string, string>> = {
  signed_out: "This demo has ended. Reload the page to start a new one.",
  demo_bot: "We couldn’t check that you’re a person. If you use a content blocker, turn it off for this page, then reload it.",
  demo_visitor_limit: "You’ve started several demos today. Try again tomorrow.",
  demo_busy: "Many people are trying the demo right now. Try again in ten minutes.",
  demo_all_taken: "Every demo household is taken today. Try again tomorrow.",
};

/** Answers with what went wrong, or nothing if it worked. */
async function ask(method: "POST" | "PUT", body: object): Promise<string | undefined> {
  try {
    // A new household is about 250 questions to the database: quick beside it, but slow from a computer at home.
    const answer = await send<object, Refused>(method, "/demo", body, 60_000);
    if (answer.ok) return undefined;
    return PROBLEMS[answer.reason] ?? "That didn’t work. Reload the page and try again.";
  } catch {
    return NO_CONNECTION;
  }
}

export const demoClient = {
  start: () => ask("POST", { today: localDate(new Date()), timeZone: deviceTimeZone() }),
  switchPerson: () => ask("PUT", {}),
};
