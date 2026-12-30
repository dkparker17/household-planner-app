import { isLive, LIVE_NAMES, type LiveKind } from "./live-blocks";

// A page is the editor's own blocks (BlockNote's), saved as they are. Only what is listed here is allowed.

/** The newest format this code can show. It goes up with every new kind of block. */
export const PAGE_FORMAT = 2;

export type Styles = { bold?: true; italic?: true; underline?: true; strike?: true; code?: true };
export type StyledText = { type: "text"; text: string; styles: Styles };
export type Inline = StyledText | { type: "link"; href: string; content: StyledText[] };

type Align = "left" | "center" | "right" | "justify";
/** The editor writes these on every block. Pages use the app's own colors, so they stay "default". */
type Plain = { backgroundColor: "default"; textColor: "default" };
type Aligned = Plain & { textAlignment: Align };

export type Cell = { type: "tableCell"; content: Inline[]; props: Aligned & { colspan: number; rowspan: number } };
export type Table = {
  type: "tableContent";
  columnWidths: (number | null)[];
  headerRows?: 1;
  headerCols?: 1;
  rows: { cells: Cell[] }[];
};

type Kind<Type extends string, Props, Content = Inline[]> = { type: Type; props: Props; content: Content };
type Kinds =
  | Kind<"paragraph", Aligned>
  | Kind<"heading", Aligned & { level: 1 | 2 | 3 | 4 | 5 | 6; isToggleable: false }>
  | Kind<"quote", Plain>
  | Kind<"bulletListItem", Aligned>
  | Kind<"numberedListItem", Aligned & { start?: number }>
  | Kind<"checkListItem", Aligned & { checked: boolean }>
  | Kind<"codeBlock", { language: string }>
  | Kind<"table", { textColor: "default" }, Table>
  | { type: "divider"; props: Record<never, never>; content?: undefined }
  | LiveKind;

/** `children` are the blocks indented under it. */
export type Block = { id: string; children: Block[] } & Kinds;

/** What is saved for a page. The three are only ever saved together. */
export type SavedPage = { blocks: Block[]; blocksFormat: number; blocksText: string };

/** One of Claude's changes to a page, so that it never sends the whole page back. */
export type BlockEdit = {
  action: "replace" | "insert_after" | "remove";
  /** Null inserts at the start. */
  id: string | null;
  blocks: Block[];
};

const SAFE_LINK = /^(https?:\/\/|mailto:|tel:)[^\s\p{Cc}]+$/iu;
export const isSafeLink = (href: string) => href.length <= 2_000 && href.isWellFormed() && SAFE_LINK.test(href);

const words = (content: Inline[]): string =>
  content.map((part) => (part.type === "link" ? words(part.content) : part.text)).join("");

/**
 * The oldest format that has everything on this page. A tab that was open during an update can then
 * still show every page without live blocks, which came with format 2.
 */
export const formatOf = (page: Block[]): number =>
  page.some((block) => isLive(block) || formatOf(block.children) === 2) ? 2 : 1;

/** The same page with every checkbox empty, for the next one of a repeating task. */
export const uncheckAll = (page: Block[]): Block[] =>
  page.map((block) => {
    const children = uncheckAll(block.children);
    return block.type === "checkListItem" ? { ...block, children, props: { ...block.props, checked: false } } : { ...block, children };
  });

/** One line for each block or table row, without any formatting. Live blocks have no words of their own. */
export function plainText(page: Block[], { nameLive = false } = {}): string {
  const lines = (list: Block[]): string[] =>
    list.flatMap((item) => [
      ...(isLive(item)
        ? nameLive ? [`[${LIVE_NAMES[item.type]}]`] : []
        : item.type === "divider"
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

/** How many characters of a note's text a list gets. */
export const EXCERPT = 200;
