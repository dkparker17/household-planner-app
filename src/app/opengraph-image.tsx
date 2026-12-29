import { ImageResponse } from "next/og";
import { CANVAS, INK, Mark } from "./mark";

export const alt = "Household Planner";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The picture shown when someone shares the link. It never includes anything from the planner. */
export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          gap: 40,
          padding: 96,
          background: CANVAS,
          color: INK,
        }}
      >
        <Mark size={144} />
        <div style={{ fontSize: 88, letterSpacing: -2 }}>Household Planner</div>
        <div style={{ fontSize: 40 }}>To-dos, calendar and notes for the two of you.</div>
      </div>
    ),
    size,
  );
}
