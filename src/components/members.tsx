import type { Member } from "@/server/data";
import { Avatar, firstName } from "./avatar";
import { YourPhoto } from "./your-photo";

/** Your own picture opens the window that changes it. */
export function Members({ members }: { members: Member[] }) {
  return (
    <ul className="flex gap-1.5 lg:flex-col">
      {members.map((member) => (
        <li key={member.id} title={member.isViewer ? undefined : firstName(member)} className="flex">
          {member.isViewer ? (
            <YourPhoto member={member} />
          ) : (
            <>
              <Avatar member={member} />
              <span className="sr-only">{firstName(member)}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
