import "server-only";
import { z } from "zod";
import { isId, LIVE } from "../../lib/live-blocks";
import { formatOf, isSafeLink, plainText, type Block, type SavedPage } from "../../lib/page";

// Decides what a page may contain. The editor itself accepts unsafe links and unknown blocks,
// and anyone can send a request without using it.

export const MAX_TEXT = 100_000;
export const MAX_BLOCKS = 2_000;
export const MAX_DEPTH = 20;
/** Of the page as JSON. Keeps out pages with little text but endless empty cells or links. */
const MAX_JSON = 2_000_000;

/** Postgres can't store a null character, or half of a character pair, inside JSON. */
const text = z.string().refine((s) => !s.includes("\0") && s.isWellFormed());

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

const nothing = z.undefined().optional();
type Setting = { default: unknown; values?: readonly string[] };
const setting = ({ default: usual, values }: Setting) =>
  values ? z.enum(values) : typeof usual === "boolean" ? z.boolean() : z.string().refine((id) => id === "" || isId(id));
const block: z.ZodType<Block> = z.lazy(() => anyBlock);
const live = Object.entries(LIVE).map(([type, settings]) => {
  const props = Object.fromEntries(Object.entries(settings).map(([name, each]) => [name, setting(each)]));
  return z.strictObject({ ...kind(type, props), content: nothing });
});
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
  z.strictObject({ ...kind("divider", {}), content: nothing }),
  ...live,
]) as unknown as z.ZodType<Block>;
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
  return { ok: true, page: { blocks: checked.data, blocksFormat: formatOf(checked.data), blocksText } };
}
