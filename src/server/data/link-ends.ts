import "server-only";
import { and, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { dashboards, events, links, notes, tasks } from "../db/schema";
import { accessibleTo } from "./access";
import type { Viewer } from "./viewer";

/** The items at the two ends of a link. Of the four tables for an end, only one has a row. */
export const ends = {
  aTask: alias(tasks, "a_task"),
  aEvent: alias(events, "a_event"),
  bTask: alias(tasks, "b_task"),
  bEvent: alias(events, "b_event"),
  aNote: alias(notes, "a_note"),
  bNote: alias(notes, "b_note"),
  aDashboard: alias(dashboards, "a_dashboard"),
  bDashboard: alias(dashboards, "b_dashboard"),
};
const { aTask, aEvent, aNote, aDashboard, bTask, bEvent, bNote, bDashboard } = ends;

export const joinEnd = {
  aTask: eq(aTask.id, links.aTaskId),
  aEvent: eq(aEvent.id, links.aEventId),
  bTask: eq(bTask.id, links.bTaskId),
  bEvent: eq(bEvent.id, links.bEventId),
  aNote: eq(aNote.id, links.aNoteId),
  bNote: eq(bNote.id, links.bNoteId),
  aDashboard: eq(aDashboard.id, links.aDashboardId),
  bDashboard: eq(bDashboard.id, links.bDashboardId),
};

/** The permission rule for links: a link is only there for someone who may see both ends. */
export const bothEndsAccessibleTo = (viewer: Viewer) =>
  and(
    or(accessibleTo(viewer, aTask), accessibleTo(viewer, aEvent), accessibleTo(viewer, aNote), accessibleTo(viewer, aDashboard)),
    or(accessibleTo(viewer, bTask), accessibleTo(viewer, bEvent), accessibleTo(viewer, bNote), accessibleTo(viewer, bDashboard)),
  );

export const bothTitles = sql<string>`coalesce(${aTask.title}, ${aEvent.title}, ${aNote.title}, ${aDashboard.title}) || ' and ' || coalesce(${bTask.title}, ${bEvent.title}, ${bNote.title}, ${bDashboard.title})`;
