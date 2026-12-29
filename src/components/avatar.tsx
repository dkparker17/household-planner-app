import type { Assignee, Member } from "@/server/data";

const COLORS = { teal: "bg-member-teal", coral: "bg-member-coral" };

export const firstName = (member: Member) => member.name.trim().split(/\s+/)[0];

/** Who a task is for, in the viewer's words. */
export function assigneeName(to: Assignee, members: Member[]): string {
  if (to === "both") return "Both of us";
  const member = members.find((m) => m.id === to);
  return !member ? "Nobody" : member.isViewer ? "Me" : firstName(member);
}

export function Avatar({ member, small }: { member: Member; small?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`grid ${small ? "size-5" : "size-6"} shrink-0 place-items-center rounded-pill text-xs font-semibold text-on-accent ${COLORS[member.color]}`}
    >
      {member.name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
