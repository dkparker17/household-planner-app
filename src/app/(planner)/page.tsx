import type { Metadata } from "next";
import { Screen } from "@/components/screen";
import { Today } from "@/components/today";
import { getTasks } from "@/server/data";

export const metadata: Metadata = { title: "Today" };

export default async function TodayPage() {
  const tasks = await getTasks(); // Checks who is asking, like every function in @/server/data.
  return (
    <Screen title="Today">
      <Today initialTasks={tasks} />
    </Screen>
  );
}
