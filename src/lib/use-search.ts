"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { Match } from "@/server/data";
import { searchWords } from "./search";
import { send, SignedOutError } from "./task-client";

/** Long enough to skip most letters of a word, short enough not to notice. */
const PAUSE = 150;
type Found = { items: Match[]; more: boolean };
const NOTHING: Found = { items: [], more: false };

/** What the household has with these words in it. `searching` until the answer is for exactly this text. */
export function useSearch(text: string) {
  const wanted = searchWords(text)?.join(" ") ?? "";
  const [asked, setAsked] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(wanted), PAUSE);
    return () => clearTimeout(timer);
  }, [wanted]);

  const { data, error, isPlaceholderData, isPending } = useQuery({
    queryKey: ["search", asked],
    queryFn: async (): Promise<Found> => {
      const answer = await send<Found, { ok: false; reason: "invalid" }>("POST", "/search", { text: asked });
      if (answer.ok) return answer;
      if (answer.reason === "signed_out") throw new SignedOutError();
      return NOTHING;
    },
    enabled: asked !== "",
    placeholderData: keepPreviousData, // The list stays while the next one is on its way.
    gcTime: 0, // Someone may have changed something by the next time.
    retry: (failures, problem) => failures < 1 && !(problem instanceof SignedOutError),
  });
  if (!wanted) return { ...NOTHING, error: null, searching: false };
  const searching = asked !== wanted || (!error && (isPending || isPlaceholderData));
  return { ...((!error && data) || NOTHING), error, searching };
}
