import type { Tag } from "@/server/data";
import type { TagColor } from "@/lib/tag-colors";

// Written out in full, because Tailwind only includes class names it can find in the code.
export const TAG_BACKGROUNDS: Record<TagColor, string> = {
  green: "bg-tag-green",
  amber: "bg-tag-amber",
  coral: "bg-tag-coral",
  pink: "bg-tag-pink",
  violet: "bg-tag-violet",
  blue: "bg-tag-blue",
  brown: "bg-tag-brown",
  gray: "bg-tag-gray",
};

/** The name stays in the normal text color, so it is readable whatever color is chosen. */
export function TagLabel({ tag }: { tag: Tag }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-pill ${TAG_BACKGROUNDS[tag.color]}`} />
      <span className="truncate">{tag.name}</span>
    </span>
  );
}

type ToggleProps = { tag: Tag; pressed: boolean; onToggle: () => void };

export function TagToggle({ tag, pressed, onToggle }: ToggleProps) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className="flex min-h-9 max-w-full cursor-pointer items-center rounded-pill border border-line bg-surface px-3 text-sm hover:bg-accent-soft aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-semibold transition-colors duration-(--motion-base)"
    >
      <TagLabel tag={tag} />
    </button>
  );
}

/** Adds or removes one ID from a list. */
export const toggled = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
