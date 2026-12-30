import "server-only";
import type { AlignType, BlockContent, ListItem, Nodes, PhrasingContent, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown, gfmToMarkdown } from "mdast-util-gfm";
import { toMarkdown } from "mdast-util-to-markdown";
import { gfm } from "micromark-extension-gfm";
import { isLive, LIVE_NAMES } from "../../lib/live-blocks";
import { isSafeLink, type Block, type Cell, type Inline, type StyledText, type Styles } from "../../lib/page";
import { checkPage } from "./check";

// Markdown is only a way in and out: for the text notes had before, for what Claude drafts,
// and for exporting. Pages are never stored as Markdown.

const PLAIN = { backgroundColor: "default", textColor: "default" } as const;
const LOOK = { ...PLAIN, textAlignment: "left" } as const;

/** The order the editor saves them in, so that equal styles also look equal as JSON. */
const ORDER = ["bold", "italic", "underline", "strike", "code"] as const;
const styled = (text: string, styles: Styles): StyledText => ({
  type: "text",
  text,
  styles: Object.fromEntries(ORDER.filter((name) => styles[name]).map((name) => [name, true])),
});
const sameStyles = (a: Styles, b: Styles) => JSON.stringify(a) === JSON.stringify(b);

/** Joins neighbours that look the same, as the editor does. Otherwise opening a page would change it. */
function join<Part extends Inline>(parts: Part[]): Part[] {
  const joined: Part[] = [];
  for (const part of parts) {
    const last = joined.at(-1);
    if (part.type === "text" && last?.type === "text" && sameStyles(last.styles, part.styles)) {
      joined[joined.length - 1] = { ...last, text: last.text + part.text };
    } else if (part.type === "link" || part.text !== "") joined.push(part);
  }
  return joined;
}

/** Builds the blocks. Whatever has no block of its own stays as the text that was typed. */
function build(markdown: string, newId: () => string): Block[] {
  const typed = ({ position }: Nodes) => markdown.slice(position!.start.offset, position!.end.offset);

  function inline(nodes: PhrasingContent[], styles: Styles = {}): Inline[] {
    const parts = nodes.flatMap((node): Inline[] => {
      switch (node.type) {
        case "text":
          return [styled(node.value, styles)];
        case "break":
          return [styled("\n", styles)];
        case "strong":
          return inline(node.children, { ...styles, bold: true });
        case "emphasis":
          return inline(node.children, { ...styles, italic: true });
        case "delete":
          return inline(node.children, { ...styles, strike: true });
        case "inlineCode":
          return [styled(node.value, { ...styles, code: true })];
        case "link": {
          const content = join(inline(node.children, styles).flatMap((part) => (part.type === "link" ? part.content : [part])));
          if (isSafeLink(node.url) && content.length > 0) return [{ type: "link", href: node.url, content }];
          return [styled(typed(node), styles)];
        }
        default:
          return [styled(typed(node), styles)];
      }
    });
    return join(parts);
  }

  /** The first paragraph becomes the block's own text, and the rest is indented under it. */
  function opened(nodes: RootContent[]) {
    const [first, ...rest] = nodes;
    return first?.type === "paragraph"
      ? { content: inline(first.children), children: rest.flatMap(toBlocks) }
      : { content: [], children: nodes.flatMap(toBlocks) };
  }

  function toBlocks(node: RootContent): Block[] {
    const id = newId();
    switch (node.type) {
      case "paragraph":
        return [{ id, type: "paragraph", props: LOOK, content: inline(node.children), children: [] }];
      case "heading": {
        const props = { ...LOOK, level: node.depth, isToggleable: false } as const;
        return [{ id, type: "heading", props, content: inline(node.children), children: [] }];
      }
      case "blockquote":
        return [{ id, type: "quote", props: PLAIN, ...opened(node.children) }];
      case "thematicBreak":
        return [{ id, type: "divider", props: {}, children: [] }];
      case "code": {
        const language = (node.lang ?? "text").slice(0, 100);
        const content = node.value === "" ? [] : [styled(node.value, {})];
        return [{ id, type: "codeBlock", props: { language }, content, children: [] }];
      }
      case "list":
        return node.children.map((item, index): Block => {
          const block = { id: newId(), ...opened(item.children) };
          if (typeof item.checked === "boolean") {
            return { ...block, type: "checkListItem", props: { ...LOOK, checked: item.checked } };
          }
          if (!node.ordered) return { ...block, type: "bulletListItem", props: LOOK };
          const start = index === 0 && typeof node.start === "number" && node.start !== 1 ? { start: node.start } : {};
          return { ...block, type: "numberedListItem", props: { ...LOOK, ...start } };
        });
      case "table": {
        const columns = node.children[0].children;
        const rows = node.children.map((row) => ({
          cells: columns.map((_, i): Cell => ({
            type: "tableCell",
            content: inline(row.children[i]?.children ?? []),
            props: { colspan: 1, rowspan: 1, ...LOOK, textAlignment: node.align?.[i] ?? "left" },
          })),
        }));
        const content = { type: "tableContent", columnWidths: columns.map(() => null), headerRows: 1, rows } as const;
        return [{ id, type: "table", props: { textColor: "default" }, content, children: [] }];
      }
      default:
        return [{ id, type: "paragraph", props: LOOK, content: [styled(typed(node), {})], children: [] }];
    }
  }

  return fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }).children.flatMap(toBlocks);
}

