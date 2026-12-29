import type { Member } from "@/server/data";

const COLORS = { teal: "bg-member-teal", coral: "bg-member-coral" };

export function Members({ members }: { members: Member[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm lg:flex-col">
      {members.map((member) => (
        <li key={member.id} className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`grid size-6 shrink-0 place-items-center rounded-pill text-xs font-semibold text-on-accent ${COLORS[member.color]}`}
          >
            {member.name.trim().charAt(0).toUpperCase()}
          </span>
          <span className="truncate">
            {member.name.trim().split(/\s+/)[0]}
            {member.isViewer && <span className="text-muted"> (you)</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
