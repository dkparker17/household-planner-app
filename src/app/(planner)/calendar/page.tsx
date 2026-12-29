import type { Metadata } from "next";
import { Calendar } from "@/components/calendar";
import { Screen } from "@/components/screen";
import { getTasks } from "@/server/data";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage() {
  const tasks = await getTasks(); // Checks who is asking, like every function in @/server/data.
  return (
    <Screen title="Calendar">
      <Calendar initialTasks={tasks} />
    </Screen>
  );
}
