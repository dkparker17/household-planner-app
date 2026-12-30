import "server-only";
import { z } from "zod";
import { PAGE_FORMAT, type Block, type Inline } from "../../lib/page";

// Decides what a page may contain. The editor itself accepts unsafe links and unknown blocks,
// and anyone can send a request without using it.

export const MAX_TEXT = 100_000;
export const MAX_BLOCKS = 2_000;
export const MAX_DEPTH = 20;
/** Of the page as JSON. Keeps out pages with little text but endless empty cells or links. */
const MAX_JSON = 2_000_000;

/** Postgres can't store a null character, or half of a character pair, inside JSON. */
const text = z.string().refine((s) => !s.includes("\0") && s.isWellFormed());
const SAFE_LINK = /^(https?:\/\/|mailto:|tel:)[^\s\p{Cc}]+$/iu;
export const isSafeLink = (href: string) => href.length <= 2_000 && href.isWellFormed() && SAFE_LINK.test(href);

const plain = { backgroundColor: z.literal("default"), textColor: z.literal("default") };
const aligned = { ...plain, textAlignment: z.enum(["left", "center", "right", "justify"]) };
const on = z.literal(true).optional();
const styledText = z.strictObject({
  type: z.literal("text"),
  text: text.min(1),
  styles: z.strictObject({ bold: on, italic: on, underline: on, strike: on, code: on }),
});
const inline = z.array(
  z.discriminatedUnion("type", [
    styledText,
    z.strictObject({ type: z.literal("link"), href: z.string().refine(isSafeLink), content: z.array(styledText).min(1) }),
  ]),
);
const span = z.int().min(1).max(100);
const cell = z.strictObject({
  type: z.literal("tableCell"),
  content: inline,
  props: z.strictObject({ ...aligned, colspan: span, rowspan: span }),
});
const table = z.strictObject({
  type: z.literal("tableContent"),
  columnWidths: z.array(z.number().positive().max(10_000).nullable()),
  headerRows: z.literal(1).optional(),
  headerCols: z.literal(1).optional(),
  rows: z.array(z.strictObject({ cells: z.array(cell).min(1) })).min(1),
});

const shared = {
  id: z.string().regex(/^[\w-]{1,64}$/),
  get children() {
    return z.array(block);
  },
};
const kind = <Type extends string, Props extends z.ZodRawShape>(type: Type, props: Props) =>
  ({ type: z.literal(type), props: z.strictObject(props), content: inline, ...shared }) as const;

const block: z.ZodType<Block> = z.lazy(() => anyBlock);
const anyBlock = z.discriminatedUnion("type", [
  z.strictObject(kind("paragraph", aligned)),
  z.strictObject(
    kind("heading", { ...aligned, level: z.literal([1, 2, 3, 4, 5, 6]), isToggleable: z.literal(false) }),
  ),
  z.strictObject(kind("quote", plain)),
  z.strictObject(kind("bulletListItem", aligned)),
  z.strictObject(kind("numberedListItem", { ...aligned, start: z.int().min(0).max(999_999_999).optional() })),
  z.strictObject(kind("checkListItem", { ...aligned, checked: z.boolean() })),
  z.strictObject(kind("codeBlock", { language: text.max(100) })),
  z.strictObject({ ...kind("table", { textColor: z.literal("default") }), content: table }),
  z.strictObject({ ...kind("divider", {}), content: z.undefined().optional() }),
]);
const blocks = z.array(block);

/** Looks only at the shape, without recursion, because checking a very deep page would crash. */
function isTooBig(page: unknown[]): boolean {
  let count = 0;
  let level: unknown[] = page;
  for (let depth = 0; level.length > 0; depth += 1) {
    count += level.length;
    if (depth === MAX_DEPTH || count > MAX_BLOCKS) return true;
    level = level.flatMap((item) => {
      const children = (item as { children?: unknown } | null)?.children;
      return Array.isArray(children) ? children : [];
    });
  }
  return JSON.stringify(page).length > MAX_JSON;
}

const words = (content: Inline[]): string =>
  content.map((part) => (part.type === "link" ? words(part.content) : part.text)).join("");

/** What search looks through: one line for each block or table row, without any formatting. */
function plainText(page: Block[]): string {
  const lines = (list: Block[]): string[] =>
    list.flatMap((item) => [
      ...(item.type === "divider"
        ? []
        : item.type === "table"
          ? item.content.rows.map((row) => row.cells.map((c) => words(c.content)).join(" "))
          : [words(item.content)]),
      ...lines(item.children),
    ]);
  return lines(page)
    .filter((line) => line.trim() !== "")
    .join("\n");
}

/** The columns that hold a page. They are only ever saved together. */
export type SavedPage = { blocks: Block[]; blocksFormat: number; blocksText: string };
export type PageCheck = { ok: true; page: SavedPage } | { ok: false; reason: "invalid" | "too_long" };

/** The only way to get a page that may be saved. */
export function checkPage(input: unknown): PageCheck {
  if (!Array.isArray(input)) return { ok: false, reason: "invalid" };
  if (isTooBig(input)) return { ok: false, reason: "too_long" };
  const checked = blocks.safeParse(input);
  if (!checked.success) return { ok: false, reason: "invalid" };

  const ids: string[] = [];
  const collect = (list: Block[]) => list.forEach(({ id, children }) => (ids.push(id), collect(children)));
  collect(checked.data);
  if (new Set(ids).size !== ids.length) return { ok: false, reason: "invalid" };

  const blocksText = plainText(checked.data);
  if (blocksText.length > MAX_TEXT) return { ok: false, reason: "too_long" };
  return { ok: true, page: { blocks: checked.data, blocksFormat: PAGE_FORMAT, blocksText } };
}
