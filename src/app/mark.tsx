import { ImageResponse } from "next/og";

// Images can't read theme variables, so these repeat canvas, surface and ink from globals.css.
export const CANVAS = "#f3e9dc";
export const INK = "#241d16";

/** `full` fills the whole square, for devices that cut out their own shape. */
export function Mark({ size, full = false }: { size: number; full?: boolean }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: full ? 0 : size * 0.24,
        background: INK,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 24 24" fill="none">
        <path d="M5 12.5 10 17.5 19 7" stroke="#fffcf7" strokeWidth={2.75} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export const markImage = (size: { width: number; height: number }, { full = false } = {}) =>
  new ImageResponse(<Mark size={size.width} full={full} />, size);
