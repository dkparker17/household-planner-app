"use client";

import { keepPreviousData, useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue } from "react";
import type { ItemRef, LinkedItem, LinkRefusal } from "@/server/data";
import { useInUse } from "./browser-state";
import { LINKS, SAVING } from "./refresh";
import { send, SignedOutError, type SignedOut } from "./task-client";

const POLL_EVERY = 5000;
const pathOf = ({ type, id }: ItemRef) => `/links/${type}/${id}`;
const linksKey = ({ type, id }: ItemRef) => [...LINKS, type, id];

/** What an item is linked to, kept fresh while it is open. */
export function useLinks(item: ItemRef) {
  const client = useQueryClient();
  const inUse = useInUse(() => {
    void client.refetchQueries({ queryKey: LINKS, type: "active" }, { cancelRefetch: false });
  });
  const saving = useIsMutating({ mutationKey: SAVING }) > 0;
  return useQuery({
    queryKey: linksKey(item),
    queryFn: async () => {
      const answer = await send<{ links: LinkedItem[] }, LinkRefusal>("GET", pathOf(item));
      if (answer.ok) return answer.links;
      if (answer.reason === "signed_out") throw new SignedOutError();
      return []; // The item itself is gone, which the editor already says.
    },
    refetchInterval: inUse && !saving ? POLL_EVERY : false,
    refetchOnWindowFocus: "always",
    retry: (failures, error) => failures < 1 && !(error instanceof SignedOutError),
  });
}

/** Links or unlinks straight away. It isn't part of the form, so it can't clash with someone's edit. */
export function useSetLinked(item: ItemRef) {
  const client = useQueryClient();
  return useMutation({
    mutationKey: SAVING,
    mutationFn: ({ other, linked }: { other: ItemRef; linked: boolean }) =>
      send<{ links: LinkedItem[] }, LinkRefusal>("PUT", pathOf(item), {
        other: { type: other.type, id: other.id },
        linked,
      }),
    onSuccess: async (answer) => {
      await client.cancelQueries({ queryKey: LINKS });
      if (answer.ok) client.setQueryData(linksKey(item), answer.links);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: LINKS }),
  });
}

/** Items to choose from while typing. */
export function useFindToLink(item: ItemRef, text: string) {
  const wanted = useDeferredValue(text.trim());
  return useQuery({
    queryKey: [...linksKey(item), "find", wanted],
    queryFn: async () => {
      const answer = await send<{ items: LinkedItem[] }, LinkRefusal>("POST", `${pathOf(item)}/search`, { text: wanted });
      if (answer.ok) return answer.items;
      if (answer.reason === "signed_out") throw new SignedOutError();
      return [];
    },
    placeholderData: keepPreviousData,
    retry: 1,
  });
}

export const explainLink = (refusal: LinkRefusal | SignedOut) =>
  refusal.reason === "signed_out"
    ? "You’ve been signed out. Sign in again in another tab, then retry."
    : "One of these is no longer available.";
