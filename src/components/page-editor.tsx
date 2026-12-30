"use client";

import { BlockNoteEditor, BlockNoteSchema, defaultBlockSpecs, defaultStyleSpecs } from "@blocknote/core";
import { en } from "@blocknote/core/locales";
import "@blocknote/core/style.css";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { cleanPage } from "@/lib/clean-page";
import { same } from "@/lib/draft";
import { isSafeLink, type Block } from "@/lib/page";
import { LiveBlocks } from "./live-blocks";
import { liveSpecs } from "./live-specs";
import { PageToolbar } from "./page-toolbar";

// Left out here, so nothing pasted can bring them in: pictures, files, foldable items and colors.
const { image: _i, video: _v, audio: _a, file: _f, toggleListItem: _t, ...blockSpecs } = defaultBlockSpecs;
const { textColor: _c, backgroundColor: _b, ...styleSpecs } = defaultStyleSpecs;
const schema = BlockNoteSchema.create({ blockSpecs: { ...blockSpecs, ...liveSpecs }, styleSpecs });

const createEditor = (start: Block[], label: string) =>
  BlockNoteEditor.create({
    schema,
    initialContent: start.length > 0 ? (start as never) : undefined,
    dictionary: { ...en, placeholders: { emptyDocument: "Write something" } },
    links: { isValidLink: isSafeLink },
    domAttributes: { editor: { class: "page", "aria-label": label } },
  });
export type Editor = ReturnType<typeof createEditor>;

type Props = { start: Block[]; label: string; onChange: (page: Block[]) => void };

/** BlockNote with our own toolbar. Loaded on its own, through `PageField`. */
export default function PageEditor({ start, label, onChange }: Props) {
  const [editor] = useState(() => createEditor(start, label));
  const place = useRef<HTMLDivElement>(null);
  const report = useEffectEvent(onChange);

  useEffect(() => {
    editor.mount(place.current!);
    const opened = cleanPage(editor.document as never);
    const stop = editor.onChange(() => {
      const page = cleanPage(editor.document as never);
      // Back to how it was opened means nothing to save.
      report(same(page, opened) ? start : page);
    });
    return () => {
      stop();
      editor.unmount();
    };
  }, [editor, start]);

  /** Tab indents a list item. Anywhere else it moves on, so nobody is stuck in here with a keyboard. */
  function onKeyDownCapture(event: React.KeyboardEvent) {
    if (event.key !== "Tab" || (event.target as Element).closest(".live-block")) return;
    const { type } = editor.getTextCursorPosition().block;
    const indents = type.endsWith("ListItem") && (event.shiftKey ? editor.canUnnestBlock() : editor.canNestBlock());
    if (!indents && type !== "table") event.stopPropagation();
  }

  return (
    <div className="rounded-control border border-line bg-surface outline-offset-2 outline-action focus-within:border-action has-[.bn-editor:focus]:outline-2">
      <PageToolbar editor={editor} />
      <div ref={place} onKeyDownCapture={onKeyDownCapture} />
      <LiveBlocks editor={editor} />
    </div>
  );
}
