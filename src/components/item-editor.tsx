"use client";

import { useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import type { ItemRef } from "@/server/data";
import { afterSaving, changedFields, knownTags, unsavedEdits } from "@/lib/draft";
import { exportItem, saveFile } from "@/lib/export-item";
import { fadeOut } from "@/lib/grow";
import { NO_CONNECTION } from "@/lib/task-client";
import { keepDraft, readDraft } from "@/lib/text-draft";
import { useTags } from "@/lib/use-tags";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { TrashButton } from "./hold-button";
import { Icon } from "./icon";
import { LinksField } from "./links-field";
import { useMembers } from "./planner-provider";
import { SkeletonForm } from "./skeleton";

type Item = { id: string; version: number; date?: string | null };
type Fields = { tagIds: string[] };
type Refused = { ok: false; reason: string; count?: number };
/** Which dates of a repeating event. `reset` accepts that dates changed on their own go back to normal. */
export type Dates = { scope: "one" | "all"; reset?: boolean };

/** What differs between types of item. Everything about saving safely is the same. */
export type Kind<T extends Item, D extends Fields> = {
  noun: ItemRef["type"];
  toDraft: (item: T) => D;
  labels: Record<keyof D, string>;
  /** What is typed. It is kept on this device until it is saved. */
  texts: (keyof D & string)[];
  describe: { [Field in keyof D]: (draft: D) => string };
  /** The saved item, or the latest version if someone else changed it, or why it was refused. */
  save: (item: T, changes: Partial<D>, dates?: Dates) => Promise<{ saved: T } | { latest: T } | Refused>;
  saving: boolean;
  remove: (item: T, dates?: Dates) => Promise<Refused | undefined>;
  removing: boolean;
  /** For a repeating event, which dates these changes can be for. The person is always asked. */
  dates?: (item: T, changes: Partial<D>) => Dates["scope"][] | null;
  /** What to ask when saving would also do something to other items. The answer comes back as `reset`. */
  warn?: (count: number) => { text: string; yes: string };
  /** What to say first when deleting also does something else. */
  beforeDelete?: (item: T) => { text: string; yes: string } | null;
  /** Deleting starts with a trash button, which turns into one to hold. For pages, which hold a lot. */
  holdToDelete?: boolean;
  /** Deleting has become likely, so what comes after it can be loaded. */
  beforeLeaving?: () => void;
  explain: (refusal: Refused) => string;
  /** Anything else worth saying when it changed while open. */
  news?: (before: T, latest: T) => string;
  /** What goes above the main panel of a page, on panels of its own. */
  top?: (draft: D, set: (values: Partial<D>) => void, item: T) => React.ReactNode;
  fields: (draft: D, set: (values: Partial<D>) => void, item: T) => React.ReactNode;
};

type LinkProps = { today: string; onOpen: (item: ItemRef) => void };
type Props<T extends Item, D extends Fields> = Kind<T, D> & {
  /** Undefined while it loads. */
  item: T | undefined;
  /** Why it can't be opened, if it can't. */
  unopened: string;
  from: Element | null;
  onClose: () => void;
} & LinkProps;
export type Closer = {
  requestClose: () => void;
  clickOutside: () => void;
  /** Goes somewhere else, after asking about unsaved changes. */
  leave: (go: () => void) => void;
};

/** Opens one item for editing in a window. */
export function ItemEditor<T extends Item, D extends Fields>({
  item,
  unopened,
  from,
  onClose,
  today,
  onOpen,
  ...kind
}: Props<T, D>) {
  const form = useRef<Closer>(null); // The form may want to ask about unsaved text first.
  return (
    <Dialog
      label={`${item ? "Edit" : "Opening"} ${kind.noun}`}
      from={from}
      onClose={() => (form.current ? form.current.requestClose() : onClose())}
      onClickOutside={() => (form.current ? form.current.clickOutside() : onClose())}
    >
      {item ? (
        <EditorForm ref={form} item={item} kind={kind} onClose={onClose} today={today} onOpen={onOpen} />
      ) : unopened ? (
        <Message onClose={onClose}>{unopened}</Message>
      ) : (
        <SkeletonForm label="Opening…" />
      )}
    </Dialog>
  );
}

export function Message({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="grid gap-4">
      <p role="status">{children}</p>
      <Button className="justify-self-start" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}

/** Stays above a phone's tabs, or at the bottom of a computer's window. */
const PAGE_BAR =
  "sticky bottom-[calc(var(--spacing-tabs)+0.5rem)] z-10 panel-raised p-3 lg:-bottom-4";

/** Takes the place of the buttons, and of the focus on the one just pressed. */
function Question({ text, page, children }: { text: string; page: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), [text]);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={text}
      tabIndex={-1}
      // Always in view, because it can be taller than the buttons it replaces.
      className={`arrive grid gap-3 outline-none ${page ? PAGE_BAR : "sticky -bottom-gutter border-t border-line -mx-gutter -mb-gutter bg-surface p-gutter"}`}
    >
      <p>{text}</p>
      <div className="flex flex-wrap items-center justify-end gap-3">{children}</div>
    </div>
  );
}

