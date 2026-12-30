import { redirect } from "next/navigation";

/** Notes share a tab with dashboards now. This keeps the old address working. */
export default function NotesPage() {
  redirect("/pages");
}
