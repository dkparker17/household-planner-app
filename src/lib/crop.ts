/** The square of a picture that will be kept, in the picture's own pixels. */
export type Crop = { x: number; y: number; size: number };
export type Picture = { width: number; height: number };

export const MAX_ZOOM = 4;

const between = (low: number, value: number, high: number) => Math.min(Math.max(value, low), high);

/** The largest square, in the middle. */
export function wholeCrop({ width, height }: Picture): Crop {
  const size = Math.min(width, height);
  return { x: (width - size) / 2, y: (height - size) / 2, size };
}

/** Moves the square, and stops it at the picture's edges. */
export function moveCrop(crop: Crop, dx: number, dy: number, { width, height }: Picture): Crop {
  return {
    ...crop,
    x: between(0, crop.x + dx, width - crop.size),
    y: between(0, crop.y + dy, height - crop.size),
  };
}

export const zoomOf = (crop: Crop, picture: Picture) => wholeCrop(picture).size / crop.size;

/** Zooms around the middle of the square. 1 shows as much as fits. */
export function zoomCrop(crop: Crop, zoom: number, picture: Picture): Crop {
  const size = wholeCrop(picture).size / between(1, zoom, MAX_ZOOM);
  const shift = (crop.size - size) / 2;
  return moveCrop({ ...crop, size }, shift, shift, picture);
}
