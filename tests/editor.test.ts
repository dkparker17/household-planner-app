import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanPage } from "@/lib/clean-page";
import type { Block, BlockEdit } from "@/lib/page";
import { claimDrafts, forgetDrafts, keepDraft, readDraft } from "@/lib/text-draft";
import { checkPage } from "@/server/page/check";
import { editBlocks } from "@/server/page/stored";
import { page } from "./helpers/page";

describe("editing blocks by ID", () => {
  const start = page("- One\n  - Under\n- Two"); // t1, with t2 under it, and t3
  const added = page("New", "x");
  const ids = (list: Block[] | null): unknown => list?.map((b) => (b.children.length ? [b.id, ids(b.children)] : b.id));
  const run = (...edits: [BlockEdit["action"], string | null, Block[]?][]) =>
    editBlocks(start, edits.map(([action, id, blocks = []]) => ({ action, id, blocks })));

  it("changes a nested block, and leaves every other block exactly as it was", () => {
    const next = run(["replace", "t2", added])!;
    expect(ids(next)).toEqual([["t1", ["t2"]], "t3"]);
    expect(next[0].children[0]).toMatchObject({ type: "paragraph", content: [{ text: "New" }] });
    expect(next[1]).toBe(start[1]);
  });

  it("keeps what is under a replaced block, and removes it with a removed one", () => {
    expect(ids(run(["replace", "t1", added]))).toEqual([["t1", ["t2"]], "t3"]);
    expect(ids(run(["remove", "t1"]))).toEqual(["t3"]);
  });

  it("inserts at the start or after a block, on the same level", () => {
    expect(ids(run(["insert_after", null, added]))).toEqual(["x1", ["t1", ["t2"]], "t3"]);
    expect(ids(run(["insert_after", "t2", added]))).toEqual([["t1", ["t2", "x1"]], "t3"]);
  });

  it("makes no change at all if one block isn't there", () => {
    expect(run(["remove", "t3"], ["remove", "t3"])).toBeNull();
    expect(run(["remove", null])).toBeNull();
  });
});

describe("cleaning what the editor holds", () => {
  const clean = (blocks: unknown[]) => cleanPage(blocks as never);

  it("leaves every kind of block as it is", () => {
    const all = page(
      "# Title\n\nText with **bold**, _italic_, ~~old~~, `code` and [a link](https://example.com).\n\n- a\n  1. b\n- [x] done\n\n> said\n\n```js\nlet a;\n```\n\n---\n\n| a | b |\n| - | - |\n| 1 | 2 |",
    );
    expect(clean(all)).toEqual(all);
  });

  it("takes out what the server would refuse, but never the words", () => {
    const [block] = page("x");
    const text = (words: string, styles = {}) => ({ type: "text", text: words, styles });
    const cleaned = clean([
      {
        ...block,
        props: { backgroundColor: "red", textColor: "blue", textAlignment: "center", extra: 1 },
        content: [
          text("a\0b", { bold: true, textColor: "red" }),
          { type: "link", href: "javascript:alert(1)", content: [text("click")] },
          text(""),
        ],
      },
    ]);
    expect(cleaned).toEqual([
      {
        ...block,
        props: { backgroundColor: "default", textColor: "default", textAlignment: "center" },
        content: [text("ab", { bold: true }), text("click")],
      },
    ]);
    expect(checkPage(cleaned)).toMatchObject({ ok: true });
  });

  it("drops empty lines only from the end", () => {
    const [blank] = [{ ...page("x")[0], content: [] }];
    const [word] = page("Word", "w");
    expect(clean([blank, word, blank, blank])).toEqual([blank, word]);
    expect(clean([blank])).toEqual([]);
  });
});

describe("unsaved text on this device", () => {
  let full = false;
  beforeEach(() => {
    full = false;
    const storage = {};
    const hidden = (value: unknown) => ({ value, enumerable: false });
    Object.defineProperties(storage, {
      getItem: hidden((key: string) => (storage as Record<string, string>)[key] ?? null),
      setItem: hidden((key: string, value: string) => {
        if (full) throw new Error("QuotaExceededError");
        (storage as Record<string, string>)[key] = value;
      }),
      removeItem: hidden((key: string) => delete (storage as Record<string, string>)[key]),
    });
    vi.stubGlobal("localStorage", storage);
    claimDrafts("alex");
  });
  const draft = { version: 2, values: { title: "Oat milk" } };

  it("comes back for the same person, and is deleted when saved", () => {
    expect(keepDraft("alex", "task.1", draft)).toBe(true);
    claimDrafts("alex");
    expect(readDraft("alex", "task.1")).toEqual(draft);
    keepDraft("alex", "task.1", null);
    expect(readDraft("alex", "task.1")).toBeNull();
  });

  it("is deleted when someone else signs in", () => {
    keepDraft("alex", "task.1", draft);
    expect(readDraft("sam", "task.1")).toBeNull();
    claimDrafts("sam");
    expect(JSON.stringify(localStorage)).not.toContain("Oat milk");
  });

  it("is deleted by signing out, and another open tab can't put it back", () => {
    keepDraft("alex", "task.1", draft);
    localStorage.setItem("something.else", "stays");
    forgetDrafts();
    expect(keepDraft("alex", "task.1", draft)).toBe(false);
    expect({ ...localStorage }).toEqual({ "something.else": "stays" });
  });

  it("leaves no older text behind when the device is full, and ignores damaged text", () => {
    keepDraft("alex", "task.1", draft);
    full = true;
    expect(keepDraft("alex", "task.1", { ...draft, version: 3 })).toBe(false);
    expect(readDraft("alex", "task.1")).toBeNull();
    full = false;
    localStorage.setItem("planner.draft.task.1", "{");
    expect(readDraft("alex", "task.1")).toBeNull();
  });
});
