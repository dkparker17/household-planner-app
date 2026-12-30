import type { QueryClient } from "@tanstack/react-query";
import { letGo } from "./going";

export const TASKS = ["tasks"];
/** One entry for each range of days. */
export const CALENDAR = ["calendar"];
export const NOTES = ["notes"];
export const DASHBOARDS = ["dashboards"];
/** One entry for what each open dashboard holds. */
export const CONTENTS = ["contents"];
/** One entry for the note that is open, if any. */
export const OPEN_NOTE = ["note"];
/** The same for dashboards. */
export const OPEN_DASHBOARD = ["dashboard"];
/** One entry for each item whose links are on screen. */
export const LINKS = ["links"];
/** Every save carries this, so regular checks pause until it is done. */
export const SAVING = ["saving"];

/** Tasks show in several places, and so do tags. */
export function refreshItems(client: QueryClient) {
  void client.invalidateQueries({ queryKey: TASKS });
  void client.invalidateQueries({ queryKey: CALENDAR });
  void client.invalidateQueries({ queryKey: NOTES });
  void client.invalidateQueries({ queryKey: DASHBOARDS });
  void client.invalidateQueries({ queryKey: CONTENTS });
  void client.invalidateQueries({ queryKey: LINKS });
}

/** After the chat may have changed anything, also a note or dashboard that is open. Its page keeps what is typed. */
export function refreshAll(client: QueryClient) {
  refreshItems(client);
  void client.invalidateQueries({ queryKey: OPEN_NOTE });
  void client.invalidateQueries({ queryKey: OPEN_DASHBOARD });
}

/** Settings every save shares. The last one to finish fetches the true lists. */
export const saveOptions = (client: QueryClient) => ({
  mutationKey: SAVING,
  onSettled: () => {
    if (client.isMutating({ mutationKey: SAVING }) === 1) refreshItems(client);
  },
});

/** Settings every delete shares. Fetching the lists straight away would cut the row off while it folds. */
export const deleteOptions = (client: QueryClient) => ({
  mutationKey: SAVING,
  onSettled: (answer?: { ok: boolean }) => {
    if (!answer?.ok) saveOptions(client).onSettled();
  },
});

/** Deleted: its row folds away, then it leaves the lists, and the true ones are fetched. */
export const leaveLists = (client: QueryClient, item: Parameters<typeof letGo>[0], remove: () => void, wait?: number) =>
  letGo(
    item,
    () => {
      remove();
      // Otherwise the save that is still going does it.
      if (client.isMutating({ mutationKey: SAVING }) === 0) refreshItems(client);
    },
    wait,
  );

/** For what has its own page: the list has to come back first. */
export const PAGE_WAIT = 3000;
