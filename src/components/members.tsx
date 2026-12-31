"use client";

import { useDemo } from "@/lib/demo";
import type { Member } from "@/server/data";
import { Avatar, firstName } from "./avatar";
import { YourPhoto } from "./your-photo";

/** Your own picture opens the window that changes it, except in the demo. */
export function Members({ members }: { members: Member[] }) {
  const demo = useDemo();
  return (
    <ul className="flex gap-1.5 lg:flex-col">
      {members.map((member) => (
        <li key={member.id} title={member.isViewer ? undefined : firstName(member)} className="flex">
          {member.isViewer && !demo ? (
            <YourPhoto member={member} />
          ) : (
            <>
              <Avatar member={member} />
              <span className="sr-only">{firstName(member)}{member.isViewer && " (you)"}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
