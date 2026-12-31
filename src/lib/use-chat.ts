"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { ChatEvent, Exchange } from "@/server/data";
import { useInUse } from "./browser-state";
import { chatClient } from "./chat-client";
import { explainRefusal } from "./chat-words";
import { useDemo } from "./demo";
import { refreshAll, SAVING } from "./refresh";
import { NO_CONNECTION, SignedOutError } from "./task-client";

const CHAT = ["chat"];
const ACTIVITY = ["activity"];

type History = { available: boolean; exchanges: Exchange[] };
type Live = { id: string; text: string; sentAt: string; reply: string };

const stopWhenSignedOut = (failures: number, error: Error) => failures < 1 && !(error instanceof SignedOutError);

/** The conversation, including the answer being written right now. */
export function useChat() {
  const client = useQueryClient();
  const demo = useDemo();
  const [draft, setDraft] = useState("");
  const [live, setLive] = useState<Live | null>(null);
  const [problem, setProblem] = useState("");
  /** A message that may or may not have arrived. Sending it again keeps its ID, so it can't run twice. */
  const [unsent, setUnsent] = useState<Pick<Live, "id" | "text"> | null>(null);

  const history = useQuery({
    queryKey: CHAT,
    enabled: !demo,
    queryFn: async (): Promise<History> => {
      const answer = await chatClient.list();
      if (!answer.ok) throw new SignedOutError();
      return answer;
    },
    refetchOnWindowFocus: "always",
    // After a reload or a lost connection, waits for the answer the server is still working on.
    refetchInterval: (query) =>
      !live && query.state.data?.exchanges.some((exchange) => exchange.status === "working") ? 2000 : false,
    retry: stopWhenSignedOut,
  });

  const saved = history.data?.exchanges ?? [];
  const exchanges = live ? [...saved.filter((e) => e.id !== live.id), inProgress(live, saved)] : saved;

  function refresh() {
    refreshAll(client);
    void client.invalidateQueries({ queryKey: ACTIVITY });
    return client.invalidateQueries({ queryKey: CHAT });
  }

  async function send(text: string) {
    const message = text.trim();
    if (!message || live) return;
    const id = unsent?.text === message ? unsent.id : crypto.randomUUID();
    setProblem("");
    setUnsent(null);
    setDraft((typed) => (typed.trim() === message ? "" : typed)); // The message may come from elsewhere.
    setLive({ id, text: message, sentAt: new Date().toISOString(), reply: "" });

    const hear = (event: ChatEvent) => {
      if (event.type === "text") setLive((now) => now && { ...now, reply: now.reply + event.text });
      if (event.type === "changed") void refresh();
    };
    let failure = "";
    try {
      const refusal = await chatClient.send(id, message, hear);
      if (refusal && refusal.reason !== "already_sent") failure = explainRefusal(refusal);
    } catch {
      failure = NO_CONNECTION;
    }
    // The saved version replaces what was streamed.
    await client.cancelQueries({ queryKey: CHAT });
    await refresh();
    const arrived = client.getQueryData<History>(CHAT)?.exchanges.some((exchange) => exchange.id === id);
    if (failure && !arrived) {
      setProblem(failure);
      setUnsent({ id, text: message });
      setDraft((typed) => (typed.trim() ? `${message}\n\n${typed}` : message)); // Loses neither.
    }
    setLive(null);
  }

  return { history, exchanges, draft, setDraft, problem, sending: live !== null, send };
}

/** What the server has saved so far, with the words that have arrived since. */
function inProgress(live: Live, saved: Exchange[]): Exchange {
  const sofar = saved.find((exchange) => exchange.id === live.id);
  return {
    id: live.id,
    text: live.text,
    sentAt: live.sentAt,
    status: "working",
    problem: null,
    reply: live.reply || null,
    changes: sofar?.changes ?? [],
    confirmation: sofar?.confirmation ?? null,
  };
}

function useRefreshAll() {
  const client = useQueryClient();
  return {
    mutationKey: SAVING, // Pauses the regular checks while this saves.
    onSettled: async () => {
      refreshAll(client);
      void client.invalidateQueries({ queryKey: ACTIVITY });
      await client.invalidateQueries({ queryKey: CHAT });
    },
  };
}

export function useDecide(id: string) {
  return useMutation({
    ...useRefreshAll(),
    mutationFn: (approve: boolean) => chatClient.decide(id, approve),
  });
}

export function useUndoMessage(id: string) {
  return useMutation({ ...useRefreshAll(), mutationFn: () => chatClient.undo(id) });
}

/** Recent changes by either person, kept fresh while the list is open. */
export function useActivity() {
  const client = useQueryClient();
  const inUse = useInUse(() => void client.refetchQueries({ queryKey: ACTIVITY }, { cancelRefetch: false }));
  return useQuery({
    queryKey: ACTIVITY,
    queryFn: async () => {
      const answer = await chatClient.activity();
      if (!answer.ok) throw new SignedOutError();
      return answer.activity;
    },
    refetchInterval: inUse ? 5000 : false,
    refetchOnWindowFocus: "always",
    retry: stopWhenSignedOut,
  });
}
