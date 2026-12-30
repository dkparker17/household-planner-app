import type { Metadata } from "next";
import { Dashboards } from "@/components/dashboards";
import { Screen } from "@/components/screen";
import { getDashboards } from "@/server/data";

export const metadata: Metadata = { title: "Dashboards" };

export default async function DashboardsPage() {
  return (
    <Screen title="Dashboards">
      <Dashboards initialDashboards={await getDashboards()} />
    </Screen>
  );
}
