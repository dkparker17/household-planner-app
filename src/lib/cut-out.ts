import type { Crop } from "./crop";

const SIZE = 512; // The server makes it smaller still.

/** Draws the chosen square as a new, small JPEG. Phone photos can be too big to send whole. */
export function cutOut(image: HTMLImageElement, { x, y, size }: Crop): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const pen = canvas.getContext("2d")!;
  pen.fillStyle = "white"; // Behind transparent pictures, which would otherwise turn black.
  pen.fillRect(0, 0, SIZE, SIZE);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(image, x, y, size, size, 0, 0, SIZE, SIZE);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.9));
}
