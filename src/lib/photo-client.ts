import { NO_CONNECTION } from "./task-client";

const PROBLEMS: Record<string, string> = {
  signed_out: "You’ve been signed out. Reload the page to sign in.",
  not_a_photo: "This file can’t be used as a photo. Try a JPEG or PNG.",
  photo_too_big: "This photo is too big. Try another one.",
};

/** Answers with what went wrong, or nothing if it worked. */
async function send(method: "PUT" | "DELETE", body?: Blob): Promise<string | undefined> {
  try {
    const response = await fetch("/api/photos", { method, body, signal: AbortSignal.timeout(30_000) });
    const answer = await response.json();
    if (answer?.ok === true) return undefined;
    return PROBLEMS[answer?.reason] ?? NO_CONNECTION;
  } catch {
    return NO_CONNECTION;
  }
}

export const photoClient = {
  /** A picture that couldn't be cut out counts as one that can't be used. */
  save: async (photo: Blob | null) => (photo ? send("PUT", photo) : PROBLEMS.not_a_photo),
  remove: () => send("DELETE"),
};
