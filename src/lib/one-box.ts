import type { Match } from "@/server/data";

/** A line of the box: something found, or one of the two things to do with what is typed. */
export type Line = { key: string; item: Match } | { key: "add" } | { key: "ask" };

/** A title can't be longer. Claude can be told more. */
const TITLE_LENGTH = 200;
export const ASK_LENGTH = 4000;

type Shown = { text: string; found: Match[]; canAsk: boolean };

/** What the box offers, from top to bottom. */
export function linesFor({ text, found, canAsk }: Shown): Line[] {
  const typed = text.trim();
  if (!typed) return [];
  return [
    ...found.map((item) => ({ key: item.id, item })),
    ...(typed.length <= TITLE_LENGTH ? [{ key: "add" as const }] : []),
    ...(canAsk ? [{ key: "ask" as const }] : []),
  ];
}

/** What someone moved to, and the text it was for. Typing on starts over. */
export type Moved = { text: string; key: string } | null;

/**
 * The line Enter chooses, or null for none. It starts on the first one, but never on Claude: that
 * costs money and sends the text out, so someone has to move there. It also waits for the search,
 * so Enter can't choose something that has only just appeared.
 */
export function chosenLine(lines: Line[], moved: Moved, text: string, searching: boolean): Line | null {
  const there = moved?.text === text && lines.find((line) => line.key === moved.key);
  if (there) return there;
  return searching ? null : (lines.find((line) => line.key !== "ask") ?? null);
}

/** One line up or down, and around at the ends. From none, down goes to the first and up to the last. */
export function nextLine(lines: Line[], from: Line | null, step: 1 | -1): Line | null {
  if (lines.length === 0) return null;
  const at = from ? lines.findIndex((line) => line.key === from.key) : step === 1 ? -1 : 0;
  return lines[(at + step + lines.length) % lines.length];
}
