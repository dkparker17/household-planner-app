import type { Metadata } from "next";
import { Notes } from "@/components/notes";
import { Screen } from "@/components/screen";
import { getNotes } from "@/server/data";

export const metadata: Metadata = { title: "Notes" };

export default async function NotesPage() {
  const notes = await getNotes(); // Checks who is asking, like every function in @/server/data.
  return (
    <Screen title="Notes">
      <Notes initialNotes={notes} />
    </Screen>
  );
}
