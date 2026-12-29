import type { Member } from "@/server/data";
import { Avatar, firstName } from "./avatar";

export function Members({ members }: { members: Member[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm lg:flex-col">
      {members.map((member) => (
        <li key={member.id} className="flex min-w-0 items-center gap-2">
          <Avatar member={member} />
          <span className="truncate">
            {firstName(member)}
            {member.isViewer && <span className="text-muted"> (you)</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
