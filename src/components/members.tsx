import type { Member } from "@/server/data";
import { Avatar, firstName } from "./avatar";

export function Members({ members }: { members: Member[] }) {
  return (
    <ul className="flex gap-1.5 lg:flex-col">
      {members.map((member) => (
        <li key={member.id} title={firstName(member)}>
          <Avatar member={member} />
          <span className="sr-only">
            {firstName(member)}
            {member.isViewer && " (you)"}
          </span>
        </li>
      ))}
    </ul>
  );
}
