import type { Metadata } from "next";
import { NotePage } from "@/components/note-page";
import { requireViewer } from "@/server/data";

export const metadata: Metadata = { title: "Note" };

export default async function OneNotePage({ params }: PageProps<"/notes/[id]">) {
  await requireViewer(); // Layouts don't re-run on navigation, so each page checks too.
  const { id } = await params;
  return <NotePage key={id} id={id} />;
}
