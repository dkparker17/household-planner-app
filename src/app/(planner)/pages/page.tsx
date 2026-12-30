import { redirect } from "next/navigation";

/** Dashboards and notes shared this address before each had a tab. This keeps it working. */
export default function PagesPage() {
  redirect("/dashboards");
}
