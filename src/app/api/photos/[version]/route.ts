import { photoApi } from "@/server/data";
import { respond } from "../../respond";

export async function GET(request: Request, { params }: RouteContext<"/api/photos/[version]">) {
  const { version } = await params;
  const photo = await photoApi.get(version);
  if (!photo.ok) return respond(Promise.resolve(photo));

  const headers = {
    // The browser may keep it, but asks every time, so it stops showing once you sign out.
    "Cache-Control": "private, no-cache",
    ETag: `"${version}"`,
    "Content-Type": "image/webp",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (request.headers.get("if-none-match")?.includes(version)) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(photo.webp), { headers });
}
