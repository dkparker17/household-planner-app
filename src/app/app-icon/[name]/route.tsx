import { markImage } from "@/app/mark";

const ICONS = new Map([
  ["192", () => markImage({ width: 192, height: 192 })],
  ["512", () => markImage({ width: 512, height: 512 })],
  ["full", () => markImage({ width: 512, height: 512 }, { full: true })],
]);

// Drawn once, during the build. Any other name is not found.
export const dynamic = "force-static";
export const dynamicParams = false;
export const generateStaticParams = () => [...ICONS.keys()].map((name) => ({ name }));

/** The icons of the installed app, listed in the manifest. */
export async function GET(_: Request, { params }: RouteContext<"/app-icon/[name]">) {
  return ICONS.get((await params).name)!();
}
