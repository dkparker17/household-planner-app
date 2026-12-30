import { describe, expect, it } from "vitest";
import { chosenLine, linesFor, nextLine } from "@/lib/one-box";
import type { Match } from "@/server/data";

const note = (id: string): Match => ({ type: "note", id, title: id, visibility: "shared", part: "" });
const keys = (text: string, found: Match[] = [], canAsk = true) => linesFor({ text, found, canAsk }).map((line) => line.key);

describe("what the box offers", () => {
  it("shows what was found, then adding, then Claude", () => {
    expect(keys("milk", [note("a"), note("b")])).toEqual(["a", "b", "add", "ask"]);
    expect(keys("   ")).toEqual([]);
  });

  it("leaves out Claude when it can't answer, and adding when the title would be cut off", () => {
    expect(keys("milk", [], false)).toEqual(["add"]);
    expect(keys("x".repeat(201))).toEqual(["ask"]);
  });
});

describe("what Enter chooses", () => {
  const lines = linesFor({ text: "milk", found: [note("a")], canAsk: true });
  const chosen = (...args: Parameters<typeof chosenLine>) => chosenLine(...args)?.key ?? null;

  it("starts on the first match, or on adding", () => {
    expect(chosen(lines, null, "milk", false)).toBe("a");
    expect(chosen(lines.slice(1), null, "milk", false)).toBe("add");
  });

  it("is nothing while the search is on its way, unless someone moved to a line", () => {
    expect(chosen(lines, null, "milk", true)).toBeNull();
    expect(chosen(lines, { text: "milk", key: "add" }, "milk", true)).toBe("add");
  });

  it("is never Claude by itself, even when that is the only line", () => {
    const only = linesFor({ text: "x".repeat(201), found: [], canAsk: true });
    expect(chosen(only, null, "x".repeat(201), false)).toBeNull();
    expect(chosen(lines, { text: "milk", key: "ask" }, "milk", false)).toBe("ask");
  });

  it("starts over when the text changes, or the line has gone", () => {
    expect(chosen(lines, { text: "mil", key: "ask" }, "milk", false)).toBe("a");
    expect(chosen(lines, { text: "milk", key: "gone" }, "milk", false)).toBe("a");
  });

  it("moves through every line and around the ends", () => {
    const [a, add, ask] = lines;
    expect([nextLine(lines, a, 1), nextLine(lines, ask, 1), nextLine(lines, a, -1)]).toEqual([add, a, ask]);
    expect([nextLine(lines, null, 1), nextLine(lines, null, -1), nextLine([], null, 1)]).toEqual([a, ask, null]);
  });
});
