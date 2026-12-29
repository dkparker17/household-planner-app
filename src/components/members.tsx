import type { Member } from "@/server/data";
import { Avatar, firstName } from "./avatar";

export function Members({ members }: { members: Member[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm lg:flex-col">
      {members.map((member) => (
        <li key={member.id} className="flex items-center gap-2">
          <Avatar member={member} />
          {/* Never clipped: a phone can draw text slightly wider than it measured, which cut off the last bracket. */}
          <span className="whitespace-nowrap">
            {firstName(member)}
            {member.isViewer && <span className="text-muted"> (you)</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