/**
 * Turns Markdown into blocks with new IDs. Text with too many blocks or levels becomes one plain
 * paragraph, so converting a note never fails and never loses anything. The result still has to
 * pass `checkPage`, which refuses text over the limit.
 */
export function fromMarkdownText(markdown: string, newId: () => string = () => crypto.randomUUID()): Block[] {
  const text = markdown.replaceAll("\0", "").toWellFormed();
  if (text.trim() === "") return [];
  try {
    const blocks = build(text, newId);
    if (checkPage(blocks).ok) return blocks;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // Nested too deeply for the parser.
  }
  return [{ id: newId(), type: "paragraph", props: LOOK, content: [styled(text, {})], children: [] }];
}

function writeInline(content: Inline[]): PhrasingContent[] {
  return content.flatMap((part): PhrasingContent[] => {
    if (part.type === "link") {
      return [{ type: "link", url: part.href, children: writeInline(part.content) as [] }];
    }
    const { bold, italic, strike, code } = part.styles;
    const lines = code ? [part.text] : part.text.split("\n");
    return lines.flatMap((line, i): PhrasingContent[] => {
      let node: PhrasingContent = { type: code ? "inlineCode" : "text", value: line };
      if (strike) node = { type: "delete", children: [node] };
      if (italic) node = { type: "emphasis", children: [node] };
      if (bold) node = { type: "strong", children: [node] };
      return [...(i > 0 ? [{ type: "break" } as const] : []), ...(line === "" ? [] : [node])];
    });
  });
}

function write(blocks: Block[]): BlockContent[] {
  const out: BlockContent[] = [];
  let listOf: Block["type"] | null = null;
  for (const block of blocks) {
    const under = () => write(block.children);
    if (block.type === "bulletListItem" || block.type === "numberedListItem" || block.type === "checkListItem") {
      const item: ListItem = {
        type: "listItem",
        spread: false,
        checked: block.type === "checkListItem" ? block.props.checked : null,
        children: [{ type: "paragraph", children: writeInline(block.content) }, ...under()],
      };
      const list = out.at(-1);
      if (listOf === block.type && list?.type === "list") list.children.push(item);
      else {
        const numbered = block.type === "numberedListItem";
        const start = numbered ? (block.props.start ?? 1) : null;
        out.push({ type: "list", ordered: numbered, start, spread: false, children: [item] });
      }
      listOf = block.type;
      continue;
    }
    listOf = null;
    if (block.type === "quote") {
      out.push({ type: "blockquote", children: [{ type: "paragraph", children: writeInline(block.content) }, ...under()] });
      continue;
    }
    if (isLive(block)) {
      // Only what kind it is. A file gets passed on, and what it shows depends on who is looking.
      const value = `${LIVE_NAMES[block.type]}, shown live in the planner`;
      out.push({ type: "paragraph", children: [{ type: "emphasis", children: [{ type: "text", value }] }] });
    } else if (block.type === "paragraph") out.push({ type: "paragraph", children: writeInline(block.content) });
    else if (block.type === "heading") {
      out.push({ type: "heading", depth: block.props.level, children: writeInline(block.content) });
    } else if (block.type === "divider") out.push({ type: "thematicBreak" });
    else if (block.type === "codeBlock") {
      const { language } = block.props;
      const value = block.content.map((part) => (part.type === "text" ? part.text : "")).join("");
      out.push({ type: "code", lang: language === "text" ? null : language, value });
    } else {
      const { rows } = block.content;
      const align = rows[0].cells.map(({ props }): AlignType =>
        props.textAlignment === "center" || props.textAlignment === "right" ? props.textAlignment : null,
      );
      const written = rows.map((row) => ({
        type: "tableRow" as const,
        children: row.cells.map((cell) => ({ type: "tableCell" as const, children: writeInline(cell.content) })),
      }));
      out.push({ type: "table", align, children: written });
    }
    out.push(...under()); // Markdown can't indent under these, so what follows moves out one level.
  }
  return out;
}

/** The page as Markdown, for a `.md` file. Underlining has no Markdown, so it is left out. */
export function toMarkdownText(blocks: Block[]): string {
  return toMarkdown({ type: "root", children: write(blocks) }, { bullet: "-", extensions: [gfmToMarkdown()] });
}
