/** The icons a dashboard can have. A fixed list, so both people see the same thing on every device. */
export const DASHBOARD_ICONS = [
  "board",
  "book",
  "briefcase",
  "car",
  "dumbbell",
  "flag",
  "heart",
  "home",
  "money",
  "music",
  "paw",
  "plane",
  "plant",
  "star",
  "tools",
  "utensils",
] as const;
export type DashboardIcon = (typeof DASHBOARD_ICONS)[number];
