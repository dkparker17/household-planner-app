"use client";

import { useSyncExternalStore } from "react";
import { useMembers } from "@/components/planner-provider";
import { draftIds, subscribeToDrafts } from "./text-draft";

/** The IDs of notes or dashboards with text on this device that isn't saved. */
export function useUnsaved(type: "note" | "dashboard"): string[] {
  const { viewer } = useMembers();
  return useSyncExternalStore(subscribeToDrafts, () => draftIds(viewer?.id ?? "", type), () => "").split(",");
}
