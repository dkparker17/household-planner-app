/** For the hour on this device. Someone still up at three is having a late evening. */
export function greeting(hour: number): string {
  if (hour < 4 || hour >= 18) return "Good evening";
  return hour < 12 ? "Good morning" : "Good afternoon";
}

const WORDS = ["Nothing", "One thing", "Two things", "Three things", "Four things", "Five things"];

/** How much is still due today, in words while it is only a few. */
export const thingsLeft = (count: number) => `${WORDS[count] ?? `${count} things`} left today.`;
