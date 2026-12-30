import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { events, links, tasks } from "../db/schema";
import { accessibleTo } from "./access";
import type { Viewer } from "./viewer";

/** The items at the two ends of a link. In each pair of tables, only one has a row. */
export const ends = {
  aTask: alias(tasks, "a_task"),
  aEvent: alias(events, "a_event"),
  bTask: alias(tasks, "b_task"),
  bEvent: alias(events, "b_event"),
};
const { aTask, aEvent, bTask, bEvent } = ends;

export const joinEnd = {
  aTask: eq(aTask.id, links.aTaskId),
  aEvent: eq(aEvent.id, links.aEventId),
  bTask: eq(bTask.id, links.bTaskId),
  bEvent: eq(bEvent.id, links.bEventId),
};

/** The permission rule for links: a link is only there for someone who may see both ends. */
export const bothEndsAccessibleTo = (viewer: Viewer) =>
  and(
    or(accessibleTo(viewer, aTask), accessibleTo(viewer, aEvent)),
    or(accessibleTo(viewer, bTask), accessibleTo(viewer, bEvent)),
  );

export const bothTitles = sql<string>`coalesce(${aTask.title}, ${aEvent.title}) || ' and ' || coalesce(${bTask.title}, ${bEvent.title})`;
