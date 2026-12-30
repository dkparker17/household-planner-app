import type { ExportedFile, ItemRef } from "@/server/data";
import { isInstalledOnIPhone } from "./install";
import { send } from "./task-client";

/** Fetched first instead of being a plain link, so that a refusal is explained and not saved as a file. */
export const exportItem = ({ type, id, date }: ItemRef & { date?: string | null }) =>
  send<{ file: ExportedFile }, { ok: false; reason: "invalid" | "not_found" }>("GET", `/export/${type}/${id}${date ? `?date=${date}` : ""}`);

/** Hands a file to the browser, which saves it or asks where to put it. */
export async function saveFile({ name, text }: ExportedFile) {
  // Downloading can leave an app installed on an iPhone stuck, with no way back. Its share sheet can save to Files.
  if (isInstalledOnIPhone()) {
    const files = [new File([text], name, { type: "text/markdown" })];
    if (navigator.canShare?.({ files })) {
      try {
        return await navigator.share({ files });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return; // Closed without choosing.
      }
    }
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000); // Safari reads it a little later.
}
