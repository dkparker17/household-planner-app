"use client";

import { addColumnAfter, addRowAfter, deleteColumn, deleteRow } from "prosemirror-tables";
import { useEffect, useReducer, useState } from "react";
import { isLive, LIVE_NAMES, type LiveType } from "@/lib/live-blocks";
import { isSafeLink } from "@/lib/page";
import { Button } from "./button";
import { Icon } from "./icon";
import { useLivePage } from "./live-page";
import { placesIn } from "./live-specs";
import type { Editor } from "./page-editor";

const KINDS = {
  paragraph: "Text",
  "heading 1": "Heading 1",
  "heading 2": "Heading 2",
  "heading 3": "Heading 3",
  bulletListItem: "List",
  numberedListItem: "Numbered",
  checkListItem: "Checklist",
  quote: "Quote",
  codeBlock: "Code",
};
const EMPTY_TABLE = {
  type: "tableContent",
  headerRows: 1,
  rows: Array.from({ length: 3 }, () => ({ cells: ["", ""] })),
} as const;

/** Adds what people leave out when they type an address. */
function toLink(typed: string): string {
  const text = typed.trim();
  if (/^[a-z][a-z\d+.-]*:/i.test(text)) return text;
  return /^[^\s@/]+@[^\s@/]+$/.test(text) ? `mailto:${text}` : `https://${text}`;
}

type ToolProps = { label: string; on?: boolean; disabled?: boolean; onPress: () => void; children: React.ReactNode };

/** Narrower with a mouse, so the whole toolbar fits on one line. With touch it slides sideways instead. */
function Tool({ label, on, disabled, onPress, children }: ToolProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={on}
      disabled={disabled}
      // Keeps the selection, and a phone's keyboard, where they are.
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      className="grid size-target shrink-0 pointer-fine:w-8 cursor-pointer place-items-center rounded-control hover:bg-accent-soft disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-accent-soft aria-pressed:text-accent"
    >
      {children}
    </button>
  );
}

