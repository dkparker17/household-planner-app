"use client";

import { useState } from "react";
import { demoClient } from "@/lib/demo";
import { forgetDrafts } from "@/lib/text-draft";
import { firstName } from "./avatar";
import { useMembers } from "./planner-provider";
import { Switch } from "./switch";

/** Above every page of the demo: who you are now, and a switch to the other person. */
export function DemoBar() {
  const { members, viewer } = useMembers();
  const [to, setTo] = useState<string>();
  const [problem, setProblem] = useState<string>();
  if (!viewer) return null;

  async function change(id: string) {
    if (to || id === viewer!.id) return;
    setTo(id);
    setProblem(undefined);
    const failed = await demoClient.switchPerson();
    if (failed) {
      setTo(undefined);
      return setProblem(failed);
    }
    forgetDrafts();
    // A whole new page, so nothing the first person saw stays in memory. An open item may be private, so its list opens instead.
    window.location.assign(window.location.pathname.replace(/^(\/(?:notes|dashboards))\/.*/, "$1"));
  }

  return (
    <section aria-label="Demo" className="panel mx-auto mb-section flex max-w-2xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 lg:mb-3">
      <div className="min-w-0 text-sm">
        <p className="font-semibold">You’re {firstName(viewer)} in this demo</p>
        <p className="text-muted text-pretty">It’s deleted after a day. Please don’t enter anything real.</p>
      </div>
      <Switch label="Look as" options={Object.fromEntries(members.map((member) => [member.id, firstName(member)]))} value={to ?? viewer.id} onChange={change} />
      {problem && (
        <p role="alert" className="w-full text-sm text-danger">
          {problem}
        </p>
      )}
    </section>
  );
}
