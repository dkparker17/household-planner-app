import type { Metadata } from "next";
import { Today } from "@/components/today";
import { getDashboards, getEventsAroundNow, getTasks } from "@/server/data";

export const metadata: Metadata = { title: "Today" };

export default async function TodayPage() {
  // All of them check who is asking, like every function in @/server/data.
  const [tasks, events, dashboards] = await Promise.all([getTasks(), getEventsAroundNow(), getDashboards()]);
  return <Today initialTasks={tasks} initialEvents={events} initialDashboards={dashboards} />;
}
