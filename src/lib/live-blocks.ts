import type { Block } from "./page";

// Blocks that show the household's own items in a dashboard's text. They hold only filters, never
// what they show, so a shared page can't say that a hidden item exists. "Here" is the dashboard
// the text belongs to, and is saved as that word instead of as an ID.

const FROM = { default: "here", values: ["here", "inside", "everywhere"] } as const;
/** An ID, or empty for any. */
const ANY = { default: "" } as const;

/** Every setting of every block. The editor, the server's check and the types all follow this list. */
export const LIVE = {
  taskList: {
    from: FROM,
    tag: ANY,
    person: ANY,
    dates: { default: "any", values: ["any", "today", "week", "month"] },
    byDay: { default: false as boolean },
  },
  calendar: { from: FROM, tag: ANY, person: ANY, view: { default: "month", values: ["month", "week"] } },
  linkedItems: { kind: { default: "any", values: ["any", "task", "event", "note", "dashboard"] } },
  subDashboards: {},
} as const;

type Value<Setting> = Setting extends { values: readonly (infer One)[] }
  ? One
  : Setting extends { default: boolean }
    ? boolean
    : string;
export type LiveType = keyof typeof LIVE;
export type Settings<Type extends LiveType> = { -readonly [Name in keyof (typeof LIVE)[Type]]: Value<(typeof LIVE)[Type][Name]> };
export type LiveKind = { [Type in LiveType]: { type: Type; props: Settings<Type>; content?: undefined } }[LiveType];
export type LiveBlock = Extract<Block, { type: LiveType }>;

export const LIVE_NAMES: Record<LiveType, string> = {
  taskList: "Tasks",
  calendar: "Calendar",
  linkedItems: "Linked items",
  subDashboards: "Dashboards inside",
};

export const isLive = <Any extends { type: string }>(block: Any): block is Any & { type: LiveType } =>
  Object.hasOwn(LIVE, block.type);

/** Tags and people. */
export const isId = (value: string) => /^[\w-]{1,64}$/.test(value);

/** Its settings with anything unknown put back to the default, because pasted text can hold anything. */
export function settingsOf(type: LiveType, given: Record<string, unknown>): LiveKind["props"] {
  const kept = Object.entries(LIVE[type]).map(([name, setting]: [string, { default: unknown; values?: readonly unknown[] }]) => {
    const value = given[name];
    const known = setting.values
      ? setting.values.includes(value)
      : typeof value === typeof setting.default && (typeof value !== "string" || value === "" || isId(value));
    return [name, known ? value : setting.default];
  });
  return Object.fromEntries(kept) as LiveKind["props"];
}

/** Every live block on a page, also those indented under another block. */
export const liveIn = (page: Block[]): LiveBlock[] =>
  page.flatMap((block) => [...(isLive(block) ? [block as LiveBlock] : []), ...liveIn(block.children)]);

/** Leaves out nothing of this dashboard, so whatever is added to it shows up. */
export function showsAll({ type, props }: LiveKind): boolean {
  if (type !== "taskList" && type !== "calendar") return true;
  return props.from !== "everywhere" && !props.tag && !props.person && (type === "calendar" || props.dates === "any");
}
