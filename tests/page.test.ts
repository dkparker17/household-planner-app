import { blockToNode, BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, docToBlocks } from "@blocknote/core";
import { describe, expect, it } from "vitest";
import { PAGE_FORMAT, type Block } from "@/lib/page";
import { checkPage, MAX_BLOCKS, MAX_DEPTH, MAX_TEXT } from "@/server/page/check";
import { fromMarkdownText, toMarkdownText } from "@/server/page/markdown";

const SAMPLES: Record<string, string> = {
  plain: "# Trip\n\nPack the *blue* bag and **both** passports.\n\n- one\n- two\n  - nested\n\n1. first\n2. second",
  marks: "**bold *both* bold** *a **b** c* ~~gone~~ ~~*x*~~ `code` **`bold code`**",
  checks: "- [ ] milk\n- [x] eggs\n  - [ ] brown ones\n- plain",
  table: "| Day | Topic | Room |\n| --- | :---: | ---: |\n| Mon | Algebra \\| sets | 1 |\n| Tue | *Graphs* |",
  code: "```js\nconst a = `x`;\n\nif (a) {}\n```\n\n    indented\n\n```\n```",
  html: 'Text <b onclick="x()">bold</b>\n\n<div onclick="x()">hi</div>\n\nend',
  breaks: "line one\nline two  \nhard break\\\nagain\r\nwindows",
  escapes: "2 \\* 3, snake_case_name, 1\\. not a list, a < b & c, \\# no",
  links: "[site](https://example.com \"T\") <https://example.org> https://example.net [**bold** link](mailto:sam@example.com)",
  unsafe: "[a](javascript:alert(1)) [b](data:text/html,x) [c](/tasks) [d](JaVaScRiPt:x)",
  rule: "a\n\n***\n\nb\n\nSetext\n===",
  spaces: "\n\nkeep   spaces\n\n\n\nthree blank lines\n",
  quote: "> quoted\n> more\n>\n> - list in quote\n>\n> > deeper",
  footnote: "Text[^1] ![alt](https://example.com/x.png)\n\n[^1]: note\n\n[ref]: https://example.com",
  numbers: "3. three\n4. four\n   continued\n\n   second paragraph\n\n   ```\n   code\n   ```",
  emoji: "Café 👩‍👧 日本語",
};
const pages = Object.entries(SAMPLES);

const { image: _i, video: _v, audio: _a, file: _f, toggleListItem: _t, ...kept } = defaultBlockSpecs;
const editor = BlockNoteEditor.create({ schema: BlockNoteSchema.create({ blockSpecs: kept }) });
/** Opens a page in the editor's own format and reads it back, which needs no browser. */
function reopen(blocks: Block[]): unknown {
  const { nodes } = editor.pmSchema;
  const content = blocks.map((block) => blockToNode(block as never, editor.pmSchema));
  return docToBlocks(nodes.doc.create(null, nodes.blockGroup.create(null, content)));
}
const withoutIds = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v) => (key === "id" ? undefined : v)));

const LOOK = { backgroundColor: "default", textColor: "default", textAlignment: "left" } as const;
const line = (text: string, more: object = {}) => ({
  id: crypto.randomUUID(),
  type: "paragraph",
  props: LOOK,
  content: text === "" ? [] : [{ type: "text", text, styles: {} }],
  children: [],
  ...more,
});
const refused = (page: unknown) => {
  const result = checkPage(page);
  return result.ok ? "accepted" : result.reason;
};

describe("turning Markdown into blocks", () => {
  it.each(pages)("makes a valid page that the editor opens unchanged: %s", (_, markdown) => {
    const blocks = fromMarkdownText(markdown);
    expect(checkPage(blocks)).toMatchObject({ ok: true, page: { blocksFormat: PAGE_FORMAT } });
    expect(JSON.parse(JSON.stringify(reopen(blocks)))).toStrictEqual(JSON.parse(JSON.stringify(blocks)));
  });

  // An address inside text that isn't a link, as in "footnote", becomes one the second time.
  it.each(pages.filter(([name]) => name !== "footnote"))("gives the same page after exporting and converting again: %s", (_, markdown) => {
    const blocks = fromMarkdownText(markdown);
    expect(withoutIds(fromMarkdownText(toMarkdownText(blocks)))).toEqual(withoutIds(blocks));
  });

  it("keeps the words of anything it has no block for", () => {
    const words = (name: string) => {
      const result = checkPage(fromMarkdownText(SAMPLES[name]));
      return result.ok ? result.page.blocksText : "";
    };
    expect(words("html")).toBe('Text <b onclick="x()">bold</b>\n<div onclick="x()">hi</div>\nend');
    expect(words("footnote")).toBe("Text[^1] ![alt](https://example.com/x.png)\n[^1]: note\n[ref]: https://example.com");
    expect(words("unsafe")).toBe(SAMPLES.unsafe);
    expect(JSON.stringify(fromMarkdownText(SAMPLES.unsafe))).not.toContain('"href"');
  });

  it("nests lists and starts numbering where the text did", () => {
    expect(fromMarkdownText("- a\n  - b\n\n3. c")).toMatchObject([
      { type: "bulletListItem", children: [{ type: "bulletListItem", content: [{ text: "b" }] }] },
      { type: "numberedListItem", props: { start: 3 } },
    ]);
  });

  it("gives every block a new ID, and an empty page no blocks", () => {
    const [a] = fromMarkdownText("same");
    const [b] = fromMarkdownText("same");
    expect(a.id).not.toBe(b.id);
    expect(fromMarkdownText(" \n\n")).toEqual([]);
    expect(toMarkdownText([])).toBe("");
  });

  it.each([
    ["too many blocks", "- a\n".repeat(25_000)],
    ["deep quotes", ">".repeat(20_000) + " a"],
    ["deep lists", Array.from({ length: 60 }, (_, i) => `${"  ".repeat(i)}- a`).join("\n")],
    ["many brackets", "[".repeat(50_000)],
    ["many stars", "*a ".repeat(33_000)],
    ["the longest note", "a".repeat(MAX_TEXT)],
  ])("never fails or loses text: %s", (_, markdown) => {
    const result = checkPage(fromMarkdownText(markdown));
    expect(result.ok && result.page.blocksText.replace(/\s/g, "").length).toBeGreaterThanOrEqual(
      markdown.replace(/[\s-]/g, "").length,
    );
  });

  it("doesn't cut text that is too long, so it can be refused", () => {
    expect(refused(fromMarkdownText("a".repeat(MAX_TEXT + 1)))).toBe("too_long");
  });

  it("drops characters Postgres can't store", () => {
    expect(fromMarkdownText("a\0b \ud800")).toMatchObject([{ content: [{ text: "ab \ufffd" }] }]);
  });
});

