"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";
import { useToday } from "@/lib/browser-state";
import { useDemo } from "@/lib/demo";
import { ASK_LENGTH, chosenLine, linesFor, nextLine, type Line, type Moved } from "@/lib/one-box";
import { searchWords } from "@/lib/search";
import { SignedOutError } from "@/lib/task-client";
import { useSearch } from "@/lib/use-search";
import { isWorking, useSharedChat } from "./chat-panel";
import { Dialog } from "./dialog";
import { Icon } from "./icon";
import { ItemLabel } from "./links-field";
import { OpenedItem, type OpenItem } from "./opened-item";
import { AddDialog } from "./quick-add";

const useHint = () => (useDemo() ? "Search or add" : "Search, add or ask Claude");

type Next = { what: "box" } | { what: "add"; title: string } | { what: "item"; item: OpenItem };
/** What is open, and what was pressed to open it. */
type Open = Next & { from: Element | null };

const BoxContext = createContext<(from: Element | null) => void>(() => {});

const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform);
const never = () => () => {};

/** Around every screen. Opens the box from its button, its icon, or Cmd+K (Ctrl+K on Windows and Linux). */
export function OneBox({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const today = useToday();
  const show = (from: Element | null) => setOpen({ what: "box", from });
  const close = () => setOpen(null);

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const pressed = onMac() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!pressed || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k" || event.defaultPrevented) return;
    event.preventDefault(); // Browsers use it for their own search.
    // Anything open may hold unsaved text, so it is left alone.
    if (!document.querySelector("dialog[open]")) show(document.querySelector("[data-one-box]"));
  });
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);

  return (
    <BoxContext value={show}>
      {children}
      {open?.what === "box" && <Box from={open.from} today={today ?? ""} onClose={close} onNext={(next) => setOpen({ ...next, from: open.from })} />}
      {open?.what === "add" && <AddDialog from={open.from} initialKind="task" initialTitle={open.title} closeOutside onClose={close} />}
      {open?.what === "item" && today && <OpenedItem item={open.item} today={today} from={open.from} onClose={close} />}
    </BoxContext>
  );
}

/** On a computer, at the top of every screen. It looks like the field it turns into. */
export function BoxButton() {
  const show = use(BoxContext);
  const hint = useHint();
  const mac = useSyncExternalStore(never, onMac, () => null); // The server can't know.
  return (
    <button
      type="button"
      data-one-box
      aria-haspopup="dialog"
      aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
      onClick={(event) => show(event.currentTarget)}
      className="panel hidden min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-pill px-5 text-left text-muted hover:text-ink lg:flex"
    >
      <Icon name="search" className="size-5" />
      <span className="flex-1 truncate">{hint}</span>
      {mac !== null && <kbd className="font-sans text-sm">{mac ? "⌘K" : "Ctrl K"}</kbd>}
    </button>
  );
}

export function BoxIcon() {
  const show = use(BoxContext);
  const hint = useHint();
  return (
    <button
      type="button"
      aria-label={hint}
      aria-haspopup="dialog"
      onClick={(event) => show(event.currentTarget)}
      className="panel grid size-target shrink-0 cursor-pointer place-items-center rounded-pill text-ink hover:text-ink lg:hidden"
    >
      <Icon name="search" className="size-5" />
    </button>
  );
}

function subscribeToHeight(onChange: () => void) {
  window.visualViewport?.addEventListener("resize", onChange);
  return () => window.visualViewport?.removeEventListener("resize", onChange);
}
/** What a phone's keyboard leaves free. */
const useFreeHeight = () => useSyncExternalStore(subscribeToHeight, () => window.visualViewport?.height ?? window.innerHeight, () => 0);

type BoxProps = { from: Element | null; today: string; onClose: () => void; onNext: (next: Next) => void };

