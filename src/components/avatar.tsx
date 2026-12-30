import { photoAddress } from "@/lib/photo";
import type { Assignee, Member } from "@/server/data";

const COLORS = { blue: "bg-member-blue", gold: "bg-member-gold" };

export const firstName = (member: Member) => member.name.trim().split(/\s+/)[0];

/** Who a task is for, in the viewer's words. */
export function assigneeName(to: Assignee, members: Member[]): string {
  if (to === "both") return "Both of us";
  const member = members.find((m) => m.id === to);
  return !member ? "Nobody" : member.isViewer ? "Me" : firstName(member);
}

const SIZES = { small: "size-5 text-xs", normal: "size-6 text-xs", large: "size-24 text-3xl" };

/** Their photo in a thin ring of their color, or their initial. Whoever uses it also says the name. */
export function Avatar({ member, size = "normal" }: { member: Member; size?: keyof typeof SIZES }) {
  return (
    <span
      aria-hidden="true"
      className={`relative grid ${SIZES[size]} shrink-0 place-items-center rounded-pill font-semibold text-on-member ${COLORS[member.color]}`}
    >
      {member.name.trim().charAt(0).toUpperCase()}
      {member.photo && (
        // A background, because one that can't be loaded shows nothing, and the initial stays.
        <span
          className={`absolute ${size === "large" ? "inset-1" : "inset-[1.5px]"} rounded-pill bg-cover`}
          style={{ backgroundImage: `url(${photoAddress(member.photo)})` }}
        />
      )}
    </span>
  );
}
