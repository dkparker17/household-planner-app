"use client";

import { createContext, use, useState } from "react";
import { useDemo } from "@/lib/demo";
import { useChat } from "@/lib/use-chat";
import { ActivityList } from "./activity-list";
import { ChatExchange } from "./chat-exchange";
import { Icon } from "./icon";
import { EmptyState, LoadProblem } from "./screen";
import { SkeletonList } from "./skeleton";
import { Slide } from "./slide";
import { StickToEnd } from "./stick-to-end";
import { Switch } from "./switch";

const VIEWS = { chat: "Chat", activity: "Activity" };
const IDEAS = ["What’s due this week?", "Add groceries for Saturday", "Dentist Thursday at 2, for both of us"];

type Shared = { chat: ReturnType<typeof useChat>; view: keyof typeof VIEWS; setView: (view: keyof typeof VIEWS) => void };
const ChatContext = createContext<Shared | null>(null);

/** Around every screen, so the box at the top can send a message too, and an answer keeps arriving whatever is open. */
export function ChatProvider({ children }: { children: React.ReactNode }) {
  const [view, setView] = useState<keyof typeof VIEWS>(useDemo() ? "activity" : "chat");
  const chat = useChat();
  return <ChatContext value={{ chat, view, setView }}>{children}</ChatContext>;
}

export function useSharedChat(): Shared {
  const shared = use(ChatContext);
  if (!shared) throw new Error("ChatProvider is missing");
  return shared;
}

/** Claude does one thing at a time. */
export const isWorking = ({ sending, exchanges }: Shared["chat"]) => sending || exchanges.some((exchange) => exchange.status === "working");

export function ChatPanel() {
  const { chat, view, setView } = useSharedChat();
  const demo = useDemo();
  return (
    <>
      <div className="flex items-center justify-between gap-3 px-gutter border-b border-line py-3">
        <h2 className="font-semibold">{VIEWS[view]}</h2>
        {!demo && <Switch label="Panel" options={VIEWS} value={view} onChange={setView} />}
      </div>
      {demo && (
        <p className="border-b border-line px-gutter py-3 text-sm text-muted text-pretty">
          In the full app you can also ask Claude here to plan and change things. That is switched off in the demo.
        </p>
      )}
      <Slide at={Object.keys(VIEWS).indexOf(view)} className="flex min-h-0 flex-1 flex-col">
        {view === "chat" ? <Conversation chat={chat} /> : <ActivityList />}
      </Slide>
    </>
  );
}

function Conversation({ chat }: { chat: ReturnType<typeof useChat> }) {
  const { history, exchanges, sending } = chat;
  const working = isWorking(chat);
  return (
    <>
      <StickToEnd
        label="Conversation"
        jumpTo={sending ? exchanges.at(-1)?.id : undefined}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-gutter py-3"
      >
        {history.error && <LoadProblem error={history.error} what="chat" nothing={!history.data} />}
        {history.isPending && <SkeletonList label="Loading your chat…" />}
        {history.data && !history.data.available && (
          <EmptyState>Chat isn’t turned on yet. It needs a Claude API key. Everything else works without it.</EmptyState>
        )}
        {history.data?.available && exchanges.length === 0 && <Ideas onChoose={chat.setDraft} />}
        <ol className={`grid gap-6 ${history.data ? "arrive" : ""}`}>
          {exchanges.map((exchange) => (
            <ChatExchange
              key={exchange.id}
              exchange={exchange}
              onRetry={working ? undefined : () => void chat.send(exchange.text)}
            />
          ))}
        </ol>
      </StickToEnd>
      {history.data?.available && <Composer chat={chat} working={working} />}
    </>
  );
}

function Ideas({ onChoose }: { onChoose: (text: string) => void }) {
  return (
    <div className="grid gap-3">
      <p className="text-muted text-pretty">
        Ask about your tasks, calendar and notes, or say what to add or change. Only you can see this chat.
      </p>
      {IDEAS.map((idea) => (
        <button
          key={idea}
          type="button"
          onClick={() => onChoose(idea)}
          className="min-h-target cursor-pointer rounded-control border border-line bg-surface px-3 text-left text-sm hover:bg-soft"
        >
          {idea}
        </button>
      ))}
    </div>
  );
}

function Composer({ chat, working }: { chat: ReturnType<typeof useChat>; working: boolean }) {
  const { draft, setDraft, problem, send } = chat;
  const submit = () => {
    if (!working) void send(draft);
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="border-t border-line px-gutter py-3"
    >
      {problem && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {problem}
        </p>
      )}
      <div className="flex items-end gap-2">
        <textarea
          aria-label="Message to Claude"
          placeholder="Ask or tell Claude"
          rows={1}
          maxLength={4000}
          enterKeyHint="send"
          className="field field-sizing-content max-h-40 resize-none"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // Enter also picks a word in some keyboards, which must not send.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
        />
        <button
          type="submit"
          aria-label="Send"
          disabled={working || !draft.trim()}
          className="grid size-target shrink-0 cursor-pointer place-items-center rounded-pill bg-action text-on-action transition-transform duration-(--motion-quick) hover:opacity-90 motion-safe:active:scale-90 disabled:cursor-default disabled:opacity-50"
        >
          <Icon name="send" className="size-5" />
        </button>
      </div>
    </form>
  );
}
