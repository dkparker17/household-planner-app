/** The colors a tag can have. Each one is a theme variable in globals.css. Never teal, which only means shared. */
export const TAG_COLORS = ["green", "amber", "coral", "pink", "violet", "blue", "brown", "gray"] as const;
export type TagColor = (typeof TAG_COLORS)[number];
