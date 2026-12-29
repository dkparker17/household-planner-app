import { ImageResponse } from "next/og";

// Images can't read theme variables, so these repeat canvas, accent and ink from globals.css.
export const CANVAS = "#f3f6f5";
export const ACCENT = "#17594c";
export const INK = "#172220";

export function Mark({ size }: { size: number }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.24,
        background: ACCENT,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 24 24" fill="none">
        <path d="M5 12.5 10 17.5 19 7" stroke="#ffffff" strokeWidth={2.75} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export const markImage = (size: { width: number; height: number }) =>
  new ImageResponse(<Mark size={size.width} />, size);
