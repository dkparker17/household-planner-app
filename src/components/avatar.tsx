import type { Member } from "@/server/data";

const COLORS = { teal: "bg-member-teal", coral: "bg-member-coral" };

export const firstName = (member: Member) => member.name.trim().split(/\s+/)[0];

export function Avatar({ member }: { member: Member }) {
  return (
    <span
      aria-hidden="true"
      className={`grid size-6 shrink-0 place-items-center rounded-pill text-xs font-semibold text-on-accent ${COLORS[member.color]}`}
    >
      {member.name.trim().charAt(0).toUpperCase()}
    </span>
  );
}
