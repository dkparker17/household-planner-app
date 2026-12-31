import "server-only";
import { createHmac } from "node:crypto";
import { isIPv6 } from "node:net";

/** The first half of an IPv6 address. One home or phone has all the addresses that share it. */
function network(address: string): string {
  if (!isIPv6(address) || address.includes(".")) return address;
  const [start, end] = address.toLowerCase().split("::");
  const groups = start.split(":").filter(Boolean);
  if (end !== undefined) {
    const last = end.split(":").filter(Boolean);
    while (groups.length + last.length < 8) groups.push("0");
    groups.push(...last);
  }
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

/**
 * Tells visitors apart by their network address without keeping it: without the app's secret, the
 * result can't be turned back into one. Vercel sets this header itself, so a visitor can't choose it.
 */
export function visitorKey(headers: Headers, secret: string): string {
  return createHmac("sha256", secret).update(`demo visitor ${network(headers.get("x-real-ip") ?? "unknown")}`).digest("hex").slice(0, 32);
}
