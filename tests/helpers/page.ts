import type { Block } from "@/lib/page";
import { fromMarkdownText } from "@/server/page/markdown";

/** A page for a test. The same text always gives the same page, so two of them can be compared. */
export function page(markdown: string, prefix = "t"): Block[] {
  let count = 0;
  const number = (list: Block[]): Block[] =>
    list.map((block) => ({ ...block, id: `${prefix}${(count += 1)}`, children: number(block.children) }));
  return number(fromMarkdownText(markdown));
}
