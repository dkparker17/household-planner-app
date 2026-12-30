import { describe, expect, it } from "vitest";
import { MAX_ZOOM, moveCrop, wholeCrop, zoomCrop, zoomOf } from "@/lib/crop";

const wide = { width: 1000, height: 400 };

describe("cropping", () => {
  it("starts with the largest square in the middle", () => {
    expect(wholeCrop(wide)).toEqual({ x: 300, y: 0, size: 400 });
    expect(wholeCrop({ width: 400, height: 1000 })).toEqual({ x: 0, y: 300, size: 400 });
  });

  it("moves, but never past an edge", () => {
    const start = wholeCrop(wide);
    expect(moveCrop(start, 50, 50, wide)).toEqual({ x: 350, y: 0, size: 400 });
    expect(moveCrop(start, 9999, 0, wide).x).toBe(600);
    expect(moveCrop(start, -9999, 0, wide).x).toBe(0);
  });

  it("zooms around the middle", () => {
    const close = zoomCrop(wholeCrop(wide), 2, wide);
    expect(close).toEqual({ x: 400, y: 100, size: 200 });
    expect(zoomOf(close, wide)).toBe(2);
  });

  it("stays inside the picture when zooming out at a corner", () => {
    const corner = moveCrop(zoomCrop(wholeCrop(wide), 4, wide), 9999, 9999, wide);
    expect(corner).toEqual({ x: 900, y: 300, size: 100 });
    expect(zoomCrop(corner, 1, wide)).toEqual({ x: 600, y: 0, size: 400 });
  });

  it("keeps the zoom within its limits", () => {
    expect(zoomOf(zoomCrop(wholeCrop(wide), 0.1, wide), wide)).toBe(1);
    expect(zoomOf(zoomCrop(wholeCrop(wide), 99, wide), wide)).toBe(MAX_ZOOM);
  });
});
