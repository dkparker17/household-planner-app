import type { QueryClient } from "@tanstack/react-query";

export const TASKS = ["tasks"];
/** One entry for each range of days. */
export const CALENDAR = ["calendar"];
/** Every save carries this, so regular checks pause until it is done. */
export const SAVING = ["saving"];

/** Tasks show in both places, and so do tags. */
export function refreshItems(client: QueryClient) {
  void client.invalidateQueries({ queryKey: TASKS });
  void client.invalidateQueries({ queryKey: CALENDAR });
}

/** Settings every save shares. The last one to finish fetches the true lists. */
export const saveOptions = (client: QueryClient) => ({
  mutationKey: SAVING,
  onSettled: () => {
    if (client.isMutating({ mutationKey: SAVING }) === 1) refreshItems(client);
  },
});
