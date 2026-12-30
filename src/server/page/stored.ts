import "server-only";
import type { Block, BlockEdit, SavedPage } from "../../lib/page";
import { checkPage } from "./check";
import { fromMarkdownText } from "./markdown";

/**
 * Turns a note written before pages had blocks into one. The IDs are numbered instead of random,
 * so the same text always gives the same page, and it can be opened and edited before it is saved.
 */
export function convertOld(original: string): SavedPage {
  let count = 0;
  const result = checkPage(fromMarkdownText(original, () => `n${(count += 1)}`));
  if (!result.ok) throw new Error(`Couldn't convert a note: ${result.reason}`); // The old limit rules it out.
  return result.page;
}

type Columns = { [Column in keyof SavedPage]: SavedPage[Column] | null };

/** The page in a row. All three columns are empty until an old note is saved as blocks. */
export const storedPage = ({ blocks, blocksFormat, blocksText }: Columns, original: string): SavedPage =>
  blocks && blocksFormat !== null && blocksText !== null ? { blocks, blocksFormat, blocksText } : convertOld(original);

/** Replaces or removes the block with this ID, wherever it is nested. Null if it isn't there. */
function swap(page: Block[], id: string, change: (block: Block) => Block[]): Block[] | null {
  for (const [i, block] of page.entries()) {
    const children = block.id === id ? null : swap(block.children, id, change);
    if (block.id !== id && !children) continue;
    return [...page.slice(0, i), ...(children ? [{ ...block, children }] : change(block)), ...page.slice(i + 1)];
  }
  return null;
}

/** Makes each edit in turn and leaves every other block as it is. Null if a block isn't on the page. */
export function editBlocks(page: Block[], edits: BlockEdit[]): Block[] | null {
  let next: Block[] | null = page;
  for (const { action, id, blocks } of edits) {
    if (id === null) {
      if (action !== "insert_after") return null;
      next = [...blocks, ...next];
    } else {
      next = swap(next, id, (old) => {
        if (action === "remove") return [];
        if (action === "insert_after") return [old, ...blocks];
        // The first new block takes the old one's place, and keeps its ID and what is under it.
        const [first, ...rest] = blocks;
        return first ? [{ ...first, id, children: [...first.children, ...old.children] }, ...rest] : [];
      });
    }
    if (!next) return null;
  }
  return next;
}
