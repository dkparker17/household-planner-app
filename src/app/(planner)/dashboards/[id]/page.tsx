import type { Metadata } from "next";
import { DashboardPage } from "@/components/dashboard-page";
import { requireViewer } from "@/server/data";

export const metadata: Metadata = { title: "Dashboard" };

export default async function OneDashboardPage({ params }: PageProps<"/dashboards/[id]">) {
  await requireViewer(); // Layouts don't re-run on navigation, so each page checks too.
  const { id } = await params;
  return <DashboardPage key={id} id={id} />;
}
