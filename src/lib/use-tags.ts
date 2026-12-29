"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useInitialTags } from "@/components/planner-provider";
import type { NewTag, Tag } from "@/server/data";
import { refreshItems } from "./refresh";
import { SignedOutError, taskClient } from "./task-client";

export const TAGS = ["tags"];

/** The household's tags. On Today, the task list's regular check refreshes these as well. */
export function useTags(): Tag[] {
  return useQuery({
    queryKey: TAGS,
    queryFn: async () => {
      const answer = await taskClient.listTags();
      if (answer.ok) return answer.tags;
      throw new SignedOutError();
    },
    initialData: useInitialTags(),
    staleTime: 5000,
  }).data;
}

/** Puts chosen tags into words, such as "Health, Home". */
export function useTagNames() {
  const tags = useTags();
  return (tagIds: string[]) =>
    tags.filter((tag) => tagIds.includes(tag.id)).map((tag) => tag.name).join(", ") || "No tags";
}

export type TagChange =
  | { kind: "create"; values: NewTag }
  | { kind: "update"; id: string; values: Partial<NewTag> }
  | { kind: "delete"; id: string };

export function useChangeTag() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: TagChange) => {
      if (change.kind === "create") return taskClient.createTag(change.values);
      if (change.kind === "update") return taskClient.updateTag(change.id, change.values);
      return taskClient.removeTag(change.id);
    },
    onSuccess: (answer, { kind }) => {
      if (!answer.ok) return;
      const { tag } = answer;
      client.setQueryData<Tag[]>(TAGS, (tags = []) => {
        const others = tags.filter((t) => t.id !== tag.id);
        if (kind === "delete") return others;
        return [...others, tag].sort((a, b) => a.name.localeCompare(b.name));
      });
    },
    // Items too, because deleting a tag takes it off them.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: TAGS });
      refreshItems(client);
    },
  });
}
