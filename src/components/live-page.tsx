"use client";

import { createContext, use } from "react";
import type { DashboardSummary, ItemRef } from "@/server/data";
import type { OpenItem } from "./opened-item";
import type { Kind } from "./quick-add";

/**
 * What live blocks need from the dashboard they are on. Editors and the add form open outside its
 * form, so the dashboard opens them. Anywhere else there is none, and live blocks say so.
 */
export type LivePage = {
  id: string;
  today: string;
  onOpen: (item: OpenItem, from: Element | null) => void;
  onAdd: (kind: Kind, from: Element, day?: string) => void;
  onVisit: (dashboard: DashboardSummary) => void;
  /** A linked item of any type. */
  onFollow: (item: ItemRef) => void;
};

const LivePageContext = createContext<LivePage | null>(null);
export const LivePageProvider = LivePageContext.Provider;
export const useLivePage = () => use(LivePageContext);
