// Text that was typed but not saved, kept on this device so a reload or a closed tab doesn't lose
// it. Only for the person who typed it: signing out deletes it, and so does anyone else signing in.

const PREFIX = "planner.draft.";
const OWNER = "planner.drafts.owner";

/** `version` is the version of the item it was typed on. 0 if the person still has to choose. */
export type TextDraft = { version: number; values: Record<string, unknown> };

function deleteAll() {
  for (const key of Object.keys(localStorage)) if (key.startsWith(PREFIX)) localStorage.removeItem(key);
}

/** Runs whenever the planner opens. */
export function claimDrafts(userId: string) {
  try {
    if (localStorage.getItem(OWNER) !== userId) deleteAll();
    localStorage.setItem(OWNER, userId);
  } catch {}
}

/** Without an owner, another tab that is still open can't put its text back. */
export function forgetDrafts() {
  try {
    localStorage.removeItem(OWNER);
    deleteAll();
  } catch {}
}

export function readDraft(userId: string, item: string): TextDraft | null {
  try {
    if (localStorage.getItem(OWNER) !== userId) return null;
    const { version, values } = JSON.parse(localStorage.getItem(PREFIX + item) ?? "null") ?? {};
    return typeof version === "number" && typeof values === "object" && values !== null ? { version, values } : null;
  } catch {
    return null;
  }
}

/** Null deletes it. False if it couldn't be kept, for example because the device has no room. */
export function keepDraft(userId: string, item: string, draft: TextDraft | null): boolean {
  try {
    if (!draft) localStorage.removeItem(PREFIX + item);
    else if (localStorage.getItem(OWNER) !== userId) return false;
    else localStorage.setItem(PREFIX + item, JSON.stringify(draft));
    return true;
  } catch {
    try {
      localStorage.removeItem(PREFIX + item); // An older draft would bring back outdated text.
    } catch {}
    return false;
  }
}
