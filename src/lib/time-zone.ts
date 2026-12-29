export function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 60) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