function Box({ from, today, onClose, onNext }: BoxProps) {
  const id = useId();
  const router = useRouter();
  const hint = useHint();
  const demo = useDemo();
  const { chat, setView } = useSharedChat();
  const [text, setText] = useState("");
  const [moved, setMoved] = useState<Moved>(null);
  const list = useRef<HTMLDivElement>(null);
  const height = useFreeHeight();
  const { items: found, more, error, searching } = useSearch(text);

  const typed = text.trim();
  const working = isWorking(chat);
  const available = !demo && chat.history.data?.available !== false;
  const lines = linesFor({ text, found, canAsk: available && !working });
  const chosen = chosenLine(lines, moved, text, searching);
  const idOf = (line: Line) => `${id}-${line.key}`;

  function choose(line: Line) {
    if (line.key === "add") return onNext({ what: "add", title: typed });
    if ("item" in line) {
      const { type, id: itemId } = line.item;
      if (type === "task" || type === "event") return onNext({ what: "item", item: { type, id: itemId } });
      onClose();
      return router.push(`/${type}s/${itemId}`);
    }
    onClose();
    setView("chat");
    // On a computer the chat is already beside this. The width is the lg breakpoint.
    if (!window.matchMedia("(min-width: 64rem)").matches) router.push("/chat");
    void chat.send(typed);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return; // Enter and arrows also pick a word in some keyboards.
    if (event.key === "Enter") {
      event.preventDefault();
      if (chosen && !event.repeat) choose(chosen);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = nextLine(lines, chosen, event.key === "ArrowDown" ? 1 : -1);
      if (!next) return;
      setMoved({ text, key: next.key });
      list.current?.querySelector(`[id="${idOf(next)}"]`)?.scrollIntoView({ block: "nearest" });
    }
  }

  const row = (line: Line, children: React.ReactNode) => (
    <div
      key={line.key}
      id={idOf(line)}
      role="option"
      aria-selected={line.key === chosen?.key}
      onPointerDown={(event) => event.preventDefault()} // Keeps typing in the field, and a phone's keyboard open.
      onClick={() => choose(line)}
      className="group/line flex min-h-target cursor-pointer items-center gap-3 rounded-control px-3 py-2 hover:bg-canvas aria-selected:bg-soft"
    >
      {children}
      <span aria-hidden="true" className="invisible ml-auto shrink-0 rounded-control border border-line bg-surface px-2 text-sm text-muted group-aria-selected/line:visible">
        Enter
      </span>
    </div>
  );
  const action = (line: Line, icon: "plus" | "chat", label: string) =>
    row(
      line,
      <>
        <Icon name={icon} className="size-5 text-action" />
        <span className="line-clamp-2 min-w-0 wrap-anywhere">
          <span className="font-medium">{label}</span> “{typed}”
        </span>
      </>,
    );

  const status = error
    ? error instanceof SignedOutError
      ? "You’ve been signed out. Sign in again, then retry."
      : "Can’t search right now. Check your connection."
    : searching
      ? found.length === 0 && "Searching…"
      : found.length === 0
        ? searchWords(text) ? "Nothing found." : "That’s too long to search for."
        : more && "There are more. Add a word to narrow it down.";

  return (
    <Dialog label={hint} from={from} focusFirstField atTop onClose={onClose} onClickOutside={onClose}>
      <div className="flex flex-col" style={{ maxHeight: height ? `calc(${height}px - var(--spacing-gutter) * 2)` : undefined }}>
        <div className="flex shrink-0 items-center gap-3 pl-4">
          <Icon name="search" className="size-5 text-muted" />
          <input
            role="combobox"
            aria-label={hint}
            aria-expanded={lines.length > 0}
            aria-controls={`${id}-lines`}
            aria-autocomplete="list"
            aria-activedescendant={chosen ? idOf(chosen) : undefined}
            placeholder={hint}
            maxLength={ASK_LENGTH}
            autoComplete="off"
            enterKeyHint="go"
            // 16px, because iPhones zoom the page for anything smaller.
            className="min-h-tabbar min-w-0 flex-1 bg-transparent text-base outline-none!"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
          />
          <button type="button" aria-label="Close" onClick={onClose} className="grid size-tabbar shrink-0 cursor-pointer place-items-center text-muted hover:text-ink">
            <Icon name="close" />
          </button>
        </div>
        {typed && (
          <div id={`${id}-lines`} ref={list} role="listbox" aria-label="What to do" className="flex min-h-0 flex-col border-t border-line">
            {found.length > 0 && (
              <div role="group" aria-label="Found" className={`min-h-0 overflow-y-auto overscroll-contain p-2 ${searching ? "opacity-60" : ""}`}>
                {lines.map((line) => "item" in line && row(line, <ItemLabel item={line.item} today={today} part={line.item.part} />))}
              </div>
            )}
            <div role="group" aria-label="Or" className="shrink-0 border-line p-2 not-first:border-t">
              {lines.map((line) => line.key === "add" && action(line, "plus", "Add task"))}
              {lines.map((line) => line.key === "ask" && action(line, "chat", "Ask Claude"))}
            </div>
          </div>
        )}
        <p role="status" className="shrink-0 px-5 pb-3 text-sm text-muted text-pretty empty:hidden">
          {typed ? status : "Type to find something, or to add it."}
        </p>
        {typed && working && available && <p className="shrink-0 px-5 pb-3 text-sm text-muted">Claude is still answering. You can ask again after that.</p>}
      </div>
    </Dialog>
  );
}
