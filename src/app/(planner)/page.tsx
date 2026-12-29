import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { Today } from "@/components/today";
import { getEventsAroundNow, getTasks } from "@/server/data";

export const metadata: Metadata = { title: "Today" };

export default async function TodayPage() {
  // Both check who is asking, like every function in @/server/data.
  const [tasks, events] = await Promise.all([getTasks(), getEventsAroundNow()]);
  return (
    <Screen title="Today">
      <Today initialTasks={tasks} initialEvents={events} />
    </Screen>
  );
}