export function PageToolbar({ editor }: { editor: Editor }) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const [link, setLink] = useState<{ address: string; saved?: string; problem?: string } | null>(null);
  const onDashboard = useLivePage() !== null;
  const [addingLive, setAddingLive] = useState(false);
  useEffect(() => {
    const stops = [editor.onChange(refresh), editor.onSelectionChange(refresh)];
    refresh();
    return () => stops.forEach((stop) => stop());
  }, [editor]);

  const { block } = editor.getTextCursorPosition();
  const styles = editor.getActiveStyles();
  const kind = block.type === "heading" ? `heading ${block.props.level}` : block.type;
  const inTable = block.type === "table";

  function setKind(kind: string) {
    const [type, level] = kind.split(" ");
    const chosen = editor.getSelection()?.blocks ?? [block];
    for (const { id, type: before } of chosen) {
      if (before === "table" || before === "divider" || isLive({ type: before })) continue;
      editor.updateBlock(id, { type, props: level ? { level: Number(level) } : {} } as never);
    }
    editor.focus();
  }

  function insert(added: object) {
    const [{ id }] = editor.insertBlocks([added as never], block, "after");
    editor.setTextCursorPosition(editor.getNextBlock(id) && !("content" in added) ? editor.getNextBlock(id)! : id);
    editor.focus();
  }

  /** In place of an empty line, so none is left above it. */
  function insertLive(type: LiveType) {
    const isEmpty = block.type === "paragraph" && (block.content as unknown[]).length === 0 && block.children.length === 0;
    const [{ id }] = editor.insertBlocks([{ type } as never], block, isEmpty ? "before" : "after");
    const next = editor.getNextBlock(id);
    if (next) editor.setTextCursorPosition(next);
    setAddingLive(false);
    // Once the list above it, which it can replace, is gone.
    requestAnimationFrame(() => placesIn(editor).all().find((place) => place.id === id)?.at.scrollIntoView({ block: "nearest" }));
  }

  function saveLink() {
    const address = toLink(link!.address);
    if (!isSafeLink(address)) return setLink({ ...link!, problem: "Type a web address, an email address or a tel: number." });
    if (link!.saved) editor.deleteLink();
    editor.createLink(address, editor.getSelectedText() || (link!.saved ? undefined : link!.address.trim()));
    setLink(null);
    editor.focus();
  }

  return (
    <div className="sticky top-(--toolbar-top,calc(var(--spacing-gutter)*-1)) z-10 rounded-t-control border-b border-line bg-surface">
      <div role="toolbar" aria-label="Formatting" className="flex items-center gap-1 overflow-x-auto p-1 pointer-fine:gap-0.5">
        <select
          aria-label="Kind of text"
          className="min-h-target w-28 shrink-0 cursor-pointer rounded-control bg-surface px-2 disabled:opacity-40"
          value={kind in KINDS ? kind : ""}
          disabled={!(kind in KINDS)}
          onChange={(event) => setKind(event.target.value)}
        >
          {!(kind in KINDS) && <option value="">{inTable ? "Table" : "Other"}</option>}
          {Object.entries(KINDS).map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
        {/* First, because on a phone the end of this line is out of sight. */}
        {onDashboard && (
          <Tool label="Add tasks, a calendar, links or dashboards" on={addingLive} disabled={inTable} onPress={() => setAddingLive(!addingLive)}>
            <Icon name="board" />
          </Tool>
        )}
        <Tool label="Bold" on={!!styles.bold} onPress={() => editor.toggleStyles({ bold: true })}>
          <b>B</b>
        </Tool>
        <Tool label="Italic" on={!!styles.italic} onPress={() => editor.toggleStyles({ italic: true })}>
          <i className="font-serif">I</i>
        </Tool>
        <Tool label="Strikethrough" on={!!styles.strike} onPress={() => editor.toggleStyles({ strike: true })}>
          <s>S</s>
        </Tool>
        <Tool
          label="Link"
          on={link !== null}
          onPress={() => {
            const saved = editor.getSelectedLinkUrl();
            setLink(link ? null : { address: saved ?? "", saved });
          }}
        >
          <Icon name="link" />
        </Tool>
        <Tool label="Move out" disabled={inTable || !editor.canUnnestBlock()} onPress={() => editor.unnestBlock()}>
          <Icon name="outdent" />
        </Tool>
        <Tool label="Move in" disabled={inTable || !editor.canNestBlock()} onPress={() => editor.nestBlock()}>
          <Icon name="indent" />
        </Tool>
        <Tool label="Add a table" disabled={inTable} onPress={() => insert({ type: "table", content: EMPTY_TABLE })}>
          <Icon name="table" />
        </Tool>
        <Tool label="Add a line across" disabled={inTable} onPress={() => insert({ type: "divider" })}>
          <Icon name="divider" />
        </Tool>
        <Tool label="Undo" onPress={() => editor.undo()}>
          <Icon name="undo" />
        </Tool>
        <Tool label="Redo" onPress={() => editor.redo()}>
          <Icon name="redo" />
        </Tool>
      </div>
      {addingLive && !inTable && (
        <div role="toolbar" aria-label="Add to the text" className="flex gap-2 overflow-x-auto border-t border-line p-1 text-sm *:shrink-0">
          {(Object.keys(LIVE_NAMES) as LiveType[]).map((type) => (
            <Button key={type} onClick={() => insertLive(type)}>
              {LIVE_NAMES[type]}
            </Button>
          ))}
        </div>
      )}
      {inTable && (
        <div role="toolbar" aria-label="Table" className="flex gap-2 overflow-x-auto *:shrink-0 border-t border-line p-1 text-sm">
          <Button onClick={() => editor.exec(addRowAfter)}>Add row</Button>
          <Button onClick={() => editor.exec(addColumnAfter)}>Add column</Button>
          <Button look="danger" onClick={() => editor.exec(deleteRow)}>
            Remove row
          </Button>
          <Button look="danger" onClick={() => editor.exec(deleteColumn)}>
            Remove column
          </Button>
          <Button look="danger" onClick={() => editor.removeBlocks([block])}>
            Remove table
          </Button>
        </div>
      )}
      {link && (
        <div className="grid gap-2 border-t border-line p-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              autoFocus
              aria-label="Link address"
              placeholder="example.com"
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
              className="field min-w-40 flex-1"
              value={link.address}
              onChange={(event) => setLink({ ...link, address: event.target.value, problem: undefined })}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault(); // It would save the whole form.
                saveLink();
              }}
            />
            <Button disabled={!link.address.trim()} onClick={saveLink}>
              {link.saved ? "Change link" : "Add link"}
            </Button>
          </div>
          {link.saved && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {isSafeLink(link.saved) && (
                <a
                  href={link.saved}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-target items-center px-3 text-accent underline underline-offset-4"
                >
                  Open link
                </a>
              )}
              <Button
                look="danger"
                onClick={() => {
                  editor.deleteLink();
                  setLink(null);
                }}
              >
                Remove link
              </Button>
            </div>
          )}
          {link.problem && (
            <p role="alert" className="text-sm text-danger">
              {link.problem}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