/** What is waiting for an answer. `reset` counts the dates that would go back to normal. */
type Asking = {
  act: "save" | "delete";
  scopes: Dates["scope"][];
  reset?: number;
  warning?: { text: string; yes: string };
};

function askWhich({ act, scopes, reset, warning }: Asking): string {
  if (warning) return warning.text;
  if (reset) {
    return `${reset === 1 ? "1 date" : `${reset} dates`} changed or deleted separately will be reset.`;
  }
  if (scopes.includes("one")) return `${act === "save" ? "Change" : "Delete"} only this one, or all dates, including past ones?`;
  return act === "save"
    ? "This changes all dates, including past ones."
    : "This deletes all dates, including past ones.";
}

function answerLabel({ act, scopes, reset, warning }: Asking, scope: Dates["scope"]): string {
  if (warning) return warning.yes;
  if (reset) return "Reset and save";
  if (scopes.length > 1) return scope === "one" ? "Only this one" : "All dates";
  return act === "save" ? "Change all" : "Delete all";
}

/** Unsaved text from an earlier time, applied if the item is still the same. Otherwise the person chooses. */
function startFrom<T extends Item, D extends Fields>(item: T, { noun, toDraft, texts }: Kind<T, D>, userId: string) {
  const current = toDraft(item);
  const found = readDraft(userId, draftName(noun, item));
  const typed = Object.fromEntries(Object.entries(found?.values ?? {}).filter(([name]) => (texts as string[]).includes(name)));
  const unsaved = changedFields(current, { ...current, ...typed } as D);
  if (Object.keys(unsaved).length === 0) return { draft: current, kept: {}, conflict: "", restored: false };
  if (found!.version === item.version) return { draft: { ...current, ...unsaved }, kept: {}, conflict: "", restored: true };
  const conflict = `This ${noun} changed after you typed something and left without saving. This is the latest version.`;
  return { draft: current, kept: unsaved, conflict, restored: false };
}
const draftName = (noun: string, { id, date }: Item) => [noun, id, date].filter(Boolean).join(".");

type FormProps<T extends Item, D extends Fields> = {
  ref: React.Ref<Closer>;
  item: T;
  kind: Kind<T, D>;
  onClose: () => void;
  /** It fills a page instead of a window. Saving stays here, and links to other types open on top. */
  page?: boolean;
} & LinkProps;

