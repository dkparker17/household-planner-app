"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import type { Confirmation, Exchange } from "@/server/data";
import { useToday } from "@/lib/browser-state";
import {
  approveLabel,
  describeHeld,
  explainProblem,
  explainRefused,
  explainSkipped,
  summarize,
  type ChangeLine,
} from "@/lib/chat-words";
import { isKnownChange } from "@/lib/known-change";
import { NO_CONNECTION } from "@/lib/task-client";
import { useDecide, useUndoMessage } from "@/lib/use-chat";
import { useTags } from "@/lib/use-tags";
import { Button } from "./button";
import { Icon } from "./icon";
import { useMembers } from "./planner-provider";
import { inPlanOrder } from "@/lib/plan-words";
import { PlanPreview, ReworkPreview } from "./plan-preview";
import { ReloadButton } from "./reload";

type Props = { exchange: Exchange; onRetry?: () => void };

/** One message, Claude's reply, and cards for what actually changed. */
export function ChatExchange({ exchange, onRetry }: Props) {
  const { text, reply, status, changes, confirmation } = exchange;
  const working = status === "working";
  // Only what happens in front of the reader moves, not old messages as they load.
  const [live] = useState(working);
  const enter = live ? "rise" : "";
  return (
    <li className={`grid gap-3 ${enter}`}>
      <p className="ml-auto max-w-[85%] rounded-panel bg-accent-soft px-3 py-2 whitespace-pre-wrap wrap-anywhere">
        <span className="sr-only">You: </span>
        {text}
      </p>
      {/* Busy, so a screen reader reads the finished reply instead of every piece of it. */}
      <div aria-busy={working} className="grid gap-3">
        {reply && (
          <p className="whitespace-pre-wrap wrap-anywhere">
            <span className="sr-only">Claude: </span>
            {reply}
          </p>
        )}
        {working && <p className="text-sm text-muted motion-safe:animate-pulse">Claude is working…</p>}
        {changes.length > 0 && <Changes exchange={exchange} enter={enter} />}
        {confirmation &&
          (confirmation.changes.every(isKnownChange) ? (
            <Approval confirmation={confirmation} changed={changes.length > 0} working={working} enter={enter} />
          ) : (
            <NeedsReload enter={enter} />
          ))}
        {status === "failed" && (
          <div className="flex flex-wrap items-center gap-x-3 text-sm">
            <p className="text-danger">{explainProblem(exchange.problem)}</p>
            {/* Not once something was saved: running it again could add it twice. */}
            {onRetry && changes.length === 0 && !confirmation && (
              <button
                type="button"
                onClick={onRetry}
                className="min-h-target cursor-pointer font-semibold text-accent underline-offset-4 hover:underline"
              >
                Try again
              </button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function Changes({ exchange, enter }: { exchange: Exchange; enter: string }) {
  const undo = useUndoMessage(exchange.id);
  const [note, setNote] = useState("");
  const lines = inPlanOrder(exchange, summarize(exchange.changes, useToday() ?? ""));
  const card = useRef<HTMLElement>(null);
  // A dashboard made from a draft can come with dozens of items.
  const [first, rest] = lines.length > 8 ? [lines.slice(0, 6), lines.slice(6)] : [lines, []];
  const isDashboard = (id: string) => exchange.changes.some((change) => change.itemId === id && change.itemType === "dashboard");
  const draw = ({ id, what, title, undone }: ChangeLine) => (
    <li key={id} className="flex items-start gap-2">
      <Icon name="check" className={`mt-0.5 size-4 ${undone ? "invisible" : "text-accent"}`} />
      <span className="min-w-0 wrap-anywhere">
        <span className="text-muted">{undone ? "Undone" : what}: </span>
        {!undone && what !== "Deleted" && isDashboard(id) ? (
          <Link href={`/dashboards/${id}`} className="font-medium text-accent underline underline-offset-4">
            {title}
          </Link>
        ) : (
          <span className={undone ? "text-muted line-through" : ""}>{title}</span>
        )}
      </span>
    </li>
  );
  const canUndo = exchange.status !== "working" && lines.some((line) => !line.undone);

  async function undoAll() {
    setNote("");
    try {
      const answer = await undo.mutateAsync();
      setNote(answer.ok ? explainSkipped(exchange, answer.skipped) : "This can’t be undone any more.");
      card.current?.focus(); // The button may be gone, and the keyboard's place with it.
    } catch {
      setNote(NO_CONNECTION);
    }
  }

  return (
    <section ref={card} tabIndex={-1} aria-label="Changes" className={`panel p-3 text-sm ${enter}`}>
      <ul className="grid gap-2">{first.map(draw)}</ul>
      {rest.length > 0 && (
        <details>
          <summary className="min-h-target cursor-pointer content-center text-muted">and {rest.length} more</summary>
          <ul className="grid gap-2">{rest.map(draw)}</ul>
        </details>
      )}
      {canUndo && (
        <Button className="mt-3 w-full" busy={undo.isPending} onClick={() => void undoAll()}>
          {lines.length > 1 ? "Undo all" : "Undo"}
        </Button>
      )}
      <p role="status" className={note ? "mt-2 text-muted" : "sr-only"}>
        {note}
      </p>
    </section>
  );
}

const DECIDED = {
  approved: "You approved this",
  declined: "You said no, so this wasn’t done",
  replaced: "Replaced by a newer draft",
  expired: "Not approved within a day, so this wasn’t done",
};

/** In place of a card this page is too old to describe. It can't be approved from here. */
function NeedsReload({ enter }: { enter: string }) {
  return (
    <section aria-label="Approval" className={`panel p-3 text-sm ${enter}`}>
      <p>The planner was updated since you opened it. Reload to see this.</p>
      <ReloadButton className="mt-3 w-full" />
    </section>
  );
}

/** `changed` is whether anything was saved because of the message. */
type ApprovalProps = { confirmation: Confirmation; changed: boolean; working: boolean; enter: string };

function Approval({ confirmation, changed, working, enter }: ApprovalProps) {
  const { status, changes } = confirmation;
  const { members } = useMembers();
  const tags = useTags();
  const today = useToday() ?? "";
  const decide = useDecide(confirmation.id);
  const [note, setNote] = useState("");
  const card = useRef<HTMLElement>(null);

  async function press(approve: boolean) {
    setNote("");
    try {
      const answer = await decide.mutateAsync(approve);
      if (answer.ok) setNote(explainRefused(changes, answer.refused));
      else if (answer.reason === "signed_out") setNote("You’ve been signed out. Sign in again.");
      // Anything else was decided or expired elsewhere, which the refreshed card shows.
      card.current?.focus();
    } catch {
      setNote(NO_CONNECTION);
    }
  }

  const all = (action: Confirmation["changes"][number]["action"]) => changes.every((change) => change.action === action);
  const heading = all("build") ? "Draft, not saved yet" : all("rework") ? "Changes, not saved yet" : "Needs your approval";
  const list = (
    <ul className="mt-2 grid gap-2">
      {changes.map((change, index) => {
        if (change.action === "build") {
          return (
            <li key={index}>
              <PlanPreview held={change} today={today} />
            </li>
          );
        }
        if (change.action === "rework") {
          return (
            <li key={index}>
              <ReworkPreview held={change} today={today} />
            </li>
          );
        }
        const { what, details } = describeHeld(change, { members, tags, today });
        return (
          <li key={index} className="wrap-anywhere">
            {what}
            {details.length > 0 && <span className="block text-muted">{details.join(" · ")}</span>}
          </li>
        );
      })}
    </ul>
  );

  return (
    <section
      ref={card}
      tabIndex={-1}
      aria-label="Approval"
      className={`text-sm ${enter} ${status === "pending" ? "panel border-accent p-3" : "text-muted"}`}
    >
      {status === "pending" ? (
        <>
          <h3 className="font-semibold">{heading}</h3>
          {list}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button className="shrink-0 grow" busy={decide.isPending && !decide.variables} disabled={working || decide.isPending} onClick={() => void press(false)}>
              Don’t
            </Button>
            <Button
              look="primary"
              className="shrink-0 grow"
              busy={decide.isPending && decide.variables}
              disabled={working || decide.isPending}
              onClick={() => void press(true)}
            >
              {approveLabel(changes)}
            </Button>
          </div>
        </>
      ) : (
        <details>
          <summary className="min-h-target cursor-pointer content-center">{status === "approved" && !changed ? "You approved this, but nothing was changed" : DECIDED[status]}</summary>
          {list}
        </details>
      )}
      <p role="status" className={note ? "mt-2 text-danger" : "sr-only"}>
        {note}
      </p>
    </section>
  );
}
