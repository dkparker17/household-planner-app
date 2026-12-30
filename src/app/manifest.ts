import type { MetadataRoute } from "next";
import { CANVAS } from "./mark";

/** What a phone or computer needs to install the planner. Browsers read it without signing in, so it holds nothing private. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Household Planner",
    short_name: "Planner",
    description: "A calm planner for a two-person household.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: CANVAS,
    theme_color: CANVAS,
    icons: [
      { src: "/app-icon/192", sizes: "192x192", type: "image/png" },
      { src: "/app-icon/512", sizes: "512x512", type: "image/png" },
      { src: "/app-icon/full", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