describe("checking a page", () => {
  const link = (href: string) =>
    line("", { content: [{ type: "link", href, content: [{ type: "text", text: "x", styles: {} }] }] });

  it("accepts what the editor saves, and returns the words with it", () => {
    const page = [line("One"), line(""), line("Two", { children: [line("Three")] })];
    expect(checkPage(page)).toEqual({ ok: true, page: { blocks: page, blocksFormat: PAGE_FORMAT, blocksText: "One\nTwo\nThree" } });
    expect(checkPage([])).toMatchObject({ ok: true, page: { blocksText: "" } });
  });

  it("puts a table on one line per row, and a link's text without its address", () => {
    const result = checkPage(fromMarkdownText("| a | b |\n| - | - |\n| [c](https://example.com) | d |"));
    expect(result.ok && result.page.blocksText).toBe("a b\nc d");
  });

  it.each(["https://example.com", "http://example.com/a?b=c#d", "mailto:sam@example.com", "tel:+15550100"])("allows %s", (href) => {
    expect(refused([link(href)])).toBe("accepted");
  });
  it.each(["javascript:alert(1)", " https://example.com", "java\nscript:x", "https://a b", "data:text/html,x", "//example.com", "/tasks", "", "https://\u0000"])(
    "refuses the link %j",
    (href) => {
      expect(refused([link(href)])).toBe("invalid");
    },
  );

  it("refuses anything that isn't on the list", () => {
    const same = line("a");
    for (const page of [
      null,
      "text",
      { blocks: [] },
      [null],
      ["a"],
      [line("a", { type: "image" })],
      [line("a", { type: "iframe" })],
      [line("a", { onclick: "x" })],
      [line("a", { props: { ...LOOK, src: "x" } })],
      [line("a", { props: { ...LOOK, textColor: "red" } })],
      [line("a", { id: "" })],
      [line("a", { id: 'x" onclick="y' })],
      [line("a", { children: undefined })],
      [line("a", { children: [{ type: "paragraph" }] })],
      [line("a", { content: [{ type: "text", text: "a", styles: { bold: "yes" } }] })],
      [line("a", { content: [{ type: "mention", user: "x" }] })],
      [line("a\0")],
      [line("a\ud800")],
      [same, same],
      [{ ...same, children: [same] }],
    ]) {
      expect(refused(page)).toBe("invalid");
    }
  });

  it("refuses a page that is too big, without crashing on a very deep one", () => {
    const nested = (levels: number) => {
      let page = line("a");
      for (let i = 1; i < levels; i += 1) page = line("a", { children: [page] });
      return [page];
    };
    const wide = (count: number) => Array.from({ length: count }, () => line("a"));
    expect(refused(nested(MAX_DEPTH))).toBe("accepted");
    expect(refused(nested(MAX_DEPTH + 1))).toBe("too_long");
    expect(refused(nested(50_000))).toBe("too_long");
    expect(refused(wide(MAX_BLOCKS))).toBe("accepted");
    expect(refused(wide(MAX_BLOCKS + 1))).toBe("too_long");
    expect(refused([line("a".repeat(MAX_TEXT))])).toBe("accepted");
    expect(refused([line("a".repeat(MAX_TEXT + 1))])).toBe("too_long");
    const cell = { type: "tableCell", content: [], props: { ...LOOK, colspan: 1, rowspan: 1 } };
    const rows = Array.from({ length: 200 }, () => ({ cells: Array.from({ length: 100 }, () => cell) }));
    const table = { type: "tableContent", columnWidths: [], rows };
    expect(refused([line("", { type: "table", props: { textColor: "default" }, content: table })])).toBe("too_long");
  });
});

describe("exporting", () => {
  it("writes what has no Markdown as plain text, and keeps what is under it", () => {
    const styles = { bold: true, underline: true };
    const page = [
      line("a", { content: [{ type: "text", text: "Hi", styles }], children: [line("under")] }),
      line("# not a heading"),
      line("<b>x</b>"),
    ] as Block[];
    expect(toMarkdownText(page)).toBe("**Hi**\n\nunder\n\n\\# not a heading\n\n\\<b>x\\</b>\n");
  });
});