/** Conflicts, unsaved text, links, exporting and deleting, for every type of item. */
export function EditorForm<T extends Item, D extends Fields>({
  ref,
  item,
  kind,
  onClose,
  page = false,
  today,
  onOpen,
}: FormProps<T, D>) {
  const { noun, toDraft, labels, describe } = kind;
  const tags = useTags();
  const userId = useMembers().viewer?.id ?? "";
  const [start] = useState(() => startFrom(item, kind, userId));

  // `saved` is the item as last seen on the server. `kept` is text a conflict left unsaved.
  const [saved, setSaved] = useState(item);
  const [draft, setDraft] = useState<D>(start.draft);
  const [kept, setKept] = useState<Partial<D>>(start.kept);
  const [conflict, setConflict] = useState(start.conflict);
  const [restored, setRestored] = useState(start.restored);
  const [tooBigToKeep, setTooBigToKeep] = useState(false);
  const [problem, setProblem] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  /** Where to go once unsaved changes are discarded. */
  const [leaving, setLeaving] = useState<{ go: () => void } | null>(null);

  const form = useRef<HTMLFormElement>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [answered, setAnswered] = useState<Dates["scope"] | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const [exporting, setExporting] = useState(false);

  function set(values: Partial<D>) {
    setDraft((current) => ({ ...current, ...values }));
    setAsking(null); // The question was about what was typed before.
    setJustSaved(false);
  }
  const changes = changedFields(toDraft(saved), draft);
  const hasChanges = Object.keys(changes).length > 0;
  const hasKept = Object.keys(kept).length > 0;
  const busy = kind.saving || kind.removing;
  /** Only a page stays open with everything saved. */
  const nothingToSave = page && !hasChanges && !hasKept;

  // The chat can change an open note. With nothing typed there is nothing to lose, so show it.
  // Otherwise saving finds the newer version and asks.
  if (page && item.version > saved.version && !hasChanges && !hasKept && !busy) {
    setSaved(item);
    setDraft((current) => afterSaving(current, current, toDraft(item)));
    setJustSaved(false);
  }

  const finished = useRef(false);
  const keep = useEffectEvent(() => {
    if (finished.current) return;
    const typed = Object.entries({ ...kept, ...changes }).filter(([name]) => (kind.texts as string[]).includes(name));
    const version = hasKept ? 0 : saved.version; // With a choice still open, ask again next time.
    const ok = keepDraft(userId, draftName(noun, saved), typed.length > 0 ? { version, values: Object.fromEntries(typed) } : null);
    setTooBigToKeep(!ok);
  });
  useEffect(() => {
    const timer = setTimeout(() => keep(), 500);
    return () => clearTimeout(timer);
  }, [draft, kept, saved]);
  useEffect(() => {
    const now = () => keep();
    // A phone may close the page without any other warning.
    document.addEventListener("visibilitychange", now);
    return () => {
      document.removeEventListener("visibilitychange", now);
      now();
    };
  }, []);

  // A page keeps its place when something appears above, so it can only scroll there afterwards.
  useEffect(() => {
    if (page && conflict) form.current?.scrollIntoView();
  }, [page, conflict, saved.version]);

  /** Saved or discarded, so nothing is left to keep. */
  function finish(go: () => void) {
    finished.current = true;
    keepDraft(userId, draftName(noun, saved), null);
    go();
  }

  /** On a page, once there is nothing left to decide. */
  function settle() {
    setAsking(null);
    setKept({});
    setConflict("");
    setRestored(false);
  }

  function leave(go: () => void) {
    setAsking(null);
    if ((hasChanges || hasKept) && !leaving && !unavailable) setLeaving({ go });
    else go();
  }
  const requestClose = () => leave(onClose);
  /** The same as Cancel, except that it never answers the question about unsaved text. */
  const clickOutside = () => {
    if (!leaving) requestClose();
  };
  useImperativeHandle(ref, () => ({ requestClose, clickOutside, leave }));

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!hasChanges) return page ? settle() : finish(onClose);
    const scopes = kind.dates?.(saved, changes);
    if (scopes) setAsking({ act: "save", scopes });
    else void save();
  }

  /** True once it is deleted. */
  async function pressDelete(): Promise<boolean> {
    const scopes = kind.dates?.(saved, {});
    const warning = kind.beforeDelete?.(saved) ?? undefined;
    if (!scopes && !warning) return deleteItem();
    setAsking({ act: "delete", scopes: scopes ?? ["all"], warning });
    return false;
  }

  function answer(scope: Dates["scope"]) {
    setAnswered(scope);
    if (asking?.act === "delete") void deleteItem({ scope });
    else void save({ scope, reset: asking?.reset !== undefined });
  }

  async function save(dates?: Dates) {
    setProblem("");
    const sent = changes.tagIds ? { ...changes, tagIds: knownTags(changes.tagIds, tags) } : changes;
    try {
      const answer = await kind.save(saved, sent, dates);
      if ("saved" in answer) {
        if (!page) return finish(onClose);
        // Anything typed while it was saving is kept, and still counts as unsaved.
        setDraft((current) => afterSaving(current, changes, toDraft(answer.saved)));
        setSaved(answer.saved);
        setJustSaved(true);
        return settle();
      }
      setAsking(null);
      if (!("latest" in answer)) {
        const { count } = answer;
        if (count) return setAsking({ act: "save", scopes: ["all"], reset: count, warning: kind.warn?.(count) });
        return answer.reason === "not_found" ? finish(() => setUnavailable(true)) : setProblem(kind.explain(answer));
      }

      const { latest } = answer;
      const news = kind.news?.(saved, latest) ?? "";
      setConflict(`This ${noun} changed while you were editing. This is the latest version.${news}`);
      setKept(unsavedEdits(toDraft(saved), draft, toDraft(latest), kept));
      setSaved(latest);
      setDraft(toDraft(latest));
      // Save is at the bottom, and the explanation is at the top.
      form.current?.closest("dialog")?.scrollTo({ top: 0 });
    } catch {
      setAsking(null);
      setProblem(`${NO_CONNECTION} Your text is still here.`);
    }
  }

  async function deleteItem(dates?: Dates): Promise<boolean> {
    setProblem("");
    try {
      const refusal = await kind.remove(saved, dates);
      if (!refusal) {
        if (page) fadeOut(form.current);
        finish(onClose);
        return true;
      }
      setAsking(null);
      if (refusal.reason === "not_found") finish(() => setUnavailable(true));
      else setProblem(kind.explain(refusal));
    } catch {
      setAsking(null);
      setProblem(NO_CONNECTION);
    }
    return false;
  }

  async function exportFile() {
    setProblem("");
    if (hasChanges || hasKept) return setProblem("Save your changes first, so that the file has them too.");
    setExporting(true);
    try {
      const answer = await exportItem({ type: noun, id: saved.id, date: saved.date });
      if (answer.ok) void saveFile(answer.file);
      else setProblem(kind.explain(answer));
    } catch {
      setProblem(NO_CONNECTION);
    } finally {
      setExporting(false);
    }
  }

  function reapply(fields: Partial<D>) {
    set(fields);
    setKept((current) =>
      Object.fromEntries(Object.entries(current).filter(([field]) => !(field in fields))) as Partial<D>,
    );
  }

  if (unavailable) {
    return <Message onClose={onClose}>This {noun} is unavailable.</Message>;
  }

  return (
    <form ref={form} onSubmit={submit} className="arrive grid gap-4 lg:gap-5">
      {kind.top?.(draft, set, saved)}
      <div className={page ? "panel grid min-w-0 gap-4 p-panel" : "contents"}>
        {conflict && (
          <div role="alert" className="grid gap-3 rounded-panel bg-soft p-panel text-sm">
            <p>{conflict}</p>
            {hasKept && (
              <>
                <p className="font-semibold">Your unsaved changes</p>
                <ul className="grid gap-3">
                  {(Object.keys(kept) as (keyof D & string)[]).map((field) => (
                    <li key={field} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-muted">{labels[field]}</p>
                        <p className="max-h-40 overflow-y-auto whitespace-pre-wrap wrap-anywhere">
                          {describe[field]({ ...draft, ...kept })}
                        </p>
                      </div>
                      <Button className="shrink-0" onClick={() => reapply({ [field]: kept[field] } as Partial<D>)}>
                        Use mine
                      </Button>
                    </li>
                  ))}
                </ul>
                {Object.keys(kept).length > 1 && <Button onClick={() => reapply(kept)}>Use all of mine</Button>}
              </>
            )}
          </div>
        )}

        {restored && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-panel bg-soft p-panel text-sm">
            <p>Your unsaved text from last time is back.</p>
            <Button
              onClick={() => {
                setDraft(toDraft(saved));
                setRestored(false);
              }}
            >
              Discard it
            </Button>
          </div>
        )}

        {kind.fields(draft, set, saved)}
        {tooBigToKeep && hasChanges && (
          <p role="status" className="text-sm text-muted">
            This device can’t keep a copy of your unsaved text, so save before you leave.
          </p>
        )}
        <LinksField
          item={{ type: noun, id: saved.id }}
          today={today}
          onOpen={(link) => (page && (link.type === "task" || link.type === "event") ? onOpen(link) : leave(() => onOpen(link)))}
        />
        <button
          type="button"
          disabled={exporting}
          onClick={() => void exportFile()}
          className="min-h-9 w-fit cursor-pointer text-sm text-muted underline underline-offset-4 hover:text-ink disabled:cursor-default disabled:opacity-50"
        >
          {exporting ? "Exporting…" : "Export as a file"}
        </button>

        {problem && (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        )}
      </div>
      {leaving ? (
        <Question text="Discard your changes?" page={page}>
          <Button look="danger" onClick={() => finish(leaving.go)}>
            Discard
          </Button>
          <Button look="primary" onClick={() => setLeaving(null)}>
            Keep editing
          </Button>
        </Question>
      ) : asking ? (
        <Question text={askWhich(asking)} page={page}>
          <Button className="mr-auto" disabled={busy} onClick={() => setAsking(null)}>
            Back
          </Button>
          {asking.scopes.map((scope, index) => (
            <Button
              key={scope}
              look={asking.act === "delete" ? "danger" : index === 0 ? "primary" : "secondary"}
              busy={busy && answered === scope}
              disabled={busy}
              onClick={() => answer(scope)}
            >
              {answerLabel(asking, scope)}
            </Button>
          ))}
        </Question>
      ) : (
        <div className={`flex flex-wrap items-center justify-end gap-3 ${page ? PAGE_BAR : ""}`}>
          {kind.holdToDelete ? (
            <span className="mr-auto">
              <TrashButton busy={kind.removing} onOpen={kind.beforeLeaving} onConfirm={() => !busy && pressDelete()} />
            </span>
          ) : (
            <Button look="danger" className="mr-auto" busy={kind.removing} disabled={busy} onClick={() => void pressDelete()}>
              Delete
            </Button>
          )}
          {page ? (
            <p role="status" className="text-sm text-muted">
              {hasChanges ? "Not saved yet" : justSaved && <span className="sr-only">Saved</span>}
            </p>
          ) : (
            <Button onClick={requestClose}>Cancel</Button>
          )}
          <Button
            type="submit"
            look="primary"
            busy={kind.saving}
            disabled={busy || nothingToSave}
            className={page ? `min-w-30 ${nothingToSave && justSaved ? "just-saved" : ""}` : ""}
          >
            {hasKept ? (
              "Save without the rest"
            ) : nothingToSave ? (
              <span className="flex items-center justify-center gap-1.5">
                <Icon name="check" className="-ml-1 size-5" />
                Saved
              </span>
            ) : (
              "Save"
            )}
          </Button>
        </div>
      )}
    </form>
  );
}
