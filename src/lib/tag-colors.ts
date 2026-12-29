/** The colors a tag can have. Each one is a theme variable in globals.css. */
export const TAG_COLORS = ["teal", "green", "amber", "coral", "pink", "violet", "blue", "gray"] as const;
export type TagColor = (typeof TAG_COLORS)[number];
