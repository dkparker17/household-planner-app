import type { Block as EditorBlock } from "@blocknote/core";
import { isLive, settingsOf } from "./live-blocks";
import { isSafeLink, type Block, type Cell, type Inline, type Styles, type StyledText } from "./page";

// Pasted text can carry things the server refuses, such as colors or unsafe links. They are taken
// out here, so that saving works. The server still checks everything itself.

const PLAIN = { backgroundColor: "default", textColor: "default" } as const;
const STYLES = ["bold", "italic", "underline", "strike", "code"] as const;
type Loose = Record<string, unknown>;
type LooseInline = { type: string; text?: string; styles?: Loose; href?: string; content?: LooseInline[] };

const aligned = ({ textAlignment }: Loose) =>
  ({ ...PLAIN, textAlignment: (textAlignment as "left" | undefined) ?? "left" }) as const;

function cleanText({ text = "", styles = {} }: LooseInline): StyledText[] {
  const storable = text.replaceAll("\0", "").toWellFormed();
  const kept: Styles = Object.fromEntries(STYLES.filter((name) => styles[name]).map((name) => [name, true]));
  return storable === "" ? [] : [{ type: "text", text: storable, styles: kept }];
}

const cleanInline = (content: unknown): Inline[] =>
  ((content ?? []) as LooseInline[]).flatMap((part): Inline[] => {
    if (part.type !== "link") return cleanText(part);
    const inside = (part.content ?? []).flatMap(cleanText);
    const { href = "" } = part;
    return isSafeLink(href) && inside.length > 0 ? [{ type: "link", href, content: inside }] : inside;
  });

type LooseTable = {
  columnWidths: (number | null | undefined)[];
  headerRows?: number;
  headerCols?: number;
  rows: { cells: { content: unknown; props: Loose }[] }[];
};

function cleanBlock({ id, type, props, content, children }: EditorBlock): Block {
  const from = props as Loose;
  const rest = { id, children: children.map(cleanBlock) };
  const block = { type: type as string };
  if (isLive(block)) return { ...rest, type: block.type, props: settingsOf(block.type, from) } as Block;
  switch (type as Block["type"]) {
    case "heading":
      return {
        ...rest,
        type: "heading",
        props: { ...aligned(from), level: from.level as 1, isToggleable: false },
        content: cleanInline(content),
      };
    case "quote":
      return { ...rest, type: "quote", props: PLAIN, content: cleanInline(content) };
    case "checkListItem":
      return {
        ...rest,
        type: "checkListItem",
        props: { ...aligned(from), checked: from.checked === true },
        content: cleanInline(content),
      };
    case "numberedListItem": {
      const start = typeof from.start === "number" ? { start: from.start } : {};
      return { ...rest, type: "numberedListItem", props: { ...aligned(from), ...start }, content: cleanInline(content) };
    }
    case "codeBlock":
      return { ...rest, type: "codeBlock", props: { language: String(from.language) }, content: cleanInline(content) };
    case "divider":
      return { ...rest, type: "divider", props: {} };
    case "table": {
      const { columnWidths, headerRows, headerCols, rows } = content as unknown as LooseTable;
      return {
        ...rest,
        type: "table",
        props: { textColor: "default" },
        content: {
          type: "tableContent",
          columnWidths: columnWidths.map((width) => width ?? null),
          ...(headerRows && { headerRows: 1 }),
          ...(headerCols && { headerCols: 1 }),
          rows: rows.map(({ cells }) => ({
            cells: cells.map(
              (cell): Cell => ({
                type: "tableCell",
                content: cleanInline(cell.content),
                props: {
                  ...aligned(cell.props),
                  colspan: Number(cell.props.colspan ?? 1),
                  rowspan: Number(cell.props.rowspan ?? 1),
                },
              }),
            ),
          })),
        },
      };
    }
    case "bulletListItem":
      return { ...rest, type: "bulletListItem", props: aligned(from), content: cleanInline(content) };
    default:
      return { ...rest, type: "paragraph", props: aligned(from), content: cleanInline(content) };
  }
}

const isBlank = (block: Block) =>
  block.type === "paragraph" && block.content.length === 0 && block.children.length === 0;

/** What to save from the editor, without the empty lines it leaves at the end. */
export function cleanPage(document: EditorBlock[]): Block[] {
  const page = document.map(cleanBlock);
  return page.slice(0, page.findLastIndex((block) => !isBlank(block)) + 1);
}
